/**
 * QA del exportador PDF · Fallos controlados del motor.
 *
 * Levanta instancias temporales del backend QA (mismo .env de qa-pdf/backend-cwd)
 * con variables que fuerzan cada fallo y comprueba:
 *   - la respuesta es 503 con el código técnico (sin detalles internos);
 *   - la auditoría registra ERROR con ese código;
 *   - no quedan procesos de Chromium huérfanos;
 *   - después de un fallo, el mismo proceso vuelve a generar (recuperación).
 *
 * Uso:  node test/qa/pdf-export/probar-fallos-motor.cjs
 * Requiere: base organigrama_qa_pdf (Docker), servidor de fotos QA (5199).
 */
'use strict';
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path');

const RAIZ_QA = path.resolve(__dirname, '../../../../qa-pdf');
const CWD = path.join(RAIZ_QA, 'backend-cwd');
const MAIN = path.resolve(__dirname, '../../../dist/main.js');
const PUERTO = 3016;
const BASE = `http://localhost:${PUERTO}`;

const CASOS = [
  {
    nombre: 'Chromium inexistente → PDF_BROWSER_UNAVAILABLE',
    env: { PDF_CHROMIUM_PATH: 'C:\\no-existe\\chrome.exe' },
    codigo: 'PDF_BROWSER_UNAVAILABLE',
  },
];

/**
 * Casos del MOTOR (sin HTTP): PDF_RENDER_TIMEOUT_MS tiene un mínimo de 5 s
 * (un valor menor vuelve al defecto, para que una mala configuración no rompa
 * todas las exportaciones) y el documento real tarda ~4 s, así que el tiempo
 * agotado se provoca con un documento que nunca termina.
 */
async function casosDelMotor(comprobar) {
  process.env.PDF_RENDER_TIMEOUT_MS = '5000';
  const { PdfRendererService, PdfRenderError } = require(path.resolve(__dirname, '../../../dist/org-chart/pdf-export/pdf-renderer.service.js'));
  const motor = new PdfRendererService();
  const intentar = async (html) => {
    const t0 = Date.now();
    try {
      await motor.conTurno(() => motor.generar({ fotos: new Map(), grandes: new Set(), construirHtml: () => html }));
      return { codigo: 'SIN_ERROR', ms: Date.now() - t0 };
    } catch (e) {
      return { codigo: e instanceof PdfRenderError ? e.codigoAuditoria : `OTRO:${e.message}`, ms: Date.now() - t0 };
    }
  };

  console.log('\n# Motor: documento que nunca termina → PDF_TIMEOUT');
  const t = await intentar('<!doctype html><html><body>sin fin</body></html>');
  comprobar('PDF_TIMEOUT al cumplirse el límite (5 s)', t.codigo === 'PDF_TIMEOUT' && t.ms >= 4900 && t.ms < 9000, `${t.codigo} ${t.ms} ms`);
  comprobar('tras el tiempo agotado se descarta el navegador', motor.estado().navegadorAbierto === false, JSON.stringify(motor.estado()));
  comprobar('turno liberado tras el tiempo agotado', motor.estado().activos === 0 && motor.estado().enCola === 0);

  console.log('\n# Motor: maquetación que informa error → PDF_LAYOUT_FAILED');
  const l = await intentar('<!doctype html><html><body><script>window.__PDF_ERROR = "fallo simulado";</script></body></html>');
  comprobar('PDF_LAYOUT_FAILED', l.codigo === 'PDF_LAYOUT_FAILED', `${l.codigo} ${l.ms} ms`);

  console.log('\n# Motor: recuperación (navegador nuevo tras el fallo)');
  const ok = await intentar('<!doctype html><html><body><p>listo</p><script>window.__PDF_LISTO = { paginas: 1 };</script></body></html>');
  comprobar('genera de nuevo tras los fallos', ok.codigo === 'SIN_ERROR', `${ok.codigo} ${ok.ms} ms`);

  console.log('\n# Motor: generar() sin turno se rechaza');
  try {
    await motor.generar({ fotos: new Map(), grandes: new Set(), construirHtml: () => '' });
    comprobar('generar sin turno rechazado', false);
  } catch (e) {
    comprobar('generar sin turno rechazado', e instanceof PdfRenderError, e.message);
  }
  await motor.onModuleDestroy();
  delete process.env.PDF_RENDER_TIMEOUT_MS;
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

function chromiumHeadless() {
  if (process.platform !== 'win32') return 0;
  const salida = execFileSync('powershell.exe', [
    '-NoProfile',
    '-Command',
    "@(Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | Where-Object { $_.CommandLine -match '--headless' }).Count",
  ]).toString();
  return Number(salida.trim()) || 0;
}

function auditoria(desdeId) {
  const sql = `select coalesce(json_agg(json_build_object('id',id,'fmt',export_format,'result',result,'code',error_code) order by id),'[]') from organigrama.org_chart_directory_export_audit where id > ${Number(desdeId)}`;
  return JSON.parse(
    execFileSync('docker', ['exec', 'organigrama-qa-vacantes', 'psql', '-U', 'qa', '-d', 'organigrama_qa_pdf', '-tAc', sql]).toString().trim(),
  );
}
const ultimoId = () => {
  const s = execFileSync('docker', ['exec', 'organigrama-qa-vacantes', 'psql', '-U', 'qa', '-d', 'organigrama_qa_pdf', '-tAc',
    'select coalesce(max(id),0) from organigrama.org_chart_directory_export_audit']).toString();
  return Number(s.trim());
};

async function levantar(env) {
  const hijo = spawn(process.execPath, [MAIN], {
    cwd: CWD,
    env: { ...process.env, ...env, PORT: String(PUERTO), CORS_ORIGIN: 'http://localhost:5177' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  hijo.stdout.on('data', (d) => (log += d));
  hijo.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return { hijo, log: () => log };
    } catch {
      /* aún arrancando */
    }
    await esperar(500);
  }
  hijo.kill();
  throw new Error(`El backend temporal no arrancó:\n${log.slice(-2000)}`);
}

async function detener(hijo) {
  hijo.kill('SIGTERM');
  for (let i = 0; i < 20 && hijo.exitCode === null; i++) await esperar(250);
  if (hijo.exitCode === null) hijo.kill('SIGKILL');
}

async function token() {
  const r = await fetch(`${BASE}/api/auth/dev-login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'qa_sintetico_export_pdf@cun.edu.co' }),
  });
  const j = await r.json();
  return { authorization: `Bearer ${j.accessToken || j.access_token || j.token}` };
}

(async () => {
  let fallas = 0;
  const comprobar = (n, ok, d = '') => {
    if (!ok) fallas += 1;
    console.log(`${ok ? 'OK ' : 'FALLA'} ${n}${d ? ` — ${d}` : ''}`);
  };
  const chromiumAntes = chromiumHeadless();
  for (const caso of CASOS) {
    console.log(`\n# ${caso.nombre}`);
    const desde = ultimoId();
    const { hijo, log } = await levantar(caso.env);
    try {
      const h = await token();
      const t0 = Date.now();
      const r = await fetch(`${BASE}/api/org-chart/export/pdf`, { headers: h });
      const cuerpo = await r.text();
      comprobar(`503 ${caso.codigo}`, r.status === 503 && cuerpo.includes(caso.codigo), `status=${r.status} ${Date.now() - t0} ms ${cuerpo.slice(0, 160)}`);
      comprobar('respuesta sin rutas ni trazas internas', !/[A-Z]:\\|\/usr\/|at\s+\w+\s+\(/.test(cuerpo));
      const filas = auditoria(desde);
      comprobar(`auditoría ERROR ${caso.codigo}`, filas.some((f) => f.fmt === 'pdf' && f.result === 'ERROR' && f.code === caso.codigo), JSON.stringify(filas));
      // Segunda solicitud en el MISMO proceso: el motor no queda bloqueado (turno liberado).
      const r2 = await fetch(`${BASE}/api/org-chart/export/pdf`, { headers: h });
      const c2 = await r2.text();
      comprobar('segunda solicitud responde (turno liberado)', r2.status === 503 && c2.includes(caso.codigo), `status=${r2.status}`);
    } finally {
      await detener(hijo);
      const motor = log().split('\n').filter((l) => /PdfRenderer|OrgChartPdfExport/.test(l));
      console.log(motor.map((l) => `   log: ${l.replace(/\x1b\[[0-9;]*m/g, '').replace(/^.*?(\[Pdf|\[Org)/, '$1').slice(0, 200)}`).join('\n'));
    }
    await esperar(1500);
    const huérfanos = chromiumHeadless() - chromiumAntes;
    comprobar('sin Chromium huérfano tras detener', huérfanos <= 0, `diferencia=${huérfanos}`);
  }
  await casosDelMotor(comprobar);
  // Tras un tiempo agotado el cierre de Chromium no se espera (no retiene la
  // respuesta) y en Windows tarda 8–13 s: se espera hasta 20 s antes de contar.
  let restantes = chromiumHeadless() - chromiumAntes;
  for (let i = 0; i < 20 && restantes > 0; i++) {
    await esperar(1000);
    restantes = chromiumHeadless() - chromiumAntes;
  }
  comprobar('sin Chromium huérfano tras los casos del motor', restantes <= 0, `diferencia=${restantes}`);
  console.log(`\n${fallas ? `${fallas} FALLAS` : 'todas las comprobaciones OK'}`);
  process.exitCode = fallas ? 1 : 0;
})().catch((e) => {
  console.error(e);
  process.exitCode = 2;
});
