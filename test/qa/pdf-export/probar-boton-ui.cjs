/**
 * QA del exportador PDF · Botón en la app (navegador real, entorno QA aislado).
 *
 * Inicia sesión por dev-login (solo QA), abre /org en el Vite QA y comprueba:
 *  - cuenta solo-PDF: aparece «Descargar PDF» (y no Excel/HTML);
 *  - estado de carga («Generando PDF…», botones deshabilitados, aria-busy);
 *  - doble clic → UNA sola solicitud al backend;
 *  - la descarga llega como organigrama-AAAA-MM-DD.pdf (%PDF-);
 *  - la app sigue respondiendo mientras se genera (no se bloquea);
 *  - directora (HTML + Excel, sin PDF): sin botón PDF, con los otros dos;
 *  - permiso revocado con sesión vigente: 403 → mensaje y el botón desaparece.
 *
 * Uso: node test/qa/pdf-export/probar-boton-ui.cjs [--app http://localhost:5177] [--api http://localhost:3014] [--salida <carpeta>]
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require(
  // playwright-core vive en el renderizador independiente (fase 6); el backend ya no lo declara.
  require.resolve('playwright-core', { paths: [require('node:path').resolve(__dirname, '../../../servicios/renderizador-pdf')] }),
);

const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const APP = arg('app', 'http://localhost:5177');
const API = arg('api', 'http://localhost:3014');
const SALIDA = path.resolve(arg('salida', path.join(__dirname, '../../../../qa-pdf/capturas')));
for (const u of [APP, API]) if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(u)) throw new Error(`Solo QA local: ${u}`);

const psql = (sql) =>
  execFileSync('docker', ['exec', 'organigrama-qa-vacantes', 'psql', '-U', 'qa', '-d', 'organigrama_qa_pdf', '-tAc', sql]).toString().trim();

let fallas = 0;
const comprobar = (n, ok, d = '') => {
  if (!ok) fallas += 1;
  console.log(`${ok ? 'OK ' : 'FALLA'} ${n}${d ? ` — ${d}` : ''}`);
};

async function sesion(browser, email) {
  const r = await fetch(`${API}/api/auth/dev-login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  const { accessToken, user } = await r.json();
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(
    ([t, u]) => {
      sessionStorage.setItem('organigrama.accessToken', t);
      sessionStorage.setItem('organigrama.authUser', u);
    },
    [accessToken, JSON.stringify(user)],
  );
  const page = await ctx.newPage();
  const pedidosPdf = [];
  page.on('request', (req) => {
    if (req.url().includes('/api/org-chart/export/pdf')) pedidosPdf.push(Date.now());
  });
  await page.goto(`${APP}/org`, { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Descarga del organigrama activo').waitFor({ timeout: 30000 });
  return { ctx, page, pedidosPdf };
}

(async () => {
  fs.mkdirSync(SALIDA, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    // ── Cuenta solo PDF ────────────────────────────────────────────────
    const { ctx, page, pedidosPdf } = await sesion(browser, 'qa_sintetico_export_pdf@cun.edu.co');
    const barra = page.getByLabel('Descarga del organigrama activo');
    const pdf = barra.getByRole('button', { name: /PDF/ });
    comprobar('solo-PDF: botón «Descargar PDF» visible', await pdf.isVisible(), await pdf.innerText());
    comprobar('solo-PDF: sin botones Excel/HTML', (await barra.getByRole('button', { name: /Excel|HTML/ }).count()) === 0);
    await barra.screenshot({ path: path.join(SALIDA, 'barra-solo-pdf.png') });

    const descarga = page.waitForEvent('download', { timeout: 120000 });
    await pdf.dblclick(); // doble clic deliberado
    await page.waitForTimeout(300);
    const textoCarga = await pdf.innerText();
    comprobar('estado de carga «Generando PDF…» y botón deshabilitado', /Generando PDF/.test(textoCarga) && (await pdf.isDisabled()), textoCarga);
    comprobar('aria-busy=true durante la generación', (await pdf.getAttribute('aria-busy')) === 'true');
    await barra.screenshot({ path: path.join(SALIDA, 'barra-generando.png') });

    // La app no se bloquea: el hilo principal responde mientras se genera.
    const t0 = Date.now();
    const eco = await page.evaluate(() => new Promise((r) => setTimeout(() => r(document.title), 50)));
    comprobar('la app responde durante la generación', Date.now() - t0 < 1000 && typeof eco === 'string', `${Date.now() - t0} ms`);

    const d = await descarga;
    const destino = path.join(SALIDA, `ui-${d.suggestedFilename()}`);
    await d.saveAs(destino);
    const cabecera = fs.readFileSync(destino).subarray(0, 5).toString();
    comprobar('descarga organigrama-AAAA-MM-DD.pdf válida', /^organigrama-\d{4}-\d{2}-\d{2}\.pdf$/.test(d.suggestedFilename()) && cabecera === '%PDF-', `${d.suggestedFilename()} ${(fs.statSync(destino).size / 1024).toFixed(0)} KB`);
    await pdf.waitFor({ state: 'visible' });
    await page.waitForFunction(() => {
      const b = [...document.querySelectorAll('button')].find((x) => /PDF/.test(x.textContent || ''));
      return b && !b.disabled;
    });
    comprobar('doble clic → una sola solicitud', pedidosPdf.length === 1, `solicitudes=${pedidosPdf.length}`);
    comprobar('el botón vuelve a «Descargar PDF»', (await pdf.innerText()).trim() === 'Descargar PDF');

    // ── Revocación con sesión vigente ──────────────────────────────────
    psql("delete from core.person_permission where person_id = 910998 and permission_code = 'ORG_DIRECTORY_EXPORT_PDF'");
    try {
      await pdf.click();
      const alerta = barra.getByRole('alert');
      await alerta.waitFor({ timeout: 30000 });
      comprobar('revocado: mensaje de acceso denegado', /Acceso denegado.*PDF/.test(await alerta.innerText()), await alerta.innerText());
      comprobar('revocado: el botón PDF desaparece', (await barra.getByRole('button', { name: /PDF/ }).count()) === 0);
      await barra.screenshot({ path: path.join(SALIDA, 'barra-revocado.png') });
    } finally {
      psql("insert into core.person_permission (person_id, permission_code) values (910998, 'ORG_DIRECTORY_EXPORT_PDF') on conflict do nothing");
    }
    await ctx.close();

    // ── Directora: HTML + Excel, sin PDF ───────────────────────────────
    const dir = await sesion(browser, 'qa_sintetico_directora@cun.edu.co');
    const barraDir = dir.page.getByLabel('Descarga del organigrama activo');
    comprobar('directora: Excel y HTML visibles', (await barraDir.getByRole('button', { name: /Excel|HTML/ }).count()) === 2);
    comprobar('directora: sin botón PDF', (await barraDir.getByRole('button', { name: /PDF/ }).count()) === 0);
    comprobar('directora: texto original «Excel y HTML del organigrama»', /Excel y HTML del organigrama/.test(await barraDir.innerText()));
    await barraDir.screenshot({ path: path.join(SALIDA, 'barra-directora.png') });
    await dir.ctx.close();
  } finally {
    await browser.close();
  }
  console.log(fallas ? `\n${fallas} FALLAS` : '\ntodas las comprobaciones OK');
  process.exitCode = fallas ? 1 : 0;
})().catch((e) => {
  console.error(e);
  process.exitCode = 2;
});
