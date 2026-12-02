/**
 * QA del exportador PDF (fase 7.3) · Rendimiento definitivo por etapas.
 *
 * Levanta un backend de MEDICIÓN (dist/ con perf-preload.cjs) contra la base
 * QA sintética y el renderizador QA (127.0.0.1:3040), con 4 clientes que piden
 * endpoints habituales de la API durante todas las fases:
 *
 *   reposo        sin PDF
 *   frio          1 PDF, fotos NO en caché (primer PDF tras arrancar)
 *   caliente      3 PDF seguidos, fotos en caché
 *   simultaneos   3 PDF a la vez (1 en curso y 2 en la cola del backend)
 *   saturado      1 PDF con el renderizador ocupado por otro documento
 *   caido         1 PDF con el renderizador detenido
 *   final         sin PDF
 *
 * Reporta por fase: latencia de la API (p50/p95/p99/máx), retraso del event
 * loop, memoria y CPU del backend; y por PDF, el desglose por etapas.
 * Nada de Google Cloud; solo datos sintéticos. Salida: JSON en --salida.
 *
 * Uso: node test/qa/pdf-export/medir-rendimiento.cjs [--fotos http://127.0.0.1:5198]
 *        [--puerto 3034] [--segundos 20] [--trabajadores 4] [--salida archivo.json]
 */
'use strict';
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const RAIZ = path.resolve(__dirname, '../../..');
const CWD_QA = path.resolve(RAIZ, '../qa-pdf-servicio/backend-cwd');
const PUERTO = Number(arg('puerto', '3034'));
const FOTOS = arg('fotos', 'http://127.0.0.1:5198');
const SEGUNDOS = Number(arg('segundos', '20'));
const TRABAJADORES = Number(arg('trabajadores', '4'));
const SALIDA = arg('salida', path.resolve(RAIZ, '../qa-pdf-servicio/salida/rendimiento-fase73.json'));
const RENDER = 'http://127.0.0.1:3040';
const API = `http://127.0.0.1:${PUERTO}`;
const CONTENEDOR = 'organigrama-renderizador-qa';
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

const ENDPOINTS = [
  '/api/health',
  '/api/org-chart/root',
  '/api/org-chart/change-token',
  '/api/org-chart/search?q=ana',
  '/api/org-chart/summary/general-areas',
  '/api/org-chart/team/1144',
  '/api/org-chart/person/1144',
];

const pct = (v, p) => {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]);
};

async function listo(url, intentos = 240) {
  for (let i = 0; i < intentos; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      /* arrancando */
    }
    await esperar(250);
  }
  throw new Error(`no responde ${url}`);
}

(async () => {
  const perf = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'perf-pdf-')), 'perf.jsonl');
  // Log del backend: solo se lee la línea de conteos y tiempos del PDF; se borra al final.
  const logBackend = path.join(path.dirname(perf), 'backend.log');
  const fdLog = fs.openSync(logBackend, 'w');
  const backend = spawn(process.execPath, ['-r', path.join(__dirname, 'perf-preload.cjs'), path.join(RAIZ, 'dist/main.js')], {
    cwd: CWD_QA,
    env: { ...process.env, PORT: String(PUERTO), PUBLIC_ASSET_BASE_URL: FOTOS, PERF_SALIDA: perf, CORS_ORIGIN: 'http://localhost:5178' },
    stdio: ['ignore', fdLog, fdLog],
  });
  const terminar = () => {
    try {
      backend.kill();
    } catch {
      /* ya terminó */
    }
  };
  process.on('exit', terminar);
  // --afinidad N (Windows): el backend usa solo N núcleos, como 1 vCPU de Cloud Run.
  const AFINIDAD = Number(arg('afinidad', '0'));
  if (AFINIDAD > 0) {
    execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${backend.pid}).ProcessorAffinity = ${2 ** AFINIDAD - 1}`]);
  }
  await listo(`${API}/api/health`);
  const login = await fetch(`${API}/api/auth/dev-login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'qa_sintetico_export_pdf@cun.edu.co' }),
  });
  const h = { authorization: `Bearer ${(await login.json()).accessToken}` };

  // Carga continua de la API, etiquetada con la fase en curso.
  let fase = 'reposo';
  let seguir = true;
  const api = [];
  const trabajador = async (k) => {
    for (let i = k; seguir; i++) {
      const ruta = ENDPOINTS[i % ENDPOINTS.length];
      const f = fase;
      const t0 = performance.now();
      let ok = false;
      try {
        const r = await fetch(`${API}${ruta}`, { headers: h, signal: AbortSignal.timeout(30_000) });
        await r.arrayBuffer();
        ok = r.ok;
      } catch {
        ok = false;
      }
      api.push({ fase: f, ruta, ms: performance.now() - t0, ok });
    }
  };
  const carga = Promise.all(Array.from({ length: TRABAJADORES }, (_, k) => trabajador(k)));

  const ventanas = [];
  const pdfs = [];
  const pedirPdf = async (etiqueta) => {
    const t0 = performance.now();
    const ini = Date.now();
    try {
      const r = await fetch(`${API}/api/org-chart/export/pdf`, { headers: h, signal: AbortSignal.timeout(180_000) });
      const ttfb = performance.now() - t0;
      const b = Buffer.from(await r.arrayBuffer());
      let codigo = null;
      if (r.status !== 200) {
        try {
          codigo = JSON.parse(b.toString('utf8')).code ?? null;
        } catch {
          codigo = null;
        }
      }
      pdfs.push({ fase: etiqueta, ini, fin: Date.now(), estado: r.status, codigo, bytes: r.status === 200 ? b.length : 0, msPrimerByte: Math.round(ttfb), msTotal: Math.round(performance.now() - t0) });
    } catch (e) {
      pdfs.push({ fase: etiqueta, ini, fin: Date.now(), estado: 0, codigo: String(e.name), msTotal: Math.round(performance.now() - t0) });
    }
  };
  const ventana = async (nombre, trabajo) => {
    fase = nombre;
    const ini = Date.now();
    await trabajo();
    ventanas.push({ fase: nombre, ini, fin: Date.now() });
    fase = 'pausa';
    await esperar(3000);
  };

  await ventana('reposo', () => esperar(SEGUNDOS * 1000));
  await ventana('frio', () => pedirPdf('frio'));
  await ventana('caliente', async () => {
    for (let i = 0; i < 3; i++) await pedirPdf('caliente');
  });
  await ventana('simultaneos', () => Promise.all([pedirPdf('simultaneos'), pedirPdf('simultaneos'), pedirPdf('simultaneos')]));
  await ventana('saturado', async () => {
    // Otro documento ocupa el único turno del renderizador (render directo, sintético).
    const otro = spawn(process.execPath, [path.join(__dirname, 'renderizar-sintetico.cjs'), path.join(os.tmpdir(), 'perf-saturacion.pdf'), path.resolve(RAIZ, '../qa-pdf-servicio/fotos-alta')], { stdio: 'ignore' });
    for (let i = 0; i < 200; i++) {
      const s = await (await fetch(`${RENDER}/salud`)).json().catch(() => ({}));
      if (s.activos > 0) break;
      await esperar(50);
    }
    await pedirPdf('saturado');
    await new Promise((r) => otro.on('exit', r));
  });
  await ventana('caido', async () => {
    execFileSync('docker', ['stop', CONTENEDOR], { stdio: 'ignore' });
    try {
      await pedirPdf('caido');
    } finally {
      execFileSync('docker', ['start', CONTENEDOR], { stdio: 'ignore' });
      await listo(`${RENDER}/salud`);
    }
  });
  await ventana('final', () => esperar(SEGUNDOS * 1000));
  seguir = false;
  await carga;
  terminar();
  await esperar(500);

  // ── Resumen ─────────────────────────────────────────────────────────────
  const lineas = fs.readFileSync(perf, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  // Desglose del cliente y del renderizador: línea «desglose(...)» del log (solo números).
  const desgloses = [...fs.readFileSync(logBackend, 'utf8').matchAll(/desglose\(([^)]*)\)/g)].map((m) =>
    Object.fromEntries(
      m[1]
        .trim()
        .split(/\s+/)
        .map((kv) => kv.split('='))
        .map(([k, v]) => [k, Number(v)]),
    ),
  );
  fs.rmSync(path.dirname(perf), { recursive: true, force: true });
  const muestras = lineas.filter((l) => l.tipo === 'muestra');
  const etapas = lineas.filter((l) => l.tipo === 'etapa');
  const porFase = ventanas.map((v) => {
    const m = muestras.filter((x) => x.t >= v.ini && x.t <= v.fin);
    const a = api.filter((x) => x.fase === v.fase);
    const ms = a.map((x) => x.ms);
    const max = (k) => (m.length ? Math.max(...m.map((x) => x[k])) : null);
    return {
      fase: v.fase,
      segundos: +((v.fin - v.ini) / 1000).toFixed(1),
      api: { solicitudes: a.length, errores: a.filter((x) => !x.ok).length, p50: pct(ms, 50), p95: pct(ms, 95), p99: pct(ms, 99), max: ms.length ? Math.round(Math.max(...ms)) : null },
      porRuta: Object.fromEntries(
        ENDPOINTS.map((ruta) => {
          const v = a.filter((x) => x.ruta === ruta).map((x) => x.ms);
          return [ruta.replace('/api/org-chart', '').replace('/api', ''), { n: v.length, p50: pct(v, 50), p95: pct(v, 95), max: v.length ? Math.round(Math.max(...v)) : null }];
        }),
      ),
      apiSinBusqueda: (() => {
        const s = a.filter((x) => !/search|summary/.test(x.ruta)).map((x) => x.ms);
        return { p50: pct(s, 50), p95: pct(s, 95), p99: pct(s, 99), max: s.length ? Math.round(Math.max(...s)) : null };
      })(),
      eventLoop: { p99Max: max('eldP99'), max: max('eldMax') },
      memoria: { rssMaxMb: max('rssMb'), heapMaxMb: max('heapMb'), externaMaxMb: max('externaMb') },
      cpu: { promedioPct: m.length ? +(m.reduce((s, x) => s + x.cpuPct, 0) / m.length).toFixed(1) : null, maxPct: max('cpuPct') },
    };
  });
  // Etapas de cada PDF: las que terminaron dentro de su intervalo.
  let iDesglose = 0;
  const detalle = [...pdfs].sort((a, b) => a.fin - b.fin).map((p) => {
    const e = etapas.filter((x) => x.t >= p.ini && x.t <= p.fin + 50);
    const suma = (n) => e.filter((x) => x.etapa === n).map((x) => x.ms);
    const uno = (n) => {
      const v = suma(n);
      return v.length ? Math.round(v[v.length - 1]) : null;
    };
    const desglose = p.estado === 200 ? (desgloses[iDesglose++] ?? null) : null;
    return { ...p, desglose, etapas: Object.fromEntries(['autorizacion', 'turno', 'trabajo', 'lectura', 'generacion', 'modelo', 'fotos', 'comprobacion', 'llamada', 'auditoria', 'exportacion'].map((n) => [n, uno(n)])) };
  });
  const resumen = { fecha: new Date().toISOString(), cpusEquipo: os.cpus().length, nucleosBackend: AFINIDAD || 'todos', fotos: FOTOS, trabajadores: TRABAJADORES, porFase, pdfs: detalle };
  fs.mkdirSync(path.dirname(SALIDA), { recursive: true });
  fs.writeFileSync(SALIDA, JSON.stringify(resumen, null, 2));
  console.log(JSON.stringify(resumen, null, 1));
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
