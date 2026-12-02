/**
 * QA del exportador PDF · Pruebas HTTP contra el backend QA aislado (por defecto
 * http://localhost:3014, base organigrama_qa_pdf). Nunca contra producción.
 *
 * Cubre: permisos por cuenta, descarga autorizada, rechazos 403, cabeceras,
 * solicitudes simultáneas (cola y 503 PDF_BUSY) y regresión de HTML/Excel.
 *
 * Uso:  node test/qa/pdf-export/probar-http.cjs [--base http://localhost:3014] [--salida <carpeta>] [--simultaneas 4]
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const BASE = arg('base', 'http://localhost:3014');
const SALIDA = path.resolve(arg('salida', path.join(__dirname, '../../../../qa-pdf/salida')));
const SIMULTANEAS = Number(arg('simultaneas', '4'));
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) {
  throw new Error(`Solo QA local: ${BASE}`);
}

const CUENTAS = {
  pdf: 'qa_sintetico_export_pdf@cun.edu.co',
  directora: 'qa_sintetico_directora@cun.edu.co',
  admin: 'qa_sintetico_admin@cun.edu.co',
};

const resultados = [];
const comprobar = (nombre, ok, detalle = '') => {
  resultados.push({ nombre, ok, detalle });
  console.log(`${ok ? 'OK ' : 'FALLA'} ${nombre}${detalle ? ` — ${detalle}` : ''}`);
};

async function sesion(email) {
  const r = await fetch(`${BASE}/api/auth/dev-login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  const cuerpo = await r.json().catch(() => ({}));
  const token = cuerpo.accessToken || cuerpo.access_token || cuerpo.token;
  const cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  if (!r.ok || (!token && !cookie)) throw new Error(`dev-login ${email}: ${r.status}`);
  const h = {};
  if (token) h.authorization = `Bearer ${token}`;
  if (cookie) h.cookie = cookie;
  return h;
}

async function pedir(h, ruta) {
  const t0 = Date.now();
  const r = await fetch(`${BASE}/api/org-chart/${ruta}`, { headers: h });
  const buf = Buffer.from(await r.arrayBuffer());
  return { status: r.status, tipo: r.headers.get('content-type') || '', disp: r.headers.get('content-disposition') || '', buf, ms: Date.now() - t0 };
}

const codigoDe = (buf) => {
  try {
    const j = JSON.parse(buf.toString('utf8'));
    return j.code || j.codigo || (j.message && j.message.code) || j.message;
  } catch {
    return undefined;
  }
};

(async () => {
  fs.mkdirSync(SALIDA, { recursive: true });
  const h = {};
  for (const [k, email] of Object.entries(CUENTAS)) h[k] = await sesion(email);

  // 1) Permisos declarados por cuenta.
  const permisos = {};
  for (const k of Object.keys(CUENTAS)) {
    const r = await pedir(h[k], 'export/permissions');
    permisos[k] = JSON.parse(r.buf.toString('utf8'));
  }
  console.log('permisos', JSON.stringify(permisos));
  comprobar('cuenta PDF: solo pdf', permisos.pdf.pdf === true && !permisos.pdf.html && !permisos.pdf.xls);
  comprobar('directora: html+xls, sin pdf', permisos.directora.pdf === false && permisos.directora.html && permisos.directora.xls);
  comprobar('admin: sin pdf', permisos.admin.pdf === false);

  // 2) Rechazos sin permiso (403) y sin sesión (401).
  for (const k of ['directora', 'admin']) {
    const r = await pedir(h[k], 'export/pdf');
    comprobar(`${k}: GET export/pdf → 403`, r.status === 403, `status=${r.status}`);
  }
  const anon = await pedir({}, 'export/pdf');
  comprobar('sin sesión → 401', anon.status === 401, `status=${anon.status}`);
  const pdfNoHtml = await pedir(h.pdf, 'export/html');
  comprobar('cuenta PDF: export/html → 403 (permisos independientes)', pdfNoHtml.status === 403, `status=${pdfNoHtml.status}`);

  // 3) Descarga autorizada.
  const ok = await pedir(h.pdf, 'export/pdf');
  const esPdf = ok.buf.subarray(0, 5).toString() === '%PDF-';
  comprobar('cuenta PDF: descarga 200 application/pdf', ok.status === 200 && ok.tipo.startsWith('application/pdf') && esPdf, `status=${ok.status} tipo=${ok.tipo} ${(ok.buf.length / 1024).toFixed(0)} KB ${ok.ms} ms`);
  comprobar('Content-Disposition attachment organigrama-AAAA-MM-DD.pdf', /attachment;.*organigrama-\d{4}-\d{2}-\d{2}\.pdf/.test(ok.disp), ok.disp);
  if (esPdf) fs.writeFileSync(path.join(SALIDA, 'organigrama-http.pdf'), ok.buf);

  // 4) Solicitudes simultáneas: 1 en curso + PDF_MAX_QUEUE en cola; el resto → 503 PDF_BUSY.
  const lote = await Promise.all(Array.from({ length: SIMULTANEAS }, () => pedir(h.pdf, 'export/pdf')));
  const estados = lote.map((r) => (r.status === 200 ? 200 : `${r.status}:${codigoDe(r.buf)}`));
  console.log('simultáneas', JSON.stringify(estados), lote.map((r) => r.ms).join(' / '), 'ms');
  const ocupado = lote.filter((r) => r.status === 503);
  comprobar(
    `simultáneas (${SIMULTANEAS}): las aceptadas terminan en 200 y las rechazadas son 503 PDF_BUSY`,
    lote.every((r) => r.status === 200 || (r.status === 503 && /PDF_BUSY/.test(r.buf.toString()))),
    JSON.stringify(estados),
  );
  comprobar('simultáneas: al menos una completada', lote.some((r) => r.status === 200));
  if (SIMULTANEAS > 3) comprobar('simultáneas: cola llena produce 503', ocupado.length >= 1, `503=${ocupado.length}`);

  // 5) Regresión: HTML y Excel siguen respondiendo para la directora.
  const html = await pedir(h.directora, 'export/html');
  comprobar('regresión HTML 200 text/html', html.status === 200 && /text\/html/.test(html.tipo), `${(html.buf.length / 1024).toFixed(0)} KB ${html.ms} ms`);
  if (html.status === 200) fs.writeFileSync(path.join(SALIDA, 'regresion.html'), html.buf);
  const xls = await pedir(h.directora, 'export/directory');
  // El Excel histórico es .xls en HTML/SpreadsheetML (no un ZIP xlsx): mismo contrato que la base 4edf9e3.
  const esXls = xls.status === 200 && /application\/vnd\.ms-excel/.test(xls.tipo) && /attachment;.*\.xls"/.test(xls.disp);
  comprobar('regresión Excel 200 application/vnd.ms-excel (.xls)', esXls, `${(xls.buf.length / 1024).toFixed(0)} KB ${xls.ms} ms ${xls.disp}`);
  if (esXls) fs.writeFileSync(path.join(SALIDA, 'regresion.xls'), xls.buf);

  const fallas = resultados.filter((r) => !r.ok);
  fs.writeFileSync(path.join(SALIDA, 'probar-http.json'), JSON.stringify({ base: BASE, permisos, resultados }, null, 2));
  console.log(`\n${resultados.length - fallas.length}/${resultados.length} comprobaciones OK`);
  process.exitCode = fallas.length ? 1 : 0;
})().catch((e) => {
  console.error(e);
  process.exitCode = 2;
});
