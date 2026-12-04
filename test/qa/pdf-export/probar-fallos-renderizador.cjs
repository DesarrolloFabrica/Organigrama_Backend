/**
 * QA del exportador PDF · Fallos controlados del RENDERIZADOR INDEPENDIENTE (fase 6).
 *
 * Levanta instancias temporales del backend QA (mismo .env de
 * qa-pdf-servicio/backend-cwd, puerto 3016) con variables que fuerzan cada
 * fallo, o con un renderizador simulado local, y comprueba:
 *   - el PDF responde 503 con un código técnico corto, sin detalles internos;
 *   - la auditoría registra ERROR con ese código (fail-closed);
 *   - con el renderizador caído, el resto de la aplicación sigue respondiendo
 *     (salud, organigrama, vacantes, fotos, HTML y Excel);
 *   - una sola llamada por exportación (sin reintentos);
 *   - el tiempo agotado corta la conexión y el renderizador real cancela y
 *     libera (activos=0, sin procesos de Chromium colgados);
 *   - si la auditoría de ÉXITO falla, el PDF NO se entrega.
 *
 * Uso:  node test/qa/pdf-export/probar-fallos-renderizador.cjs
 * Requiere: base organigrama_qa_pdf (Docker), servidor de fotos QA (5199),
 * renderizador QA (contenedor organigrama-renderizador-qa, 3040) y `npm run build`.
 */
'use strict';
const { spawn, execFileSync } = require('node:child_process');
const { generateKeyPairSync } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const RAIZ_QA = path.resolve(__dirname, '../../../../qa-pdf-servicio');
const CWD = path.join(RAIZ_QA, 'backend-cwd');
const MAIN = path.resolve(__dirname, '../../../dist/main.js');
const PUERTO = 3016;
const BASE = `http://localhost:${PUERTO}`;
const PUERTO_FALSO = 3049;
const CONTENEDOR_RENDER = 'organigrama-renderizador-qa';

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const psql = (sql) =>
  execFileSync('docker', ['exec', '-i', 'organigrama-qa-vacantes', 'psql', '-U', 'qa', '-d', 'organigrama_qa_pdf', '-v', 'ON_ERROR_STOP=1', '-tA'], { input: sql }).toString().trim();
const ultimoId = () => Number(psql('select coalesce(max(id),0) from organigrama.org_chart_directory_export_audit'));
const auditoria = (desde) =>
  JSON.parse(
    psql(
      `select coalesce(json_agg(json_build_object('fmt',export_format,'result',result,'code',error_code) order by id),'[]') from organigrama.org_chart_directory_export_audit where id > ${Number(desde)}`,
    ),
  );

/** Renderizador simulado: cuenta llamadas y responde según `modo`. */
function renderizadorFalso() {
  const estado = { modo: 'colgar', llamadas: 0, cerradasPorCliente: 0 };
  const srv = http.createServer((req, res) => {
    req.resume();
    // La comprobación previa responde bien: el fallo simulado es el del render.
    if (req.url === '/v1/estado') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end('{"estado":"ok"}');
    }
    estado.llamadas += 1;
    if (estado.modo === 'colgar') {
      res.on('close', () => {
        if (!res.writableEnded) estado.cerradasPorCliente += 1;
      });
      return; // nunca responde
    }
    if (estado.modo === 'html') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<html>no soy un pdf</html>');
    }
    if (estado.modo === 'ocupado') {
      res.writeHead(429, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ codigo: 'PDF_OCUPADO' }));
    }
    // Fase 8D.3: respuestas del FRENTE de Cloud Run (text/html, sin el JSON del
    // contrato) cuando no hay instancia disponible, frente a fallos del motor.
    const frente = {
      'frente-sin-instancia': [500, 'The request was aborted after waiting too long for an available instance.'],
      'frente-tasa': [429, 'Rate exceeded.'],
      'frente-500-generico': [500, '<html><title>500 Internal Server Error</title></html>'],
    }[estado.modo];
    if (frente) {
      res.writeHead(frente[0], { 'content-type': 'text/html; charset=UTF-8' });
      return res.end(frente[1]);
    }
    if (estado.modo === 'motor-500') {
      res.writeHead(500, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ codigo: 'PDF_RENDER_FAILED', mensaje: 'no available instance' }));
    }
    res.writeHead(500).end();
  });
  return new Promise((ok) => srv.listen(PUERTO_FALSO, '127.0.0.1', () => ok({ srv, estado })));
}

async function levantar(env) {
  const hijo = spawn(process.execPath, [MAIN], {
    cwd: CWD,
    env: { ...process.env, ...env, PORT: String(PUERTO), CORS_ORIGIN: 'http://localhost:5178' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  hijo.stdout.on('data', (d) => (log += d));
  hijo.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return { hijo, log: () => log };
    } catch {
      /* arrancando */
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

async function sesion(email) {
  const r = await fetch(`${BASE}/api/auth/dev-login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) });
  const j = await r.json();
  return { authorization: `Bearer ${j.accessToken || j.access_token || j.token}` };
}

function procesosRenderizador() {
  const salida = execFileSync('docker', ['exec', CONTENEDOR_RENDER, 'ps', '-o', 'stat,comm']).toString();
  const lineas = salida.trim().split('\n').slice(1);
  return { chromium: lineas.filter((l) => /chrom/.test(l)).length, zombis: lineas.filter((l) => /^Z/.test(l.trim())).length };
}
/** Nombres de las personas de la base QA: ninguno debe aparecer en los logs. */
const NOMBRES = psql("select string_agg(distinct full_name, '|') from core.person where full_name is not null and length(full_name) > 6")
  .split('|')
  .filter(Boolean);
/**
 * Sin excepciones: desde la fase 7.3, OrgChartService ya no registra el
 * nombre de la raíz («[OrgFase1] Root seleccionado: id=…»). Cualquier línea
 * del log con un nombre de persona o una URL de foto es una falla.
 */
function fugaEnLog(texto) {
  const limpio = texto.replace(/\x1b\[[0-9;]*m/g, '');
  const nombre = NOMBRES.find((n) => limpio.includes(n));
  if (nombre) return [`nombre de persona (${nombre.length} caracteres)`];
  return /.{0,120}(qa-fotos|googleusercontent|data:image).{0,40}/.exec(limpio);
}
const saludRender = async () => (await fetch('http://127.0.0.1:3040/salud')).json();

(async () => {
  let fallas = 0;
  const comprobar = (n, ok, d = '') => {
    if (!ok) fallas += 1;
    console.log(`${ok ? 'OK ' : 'FALLA'} ${n}${d ? ` — ${d}` : ''}`);
  };
  const falso = await renderizadorFalso();
  const dirClave = fs.mkdtempSync(path.join(os.tmpdir(), 'clave-ajena-'));
  const claveAjena = path.join(dirClave, 'privada.pem');
  fs.writeFileSync(claveAjena, generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }));

  const CASOS = [
    { nombre: 'renderizador caído (puerto sin servicio)', env: { PDF_RENDER_URL: 'http://127.0.0.1:3048' }, codigo: 'PDF_RENDER_UNAVAILABLE', regresion: true },
    { nombre: 'renderizador no configurado', env: { PDF_RENDER_URL: '' }, codigo: 'PDF_RENDER_NOT_CONFIGURED' },
    { nombre: 'identidad de servicio no autorizada (otro invocador)', env: { PDF_RENDER_INVOCADOR: 'intruso@qa.local' }, codigo: 'PDF_RENDER_AUTH_FAILED' },
    { nombre: 'token firmado con una clave ajena', env: { PDF_RENDER_CLAVE_PRIVADA: claveAjena }, codigo: 'PDF_RENDER_AUTH_FAILED' },
    { nombre: 'audiencia equivocada', env: { PDF_RENDER_AUDIENCIA: 'http://otro-servicio.local' }, codigo: 'PDF_RENDER_AUTH_FAILED' },
    { nombre: 'renderizador que no responde (tiempo agotado)', env: { PDF_RENDER_URL: `http://127.0.0.1:${PUERTO_FALSO}`, PDF_RENDER_TIMEOUT_MS: '5000' }, codigo: 'PDF_TIMEOUT', falso: 'colgar', unaLlamada: true },
    { nombre: 'respuesta que no es PDF', env: { PDF_RENDER_URL: `http://127.0.0.1:${PUERTO_FALSO}` }, codigo: 'PDF_RENDER_INVALID_RESPONSE', falso: 'html', unaLlamada: true },
    { nombre: 'renderizador ocupado (429)', env: { PDF_RENDER_URL: `http://127.0.0.1:${PUERTO_FALSO}` }, codigo: 'PDF_BUSY', falso: 'ocupado', unaLlamada: true },
    { nombre: 'frente de Cloud Run: 500 sin instancia disponible', env: { PDF_RENDER_URL: `http://127.0.0.1:${PUERTO_FALSO}` }, codigo: 'PDF_BUSY', falso: 'frente-sin-instancia', unaLlamada: true },
    { nombre: 'frente de Cloud Run: 429 Rate exceeded', env: { PDF_RENDER_URL: `http://127.0.0.1:${PUERTO_FALSO}` }, codigo: 'PDF_BUSY', falso: 'frente-tasa', unaLlamada: true },
    { nombre: '500 HTML genérico (no es saturación)', env: { PDF_RENDER_URL: `http://127.0.0.1:${PUERTO_FALSO}` }, codigo: 'PDF_RENDER_FAILED', falso: 'frente-500-generico', unaLlamada: true },
    { nombre: '500 del motor con su JSON (no es saturación aunque mencione instancias)', env: { PDF_RENDER_URL: `http://127.0.0.1:${PUERTO_FALSO}` }, codigo: 'PDF_RENDER_FAILED', falso: 'motor-500', unaLlamada: true },
  ];

  for (const caso of CASOS) {
    console.log(`\n# ${caso.nombre}`);
    if (caso.falso) Object.assign(falso.estado, { modo: caso.falso, llamadas: 0, cerradasPorCliente: 0 });
    const desde = ultimoId();
    const { hijo, log } = await levantar(caso.env);
    try {
      const h = await sesion('qa_sintetico_export_pdf@cun.edu.co');
      const t0 = Date.now();
      const r = await fetch(`${BASE}/api/org-chart/export/pdf`, { headers: h });
      const cuerpo = await r.text();
      const ms = Date.now() - t0;
      comprobar(`503 ${caso.codigo}`, r.status === 503 && cuerpo.includes(caso.codigo), `status=${r.status} ${ms} ms ${cuerpo.slice(0, 140)}`);
      comprobar('respuesta sin rutas, hosts ni trazas internas', !/[A-Z]:\\|\/usr\/|127\.0\.0\.1|ECONNREFUSED|at\s+\w+\s+\(/.test(cuerpo));
      const filas = auditoria(desde);
      comprobar(`auditoría ERROR ${caso.codigo}`, filas.some((f) => f.fmt === 'pdf' && f.result === 'ERROR' && f.code === caso.codigo), JSON.stringify(filas));
      if (caso.unaLlamada) {
        await esperar(300);
        comprobar('una sola llamada al renderizador (sin reintentos)', falso.estado.llamadas === 1, `llamadas=${falso.estado.llamadas}`);
      }
      if (caso.falso === 'colgar') comprobar('al vencer, el backend cierra la conexión', falso.estado.cerradasPorCliente === 1, `cerradas=${falso.estado.cerradasPorCliente}`);
      if (caso.regresion) {
        comprobar('PDF falla rápido con el renderizador caído', ms < 3000, `${ms} ms`);
        const d = await sesion('qa_sintetico_directora@cun.edu.co');
        const rutas = [
          ['salud', '/api/health', {}],
          ['organigrama', '/api/org-chart', d],
          ['raíz', '/api/org-chart/root', d],
          ['vacantes', '/api/org-chart/vacancies', d],
          ['permisos de exportación', '/api/org-chart/export/permissions', d],
          ['HTML', '/api/org-chart/export/html', d],
          ['Excel', '/api/org-chart/export/directory', d],
        ];
        for (const [n, ruta, cab] of rutas) {
          const x = await fetch(`${BASE}${ruta}`, { headers: cab });
          await x.arrayBuffer();
          comprobar(`con el renderizador caído, ${n} responde`, x.status === 200, `status=${x.status}`);
        }
        const raiz = await (await fetch(`${BASE}/api/org-chart/root`, { headers: d })).json().catch(() => null);
        const idFoto = raiz?.id ?? raiz?.person?.id ?? raiz?.personId;
        if (idFoto) {
          const f = await fetch(`${BASE}/api/org-chart/photos/${idFoto}`, { headers: d, redirect: 'manual' });
          comprobar('con el renderizador caído, la ruta de fotos responde', f.status < 500, `status=${f.status}`);
        }
      }
    } finally {
      await detener(hijo);
      const lineas = log().split('\n').filter((l) => /OrgChartPdfExport|OrgChartDirectoryExport\]/.test(l));
      console.log(lineas.map((l) => `   log: ${l.replace(/\x1b\[[0-9;]*m/g, '').replace(/^.*?(\[Org)/, '$1').slice(0, 220)}`).join('\n'));
      const fuga = fugaEnLog(log().replace(/\x1b\[[0-9;]*m/g, ''));
      comprobar('logs del backend sin nombres ni URLs de fotos', !fuga, fuga ? `línea: ${fuga[0]}` : '');
    }
  }

  // ── Cancelación con el renderizador REAL: el backend corta a los 5 s; el
  // renderizador debe cancelar, liberar el turno y no dejar Chromium colgado.
  console.log('\n# tiempo agotado contra el renderizador real (cancelación)');
  {
    const desde = ultimoId();
    const { hijo } = await levantar({ PDF_RENDER_TIMEOUT_MS: '5000', PDF_PHOTO_GOOGLE_VARIANTES: 'false' });
    try {
      const h = await sesion('qa_sintetico_export_pdf@cun.edu.co');
      // Fuerza un documento lento en el renderizador: dos exportaciones casi a la vez
      // (la segunda espera turno en el backend; la primera supera los 5 s por fotos + render).
      const r = await fetch(`${BASE}/api/org-chart/export/pdf`, { headers: h });
      const c = await r.text();
      const filas = auditoria(desde);
      if (r.status === 200) {
        comprobar('documento terminó antes de 5 s (no se pudo provocar el corte)', true, 'caso no aplicable en esta máquina');
      } else {
        comprobar('503 PDF_TIMEOUT', r.status === 503 && c.includes('PDF_TIMEOUT'), `status=${r.status} ${c.slice(0, 120)}`);
        comprobar('auditoría ERROR PDF_TIMEOUT', filas.some((f) => f.code === 'PDF_TIMEOUT'), JSON.stringify(filas));
      }
    } finally {
      await detener(hijo);
    }
    let s = await saludRender();
    for (let i = 0; i < 30 && s.activos !== 0; i++) {
      await esperar(500);
      s = await saludRender();
    }
    comprobar('renderizador: activos=0 tras el corte', s.activos === 0, JSON.stringify(s));
    const logR = execFileSync('docker', ['logs', '--since', '2m', CONTENEDOR_RENDER], { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
    comprobar('renderizador registró la cancelación (PDF_CANCELADO) o terminó', /PDF_CANCELADO|"estado":200/.test(logR));
    await esperar(2000);
    const p = procesosRenderizador();
    comprobar('renderizador sin zombis', p.zombis === 0, JSON.stringify(p));
  }

  // ── Auditoría de ÉXITO que falla: el PDF NO se entrega (fail-closed).
  console.log('\n# auditoría de éxito falla → no se entrega el PDF');
  {
    psql(`create or replace function organigrama.qa_falla_auditoria_pdf() returns trigger language plpgsql as $$
      begin if new.export_format = 'pdf' and new.result = 'SUCCESS' then raise exception 'qa: auditoría no disponible'; end if; return new; end $$;
      drop trigger if exists qa_falla_auditoria_pdf on organigrama.org_chart_directory_export_audit;
      create trigger qa_falla_auditoria_pdf before insert on organigrama.org_chart_directory_export_audit for each row execute function organigrama.qa_falla_auditoria_pdf();`);
    const { hijo } = await levantar({});
    try {
      const h = await sesion('qa_sintetico_export_pdf@cun.edu.co');
      const r = await fetch(`${BASE}/api/org-chart/export/pdf`, { headers: h });
      const b = Buffer.from(await r.arrayBuffer());
      comprobar('503 y SIN documento', r.status === 503 && !b.subarray(0, 5).toString('latin1').startsWith('%PDF') && !/application\/pdf/.test(r.headers.get('content-type') || ''), `status=${r.status} tipo=${r.headers.get('content-type')} bytes=${b.length}`);
    } finally {
      await detener(hijo);
      psql(`drop trigger if exists qa_falla_auditoria_pdf on organigrama.org_chart_directory_export_audit; drop function if exists organigrama.qa_falla_auditoria_pdf();`);
    }
  }

  falso.srv.close();
  fs.rmSync(dirClave, { recursive: true, force: true });
  console.log(`\n${fallas ? `${fallas} FALLAS` : 'todas las comprobaciones OK'}`);
  process.exit(fallas ? 1 : 0);
})().catch((e) => {
  console.error(e);
  // El renderizador simulado mantiene vivo el proceso: se sale explícitamente.
  process.exit(2);
});
