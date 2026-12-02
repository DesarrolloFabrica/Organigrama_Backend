/**
 * QA del exportador PDF · Capturas de cada página del documento generado.
 *
 * Abre el HTML exacto que el backend envía a Chromium (lo guarda
 * renderizar-sintetico.cjs junto al PDF), espera la maquetación y captura cada
 * página. Opcionalmente arma comparaciones lado a lado con las capturas del
 * prototipo aprobado (misma página, mismo tamaño).
 *
 * Uso: node test/qa/pdf-export/capturar-paginas.cjs documento.html carpetaSalida [carpetaPrototipo]
 */
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require(
  // playwright-core vive en el renderizador independiente (fase 6); el backend ya no lo declara.
  require.resolve('playwright-core', { paths: [require('node:path').resolve(__dirname, '../../../servicios/renderizador-pdf')] }),
);

const [html, salida, prototipo] = process.argv.slice(2);

(async () => {
  fs.mkdirSync(salida, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 1.5 });
  await page.route('**/*', (r) => r.abort());
  await page.setContent(fs.readFileSync(html, 'utf8'), { waitUntil: 'load' });
  await page.waitForFunction(() => window.__PDF_LISTO || window.__PDF_ERROR, null, { timeout: 90000 });
  await page.emulateMedia({ media: 'print' });
  const paginas = await page.$$('#documento .pagina');
  for (let i = 0; i < paginas.length; i += 1) {
    await paginas[i].screenshot({ path: path.join(salida, `pagina-${String(i + 1).padStart(2, '0')}.png`) });
  }
  console.log(`${paginas.length} capturas en ${salida}`);

  if (prototipo) {
    // Lado a lado: izquierda = prototipo aprobado, derecha = backend.
    const comp = await browser.newPage({ viewport: { width: 2000, height: 760 } });
    for (const archivo of fs.readdirSync(salida).filter((f) => /^pagina-\d+\.png$/.test(f))) {
      const a = path.join(prototipo, archivo);
      if (!fs.existsSync(a)) continue;
      const uri = (f) => `data:image/png;base64,${fs.readFileSync(f).toString('base64')}`;
      await comp.setContent(
        `<body style="margin:0;background:#111;display:flex;gap:16px;padding:12px;font:14px sans-serif;color:#ddd">
          <figure style="margin:0"><figcaption>Prototipo aprobado · ${archivo}</figcaption><img src="${uri(a)}" style="width:980px"></figure>
          <figure style="margin:0"><figcaption>Backend (Chromium) · ${archivo}</figcaption><img src="${uri(path.join(salida, archivo))}" style="width:980px"></figure>
        </body>`,
      );
      await comp.screenshot({ path: path.join(salida, `comparar-${archivo}`), fullPage: true });
    }
    console.log('comparaciones lado a lado generadas');
  }
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
