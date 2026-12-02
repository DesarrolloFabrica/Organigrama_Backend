/**
 * QA del exportador PDF · Fotografías SINTÉTICAS (ilustraciones, nunca fotos reales).
 *
 * Rasteriza con Chrome los retratos vectoriales del prototipo aprobado
 * (retratos-sinteticos.js) a JPEG 480×600, uno por persona del organigrama
 * sintético con foto «ok» (y variantes que necesitan bytes reales: lenta).
 * Salida: carpeta indicada (por defecto _integracion/qa-pdf/fotos), fuera de Git.
 *
 * Uso: node test/qa/pdf-export/generar-fotos-qa.cjs [carpetaSalida]
 */
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require(
  // playwright-core vive en el renderizador independiente (fase 6); el backend ya no lo declara.
  require.resolve('playwright-core', { paths: [require('node:path').resolve(__dirname, '../../../servicios/renderizador-pdf')] }),
);
const { organigramaSintetico } = require('./organigrama-sintetico.cjs');

const SALIDA = path.resolve(process.argv[2] || path.join(__dirname, '..', '..', '..', '..', 'qa-pdf', 'fotos'));

// Funciones mínimas que usan los retratos del prototipo (azar con semilla y mezcla de colores).
const SHIM = `window.Proto = {
  azar(semilla) { let a = semilla >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; },
  mezclar(a, b, w) { const h = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16)); const x = h(a), y = h(b);
    return '#' + x.map((v, i) => Math.round(v * (1 - w) + y[i] * w).toString(16).padStart(2, '0')).join(''); },
};`;

(async () => {
  fs.mkdirSync(SALIDA, { recursive: true });
  const { personas } = organigramaSintetico();
  const conFoto = personas.filter((p) => p.foto === 'ok' || p.foto === 'lenta');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage();
  await page.route('**/*', (r) => r.abort());
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ content: SHIM });
  await page.addScriptTag({ content: fs.readFileSync(path.join(__dirname, 'retratos-sinteticos.js'), 'utf8') });
  let n = 0;
  for (const p of conFoto) {
    const genero = /^(LAURA|VALENTINA|DANIELA|CAMILA|NATALIA|PAULA|ANDREA|CAROLINA|JULIANA|SOFÍA|MARIANA|DIANA|CATALINA|LORENA|ADRIANA|VIVIANA|TATIANA|ANGÉLICA|MARCELA|LILIANA|SANDRA|XIMENA|MANUELA|ISABEL|GABRIELA|LUISA|ALEJANDRA|JOHANA|YULIANA|ESTEFANÍA|MARÍA)/.test(p.nombre) ? 'F' : 'M';
    const b64 = await page.evaluate(
      async ({ id, genero }) => {
        const img = new Image();
        img.src = window.Proto.retrato(id, genero);
        await img.decode();
        const c = document.createElement('canvas');
        c.width = 480;
        c.height = 600;
        c.getContext('2d').drawImage(img, 0, 0, 480, 600);
        return c.toDataURL('image/jpeg', 0.86).split(',')[1];
      },
      { id: p.id, genero },
    );
    fs.writeFileSync(path.join(SALIDA, `${p.id}.jpg`), Buffer.from(b64, 'base64'));
    n += 1;
  }
  await browser.close();
  console.log(`${n} retratos sintéticos en ${SALIDA}`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
