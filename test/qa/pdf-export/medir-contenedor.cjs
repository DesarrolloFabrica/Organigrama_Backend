/**
 * QA del exportador PDF · Medición en contenedor (imagen local, NO Cloud Run).
 *
 * Levanta la imagen con límites de CPU/memoria como los de Cloud Run, contra
 * la base QA sintética del host, y mide: arranque, memoria en reposo, pico de
 * memoria y CPU durante una generación y durante solicitudes simultáneas,
 * tiempos y tamaño del PDF. Comprueba que no queden procesos de Chromium.
 *
 * Uso: node test/qa/pdf-export/medir-contenedor.cjs --memoria 512m [--cpus 1] [--imagen organigrama-backend:qa-pdf-local] [--token-api http://localhost:3014]
 */
'use strict';
const { execFileSync, spawn } = require('node:child_process');
const path = require('node:path');

const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const IMAGEN = arg('imagen', 'organigrama-backend:qa-pdf-local');
const MEMORIA = arg('memoria', '512m');
const CPUS = arg('cpus', '1');
const PUERTO = Number(arg('puerto', '3020'));
const NOMBRE = `organigrama-qa-pdf-medicion-${MEMORIA}`;
const ENV_QA = path.resolve(__dirname, '../../../../qa-pdf/backend-cwd/.env');
/**
 * `docker --env-file` no interpreta el archivo como dotenv (conserva el CR de
 * CRLF y las comillas): se normaliza el .env QA con el mismo parser (dotenv)
 * a un archivo temporal que se borra al final.
 */
const fs = require('node:fs');
const os = require('node:os');
const ENV_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'qa-pdf-env-')), 'docker.env');
const SALTO = /[\r\n]+/g;
fs.writeFileSync(
  ENV_FILE,
  Object.entries(require('dotenv').parse(fs.readFileSync(ENV_QA)))
    .map(([k, v]) => `${k}=${v.replace(SALTO, ' ')}`)
    .join(String.fromCharCode(10)),
  { mode: 0o600 },
);
const borrarEnv = () => fs.rmSync(path.dirname(ENV_FILE), { recursive: true, force: true });
process.on('exit', borrarEnv);
const BASE = `http://localhost:${PUERTO}`;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const docker = (...a) => execFileSync('docker', a, { encoding: 'utf8' }).trim();

function mb(texto) {
  const m = /([\d.]+)\s*([KMG]i?B)/.exec(texto);
  if (!m) return 0;
  const f = { KiB: 1 / 1024, KB: 1 / 1000, MiB: 1, MB: 1, GiB: 1024, GB: 1000 }[m[2]] ?? 1;
  return Number(m[1]) * f;
}

/** Muestrea docker stats mientras corre `trabajo`. */
async function medir(trabajo) {
  let activo = true;
  const muestras = [];
  const muestreo = (async () => {
    while (activo) {
      try {
        const [mem, cpu, pids] = docker('stats', '--no-stream', '--format', '{{.MemUsage}}|{{.CPUPerc}}|{{.PIDs}}', NOMBRE).split('|');
        muestras.push({ mem: mb(mem.split('/')[0]), cpu: Number.parseFloat(cpu), pids: Number(pids) });
      } catch {
        if (!activo) break; // el contenedor ya no existe
      }
      // execFileSync bloquea: se cede el event loop para que la solicitud avance.
      await esperar(200);
    }
  })();
  const t0 = Date.now();
  let resultado;
  try {
    resultado = await trabajo();
  } catch (error) {
    // Sin respuesta a tiempo (p. ej. memoria insuficiente): se registra y se sigue midiendo.
    resultado = { status: 'sin-respuesta', kb: 0, codigo: error instanceof Error ? error.message : String(error) };
  } finally {
    activo = false;
    await muestreo;
  }
  const ms = Date.now() - t0;
  const pico = (k) => Math.max(0, ...muestras.map((m) => m[k]));
  return { resultado, ms, picoMemMB: Math.round(pico('mem')), picoCpu: Math.round(pico('cpu')), picoPids: pico('pids'), muestras: muestras.length };
}

/**
 * Token del backend QA del HOST (mismo .env → mismo secreto JWT). El dev-login
 * del contenedor está bloqueado a propósito (DevLoginSafety: HOST_NO_LOCAL,
 * porque la base es host.docker.internal) y no se desactiva.
 */
const TOKEN_API = arg('token-api', 'http://localhost:3014');
async function token() {
  const r = await fetch(`${TOKEN_API}/api/auth/dev-login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'qa_sintetico_export_pdf@cun.edu.co' }),
  });
  const t = (await r.json()).accessToken;
  if (!t) throw new Error(`dev-login del backend QA (${TOKEN_API}) no devolvió token: ${r.status}`);
  return `Bearer ${t}`;
}

const pdf = async (auth) => {
  const r = await fetch(`${BASE}/api/org-chart/export/pdf`, { headers: { authorization: auth }, signal: AbortSignal.timeout(240000) });
  const b = Buffer.from(await r.arrayBuffer());
  return { status: r.status, kb: Math.round(b.length / 1024), codigo: r.status === 200 ? '' : b.toString('utf8').slice(0, 120) };
};

(async () => {
  try {
    docker('rm', '-f', NOMBRE);
  } catch {
    /* no existía */
  }
  const t0 = Date.now();
  docker(
    'run', '-d', '--name', NOMBRE, '--memory', MEMORIA, '--memory-swap', MEMORIA, '--cpus', CPUS,
    '-p', `${PUERTO}:8080`, '--env-file', ENV_FILE,
    '-e', 'PORT=8080', '-e', 'DB_HOST=host.docker.internal',
    '-e', 'PUBLIC_ASSET_BASE_URL=http://host.docker.internal:5199',
    '-e', `API_PUBLIC_BASE_URL=${BASE}`,
    '-e', 'CORS_ORIGIN=http://localhost:5177',
    // El backend del host firma con el secreto de desarrollo (JwtModule lee el secreto
    // antes de cargar .env); el contenedor replica ese comportamiento para aceptar su token.
    '-e', 'AUTH_JWT_SECRET=',
    IMAGEN,
  );
  let listo = false;
  for (let i = 0; i < 120 && !listo; i++) {
    try {
      listo = (await fetch(`${BASE}/api/health`)).ok;
    } catch {
      await esperar(500);
    }
  }
  if (!listo) throw new Error(`No arrancó:\n${docker('logs', '--tail', '40', NOMBRE)}`);
  const arranqueMs = Date.now() - t0;
  await esperar(2000);
  const reposo = mb(docker('stats', '--no-stream', '--format', '{{.MemUsage}}', NOMBRE).split('/')[0]);
  const auth = await token();

  console.error(`[medición] arranque ${arranqueMs} ms, reposo ${Math.round(reposo)} MB; primera generación…`);
  const primera = await medir(() => pdf(auth)); // incluye lanzar Chromium
  console.error(`[medición] primera: ${primera.resultado.status} ${primera.ms} ms pico ${primera.picoMemMB} MB; segunda…`);
  const segunda = await medir(() => pdf(auth)); // navegador caliente
  console.error(`[medición] segunda: ${segunda.resultado.status} ${segunda.ms} ms; tres simultáneas…`);
  const simultaneas = await medir(() => Promise.all([pdf(auth), pdf(auth), pdf(auth)]));
  const estado = docker('inspect', '--format', '{{.State.OOMKilled}} {{.State.Status}} {{.RestartCount}}', NOMBRE);
  const procesos = docker('exec', NOMBRE, 'sh', '-c', 'ps -o comm | grep -c -i -E "chrom|headless" || true');
  const log = docker('logs', NOMBRE)
    .split('\n')
    .filter((l) => /OrgChartPdfExport\]|PdfRenderer\]/.test(l))
    .map((l) => l.replace(/\x1b\[[0-9;]*m/g, '').replace(/^.*?(\[Org|\[Pdf)/, '$1'));

  console.log(JSON.stringify({
    imagen: IMAGEN, memoria: MEMORIA, cpus: CPUS, arranqueMs, reposoMB: Math.round(reposo),
    primera: { ...primera.resultado, ms: primera.ms, picoMemMB: primera.picoMemMB, picoCpu: primera.picoCpu, picoPids: primera.picoPids },
    segunda: { ...segunda.resultado, ms: segunda.ms, picoMemMB: segunda.picoMemMB, picoCpu: segunda.picoCpu },
    simultaneas: { estados: simultaneas.resultado.map((r) => r.status + (r.codigo ? `:${/"code":"(\w+)"/.exec(r.codigo)?.[1]}` : '')), ms: simultaneas.ms, picoMemMB: simultaneas.picoMemMB, picoCpu: simultaneas.picoCpu },
    estadoContenedor: estado,
    procesosChromiumAlTerminar: Number(procesos),
    log,
  }, null, 1));
  // Cierre ordenado: Chromium no debe quedar como zombi.
  docker('stop', '-t', '15', NOMBRE);
  console.log('detenido:', docker('inspect', '--format', '{{.State.ExitCode}}', NOMBRE));
  docker('rm', NOMBRE);
})().catch((e) => {
  console.error(e.message);
  try {
    console.error(docker('logs', '--tail', '30', NOMBRE));
    docker('rm', '-f', NOMBRE);
  } catch {
    /* nada */
  }
  process.exitCode = 1;
});
