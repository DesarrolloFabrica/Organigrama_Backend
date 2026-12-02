/**
 * QA del exportador PDF · Impacto de la generación de PDF sobre la API.
 *
 * Compara dos montajes LOCALES (contenedores Docker con la imagen QA, contra la
 * base QA sintética del host; nada de Google Cloud):
 *
 *   A  «todo en uno»: un contenedor (2 GiB, 1 CPU) atiende la API y los PDF.
 *   B  «separado» (simulación): un contenedor API (512 MiB, 1 CPU) que nunca
 *      lanza Chromium y un contenedor de render (2 GiB, 1 CPU) que recibe los
 *      PDF. Aproxima la alternativa B: la API conserva auth, permisos, lectura
 *      y auditoría; el trabajo pesado (fotos en Chromium + maquetación) ocurre
 *      en otro proceso/contenedor con su propia CPU y memoria.
 *
 * Mide la latencia de endpoints habituales (root, change-token, search,
 * summary, team, person, health) en tres fases: antes, durante N PDF
 * simultáneos y después. Muestra p50/p95/máx, errores y memoria/CPU.
 *
 * Uso: node test/qa/pdf-export/medir-impacto-api.cjs --montaje A|B [--cpus 1|2 (solo A)] [--pdfs 3] [--trabajadores 4] [--segundos 20]
 */
'use strict';
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const MONTAJE = arg('montaje', 'A').toUpperCase();
const PDFS = Number(arg('pdfs', '3'));
const TRABAJADORES = Number(arg('trabajadores', '4'));
const SEGUNDOS = Number(arg('segundos', '20'));
/** vCPU del contenedor api+pdf en el montaje A (B: 1 vCPU por contenedor). */
const CPUS_A = arg('cpus', '1');
const IMAGEN = arg('imagen', 'organigrama-backend:qa-pdf-local');
const TOKEN_API = arg('token-api', 'http://localhost:3014');
const ENV_QA = path.resolve(__dirname, '../../../../qa-pdf/backend-cwd/.env');
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const docker = (...a) => execFileSync('docker', a, { encoding: 'utf8' }).trim();

// .env QA normalizado (docker --env-file no interpreta CRLF ni comillas).
const ENV_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'qa-pdf-env-')), 'docker.env');
fs.writeFileSync(
  ENV_FILE,
  Object.entries(require('dotenv').parse(fs.readFileSync(ENV_QA)))
    .map(([k, v]) => `${k}=${v.replace(/[\r\n]+/g, ' ')}`)
    .join(String.fromCharCode(10)),
  { mode: 0o600 },
);
process.on('exit', () => fs.rmSync(path.dirname(ENV_FILE), { recursive: true, force: true }));

const CONTENEDORES = MONTAJE === 'A'
  ? [{ nombre: 'qa-pdf-impacto-a', memoria: '2g', cpus: CPUS_A, puerto: 3030, rol: 'api+pdf' }]
  : [
      { nombre: 'qa-pdf-impacto-b-api', memoria: '512m', puerto: 3031, rol: 'api' },
      { nombre: 'qa-pdf-impacto-b-render', memoria: '2g', puerto: 3032, rol: 'pdf' },
    ];
const API = `http://localhost:${CONTENEDORES[0].puerto}`;
const PDF = `http://localhost:${CONTENEDORES[CONTENEDORES.length - 1].puerto}`;

function levantar(c) {
  try {
    docker('rm', '-f', c.nombre);
  } catch {
    /* no existía */
  }
  docker(
    'run', '-d', '--name', c.nombre, '--memory', c.memoria, '--memory-swap', c.memoria, '--cpus', c.cpus ?? '1',
    '-p', `${c.puerto}:8080`, '--env-file', ENV_FILE,
    '-e', 'PORT=8080', '-e', 'DB_HOST=host.docker.internal',
    '-e', 'PUBLIC_ASSET_BASE_URL=http://host.docker.internal:5199',
    '-e', `API_PUBLIC_BASE_URL=http://localhost:${c.puerto}`,
    '-e', 'CORS_ORIGIN=http://localhost:5177',
    // Igual que el backend QA del host (ver medir-contenedor.cjs).
    '-e', 'AUTH_JWT_SECRET=',
    IMAGEN,
  );
}

async function listo(url) {
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${url}/api/health`)).ok) return;
    } catch {
      /* arrancando */
    }
    await esperar(500);
  }
  throw new Error(`no arrancó ${url}`);
}

async function token() {
  const r = await fetch(`${TOKEN_API}/api/auth/dev-login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'qa_sintetico_export_pdf@cun.edu.co' }),
  });
  const t = (await r.json()).accessToken;
  if (!t) throw new Error('sin token QA');
  return { authorization: `Bearer ${t}` };
}

const ENDPOINTS = [
  '/api/health',
  '/api/org-chart/root',
  '/api/org-chart/change-token',
  '/api/org-chart/search?q=ana',
  '/api/org-chart/summary/general-areas',
  '/api/org-chart/team/1144',
  '/api/org-chart/person/1144',
];

function percentil(v, p) {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}

/** Trabajadores que piden endpoints en ronda hasta que `seguir()` sea false. */
async function carga(h, seguir) {
  const muestras = [];
  const trabajador = async (k) => {
    for (let i = k; seguir(); i++) {
      const ruta = ENDPOINTS[i % ENDPOINTS.length];
      const t0 = performance.now();
      let ok = false;
      try {
        const r = await fetch(`${API}${ruta}`, { headers: h, signal: AbortSignal.timeout(30000) });
        await r.arrayBuffer();
        ok = r.ok;
      } catch {
        ok = false;
      }
      muestras.push({ ruta, ms: performance.now() - t0, ok });
    }
  };
  await Promise.all(Array.from({ length: TRABAJADORES }, (_, k) => trabajador(k)));
  return muestras;
}

function resumen(nombre, m) {
  const ms = m.filter((x) => x.ok).map((x) => x.ms);
  const porRuta = {};
  for (const ruta of ENDPOINTS) {
    const v = m.filter((x) => x.ok && x.ruta === ruta).map((x) => x.ms);
    porRuta[ruta.replace('/api/org-chart', '')] = v.length ? Math.round(percentil(v, 95)) : null;
  }
  return {
    fase: nombre,
    solicitudes: m.length,
    errores: m.filter((x) => !x.ok).length,
    p50: Math.round(percentil(ms, 50) ?? 0),
    p95: Math.round(percentil(ms, 95) ?? 0),
    max: Math.round(Math.max(0, ...ms)),
    p95PorRuta: porRuta,
  };
}

async function recursos() {
  return CONTENEDORES.map((c) => {
    const [mem, cpu] = docker('stats', '--no-stream', '--format', '{{.MemUsage}}|{{.CPUPerc}}', c.nombre).split('|');
    return `${c.rol}: ${mem.split('/')[0].trim()} ${cpu}`;
  });
}

(async () => {
  const t0 = Date.now();
  CONTENEDORES.forEach(levantar);
  await Promise.all(CONTENEDORES.map((c) => listo(`http://localhost:${c.puerto}`)));
  const arranqueMs = Date.now() - t0;
  const h = await token();

  // Calentamiento: rutas de la API y un PDF (Chromium caliente, fotos en caché del contenedor).
  await carga(h, ((fin) => () => Date.now() < fin)(Date.now() + 3000));
  const tPdf0 = Date.now();
  const r0 = await fetch(`${PDF}/api/org-chart/export/pdf`, { headers: h });
  await r0.arrayBuffer();
  const pdfFrioMs = Date.now() - tPdf0;

  const fases = [];
  const memoria = {};
  fases.push(resumen('antes', await carga(h, ((fin) => () => Date.now() < fin)(Date.now() + SEGUNDOS * 1000))));
  memoria.antes = await recursos();

  // Durante: N PDF simultáneos (1 en curso + cola) mientras sigue la carga.
  let pdfsListos = false;
  const resultadosPdf = [];
  const tPdf = Date.now();
  const lote = Promise.all(
    Array.from({ length: PDFS }, async () => {
      const t = Date.now();
      const r = await fetch(`${PDF}/api/org-chart/export/pdf`, { headers: h, signal: AbortSignal.timeout(300000) });
      const b = await r.arrayBuffer();
      resultadosPdf.push({ status: r.status, ms: Date.now() - t, kb: Math.round(b.byteLength / 1024) });
    }),
  ).then(() => (pdfsListos = true));
  let picoDurante = [];
  const muestreo = (async () => {
    while (!pdfsListos) {
      picoDurante = await recursos();
      await esperar(1500);
    }
  })();
  fases.push(resumen('durante', await carga(h, () => !pdfsListos)));
  await lote;
  await muestreo;
  const lotePdfMs = Date.now() - tPdf;
  memoria.durante = picoDurante;

  fases.push(resumen('después', await carga(h, ((fin) => () => Date.now() < fin)(Date.now() + SEGUNDOS * 1000))));
  memoria.despues = await recursos();

  console.log(JSON.stringify({ montaje: MONTAJE, contenedores: CONTENEDORES, arranqueMs, pdfFrioMs, lotePdfMs, resultadosPdf, fases, memoria }, null, 1));
  for (const c of CONTENEDORES) {
    docker('stop', '-t', '10', c.nombre);
    docker('rm', c.nombre);
  }
})().catch((e) => {
  console.error(e);
  for (const c of CONTENEDORES) {
    try {
      docker('rm', '-f', c.nombre);
    } catch {
      /* nada */
    }
  }
  process.exitCode = 1;
});
