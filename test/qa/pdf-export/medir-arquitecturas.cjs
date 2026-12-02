/**
 * QA del exportador PDF · Comparación de rendimiento: ANTERIOR vs NUEVA (fase 6).
 *
 * Montajes LOCALES en Docker contra la base QA sintética del host (nada de
 * Google Cloud, nada de datos reales):
 *
 *   anterior  Un contenedor con la imagen del backend CON Chromium
 *             (organigrama-backend:qa-pdf-local, f1db494): API + PDF en el
 *             mismo proceso. 1 vCPU, 2 GiB (lo mínimo para generar PDF).
 *   nueva     Backend LIGERO sin Chromium (organigrama-backend:fase6-ligero):
 *             1 vCPU, 512 MiB (= producción actual) + renderizador
 *             independiente (organigrama-renderizador-pdf:fase6): 2 GiB y
 *             --cpus-render vCPU, endurecido, en una red Docker propia.
 *
 * Mide, para cada montaje:
 *  - latencia de la API (p50/p95/p99/máx) en endpoints habituales con 0, 1 y
 *    N PDF simultáneos;
 *  - memoria y CPU (pico) de cada contenedor;
 *  - arranque, PDF en frío y en caliente; tiempo de transferencia
 *    (llamada − render − fotos del renderizador), peso del PDF.
 *
 * Uso:
 *   node test/qa/pdf-export/medir-arquitecturas.cjs --montaje anterior|nueva
 *        [--pdfs 3] [--trabajadores 4] [--segundos 20] [--cpus-render 2]
 *        [--imagen-backend organigrama-backend:fase6-ligero] [--puerto-fotos 5199]
 *        (fase 7.3: --puerto-fotos 5198 sirve la copia en alta resolución)
 * Requiere: base organigrama_qa_pdf (5436), servidor de fotos QA (5199),
 * backend QA en 3024 (solo para obtener el token de dev-login), las imágenes
 * y las claves locales de qa-pdf-servicio/claves.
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
const IMAGEN_BACKEND = arg('imagen-backend', 'organigrama-backend:fase6-ligero');
const PUERTO_FOTOS = arg('puerto-fotos', '5199');
const MONTAJE = arg('montaje', 'nueva');
const PDFS = Number(arg('pdfs', '3'));
const TRABAJADORES = Number(arg('trabajadores', '4'));
const SEGUNDOS = Number(arg('segundos', '20'));
const CPUS_RENDER = arg('cpus-render', '2');
const TOKEN_API = arg('token-api', 'http://localhost:3024');
const QA = path.resolve(__dirname, '../../../../qa-pdf-servicio');
const ENV_QA = path.join(QA, 'backend-cwd', '.env');
const CLAVES = path.join(QA, 'claves');
const RED = 'qa-pdf-fase6-medicion';
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const docker = (...a) => execFileSync('docker', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// .env QA normalizado SIN variables del renderizador/puerto (se fijan abajo).
const ENV_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'qa-pdf-env-')), 'docker.env');
fs.writeFileSync(
  ENV_FILE,
  Object.entries(require('dotenv').parse(fs.readFileSync(ENV_QA)))
    .filter(([k]) => !/^(PDF_RENDER_|PORT$|CORS_ORIGIN$|API_PUBLIC_BASE_URL$)/.test(k))
    .map(([k, v]) => `${k}=${v.replace(/[\r\n]+/g, ' ')}`)
    .join(String.fromCharCode(10)),
  { mode: 0o600 },
);
process.on('exit', () => fs.rmSync(path.dirname(ENV_FILE), { recursive: true, force: true }));

const BASE_API = [
  '--env-file', ENV_FILE, '-e', 'PORT=8080', '-e', 'DB_HOST=host.docker.internal',
  '-e', `PUBLIC_ASSET_BASE_URL=http://host.docker.internal:${PUERTO_FOTOS}`, '-e', 'CORS_ORIGIN=http://localhost:5178', '-e', 'AUTH_JWT_SECRET=',
];
const ENDURECIDO = ['--read-only', '--tmpfs', '/tmp:rw,noexec,nosuid,size=512m', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '256'];

const CONTENEDORES =
  MONTAJE === 'anterior'
    ? [
        {
          nombre: 'qa-fase6-anterior', rol: 'api+pdf (Chromium en el backend)', puerto: 3033,
          args: ['--memory', '2g', '--memory-swap', '2g', '--cpus', '1', ...BASE_API, '-e', 'API_PUBLIC_BASE_URL=http://localhost:3033', 'organigrama-backend:qa-pdf-local'],
        },
      ]
    : [
        {
          nombre: 'qa-fase6-renderizador', rol: `renderizador (${CPUS_RENDER} vCPU, 2 GiB)`, puerto: null,
          args: [
            '--network', RED, '--network-alias', 'renderizador', '--memory', '2g', '--memory-swap', '2g', '--cpus', CPUS_RENDER, ...ENDURECIDO,
            '-e', 'RENDER_AUTH_MODO=clave-local', '-e', 'RENDER_AUTH_AUDIENCIA=http://renderizador-qa.local',
            '-e', 'RENDER_AUTH_INVOCADORES=organigrama-backend@qa.local', '-e', 'RENDER_AUTH_CLAVE_PUBLICA=/claves/publica.pem',
            '-v', `${path.join(CLAVES, 'publica.pem')}:/claves/publica.pem:ro`, 'organigrama-renderizador-pdf:fase6',
          ],
        },
        {
          nombre: 'qa-fase6-api', rol: 'api (backend ligero, 1 vCPU, 512 MiB)', puerto: 3034,
          args: [
            '--network', RED, '-p', '3034:8080', '--memory', '512m', '--memory-swap', '512m', '--cpus', '1', ...BASE_API,
            '-e', 'API_PUBLIC_BASE_URL=http://localhost:3034',
            '-e', 'PDF_RENDER_URL=http://renderizador:8080', '-e', 'PDF_RENDER_AUTH=clave-local',
            '-e', 'PDF_RENDER_AUDIENCIA=http://renderizador-qa.local', '-e', 'PDF_RENDER_INVOCADOR=organigrama-backend@qa.local',
            '-e', 'PDF_RENDER_CLAVE_PRIVADA=/claves/privada.pem',
            '-v', `${path.join(CLAVES, 'privada.pem')}:/claves/privada.pem:ro`, IMAGEN_BACKEND,
          ],
        },
      ];
const API_C = CONTENEDORES.find((c) => c.puerto);
const API = `http://localhost:${API_C.puerto}`;
if (MONTAJE === 'anterior') API_C.args.unshift('-p', `${API_C.puerto}:8080`);

function levantar(c) {
  try { docker('rm', '-f', c.nombre); } catch { /* no existía */ }
  docker('run', '-d', '--name', c.nombre, ...c.args);
}

async function listo(url) {
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`${url}/api/health`)).ok) return; } catch { /* arrancando */ }
    await esperar(500);
  }
  throw new Error(`no arrancó ${url}`);
}

async function token() {
  // La imagen corre con NODE_ENV=production (sin dev-login): el token lo emite el
  // backend QA del host (3024), con el mismo secreto (ver medir-impacto-api.cjs).
  const r = await fetch(`${TOKEN_API}/api/auth/dev-login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'qa_sintetico_export_pdf@cun.edu.co' }) });
  const t = (await r.json()).accessToken;
  if (!t) throw new Error('sin token QA');
  return { authorization: `Bearer ${t}` };
}

const ENDPOINTS = ['/api/health', '/api/org-chart/root', '/api/org-chart/change-token', '/api/org-chart/search?q=ana', '/api/org-chart/summary/general-areas', '/api/org-chart/team/1144', '/api/org-chart/person/1144'];
const percentil = (v, p) => (v.length ? [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor((p / 100) * v.length))] : null);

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
      } catch { ok = false; }
      muestras.push({ ruta, ms: performance.now() - t0, ok });
    }
  };
  await Promise.all(Array.from({ length: TRABAJADORES }, (_, k) => trabajador(k)));
  return muestras;
}

function resumen(fase, m) {
  const ms = m.filter((x) => x.ok).map((x) => x.ms);
  return { fase, solicitudes: m.length, errores: m.filter((x) => !x.ok).length, p50: Math.round(percentil(ms, 50) ?? 0), p95: Math.round(percentil(ms, 95) ?? 0), p99: Math.round(percentil(ms, 99) ?? 0), max: Math.round(Math.max(0, ...ms)) };
}

const pico = {};
function muestrear() {
  for (const c of CONTENEDORES) {
    const [mem, cpu] = docker('stats', '--no-stream', '--format', '{{.MemUsage}}|{{.CPUPerc}}', c.nombre).split('|');
    const mib = (() => { const [n, u] = mem.split('/')[0].trim().match(/([\d.]+)\s*(\w+)/).slice(1); return Number(n) * (u.startsWith('G') ? 1024 : u.startsWith('K') ? 1 / 1024 : 1); })();
    const p = (pico[c.nombre] ??= { rol: c.rol, memMiBMax: 0, cpuMax: 0, memMiBReposo: null });
    p.memMiBMax = Math.max(p.memMiBMax, Math.round(mib));
    p.cpuMax = Math.max(p.cpuMax, Number.parseFloat(cpu));
    p.memMiBUltima = Math.round(mib);
  }
}

async function unPdf(h) {
  const t = Date.now();
  try {
    const r = await fetch(`${API}/api/org-chart/export/pdf`, { headers: h, signal: AbortSignal.timeout(300000) });
    const b = await r.arrayBuffer();
    return { status: r.status, ms: Date.now() - t, kb: Math.round(b.byteLength / 1024) };
  } catch (e) {
    // Reinicio de la conexión por el reenvío de puertos de Docker Desktop: se cuenta, no aborta la medición.
    return { status: 'error-red', ms: Date.now() - t, detalle: e?.cause?.code ?? e?.name };
  }
}

/** Desglose del renderizador (solo montaje nuevo): lectura, fotos, render y transferencia. */
function desgloseRender(desde) {
  if (MONTAJE === 'anterior') return [];
  const log = docker('logs', '--since', desde, 'qa-fase6-renderizador');
  return log.split('\n').filter((l) => l.includes('"evento":"render"')).map((l) => {
    const j = JSON.parse(l);
    return { msTotalRenderizador: j.ms, msLectura: j.msLectura, msFotos: j.msFotos, msRender: j.msRender, kbEntrada: Math.round(j.bytesEntrada / 1024), kbPdf: Math.round(j.bytesPdf / 1024) };
  });
}

(async () => {
  if (MONTAJE !== 'anterior') {
    try { docker('network', 'rm', RED); } catch { /* no existía */ }
    docker('network', 'create', RED);
  }
  const t0 = Date.now();
  CONTENEDORES.forEach(levantar);
  await listo(API);
  const arranqueMs = Date.now() - t0;
  muestrear();
  for (const c of CONTENEDORES) pico[c.nombre].memMiBReposo = pico[c.nombre].memMiBUltima;
  const h = await token();
  await carga(h, ((fin) => () => Date.now() < fin)(Date.now() + 3000));

  const desdeFrio = new Date().toISOString();
  const frio = await unPdf(h); // primer PDF: arranque de Chromium + fotos
  const caliente = await unPdf(h);
  const desglose = desgloseRender(desdeFrio);

  const fases = [];
  fases.push(resumen('0 PDF', await carga(h, ((fin) => () => Date.now() < fin)(Date.now() + SEGUNDOS * 1000))));
  for (const n of [1, PDFS]) {
    let listos = false;
    const resultados = [];
    const lote = Promise.all(Array.from({ length: n }, async () => resultados.push(await unPdf(h)))).then(() => (listos = true));
    const mues = (async () => { while (!listos) { muestrear(); await esperar(1000); } })();
    fases.push({ ...resumen(`${n} PDF simultáneo${n > 1 ? 's' : ''}`, await carga(h, () => !listos)), pdfs: resultados });
    await lote;
    await mues;
  }
  fases.push(resumen('después', await carga(h, ((fin) => () => Date.now() < fin)(Date.now() + SEGUNDOS * 1000))));
  muestrear();

  console.log(JSON.stringify({ montaje: MONTAJE, arranqueMs, pdfFrio: frio, pdfCaliente: caliente, desgloseRenderizador: desglose, fases, recursos: pico }, null, 1));
  for (const c of CONTENEDORES) { try { docker('rm', '-f', c.nombre); } catch { /* nada */ } }
  if (MONTAJE !== 'anterior') try { docker('network', 'rm', RED); } catch { /* nada */ }
})().catch((e) => {
  console.error(e);
  for (const c of CONTENEDORES) { try { docker('rm', '-f', c.nombre); } catch { /* nada */ } }
  process.exitCode = 1;
});
