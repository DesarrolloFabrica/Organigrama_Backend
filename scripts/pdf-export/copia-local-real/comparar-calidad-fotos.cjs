/**
 * Validación con datos reales · Comparación visual de calidad fotográfica.
 *
 * Para UNA persona con retrato destacado (por defecto, la Coordinación
 * General) arma una lámina con:
 *   1. la foto de Google guardada (96 px) y la de mayor resolución (original),
 *      a tamaño natural, sin reescalar;
 *   2. su retrato destacado dentro del PDF: documento actual vs. variantes;
 *   3. una tarjeta de colaborador del mismo documento: actual vs. variantes.
 * Las capturas se toman del HTML real ya maquetado, a ~288 ppp
 * (deviceScaleFactor 3), sin ningún realce. Todo queda en la carpeta protegida.
 *
 * Uso: node scripts/pdf-export/copia-local-real/comparar-calidad-fotos.cjs \
 *        --actual <html> --alta <html> [--persona 1082] [--carpeta …]
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(
  // playwright-core vive en el renderizador independiente (fase 6); el backend ya no lo declara.
  require.resolve('playwright-core', { paths: [require('node:path').resolve(__dirname, '../../../servicios/renderizador-pdf')] }),
);

const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const CARPETA = path.resolve(arg('carpeta', 'C:/dev/Organigrama/_integracion/datos-reales-pdf'));
const ACTUAL = path.resolve(arg('actual'));
const ALTA = path.resolve(arg('alta'));
const PERSONA = arg('persona', '1082');
const SALIDA = path.join(CARPETA, 'fotos-resolucion');
const url = (f) => 'file:///' + f.split(path.sep).join('/');
const datos = (f) => `data:image/${path.extname(f).slice(1)};base64,${fs.readFileSync(f).toString('base64')}`;

async function recortes(navegador, html, etiqueta) {
  const p = await navegador.newPage({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 3 });
  await p.goto(url(html));
  await p.waitForFunction(() => window.__PDF_LISTO || window.__PDF_ERROR, null, { timeout: 120000 });
  // Retrato destacado de la Coordinación General y la primera tarjeta de su equipo.
  const retrato = p.locator('.cg-retrato .foto').first();
  const tarjeta = p.locator('.cg-equipo .tarjeta').first();
  const r = path.join(SALIDA, `cmp-retrato-${etiqueta}.png`);
  const t = path.join(SALIDA, `cmp-tarjeta-${etiqueta}.png`);
  await retrato.screenshot({ path: r });
  await tarjeta.screenshot({ path: t });
  await p.close();
  return { r, t };
}

(async () => {
  const b = await chromium.launch({ channel: 'chrome' });
  try {
    const a = await recortes(b, ACTUAL, 'actual');
    const h = await recortes(b, ALTA, 'alta');
    const s96 = path.join(SALIDA, `${PERSONA}-s96-c.jpeg`);
    const s0 = fs.readdirSync(SALIDA).find((f) => f.startsWith(`${PERSONA}-s0.`));
    const lamina = `<!doctype html><meta charset="utf-8"><style>
      body{font:14px system-ui;margin:24px;background:#f4f6fa;color:#0f172a}
      h2{margin:28px 0 10px;font-size:16px} .fila{display:flex;gap:28px;align-items:flex-start}
      figure{margin:0;background:#fff;padding:12px;border:1px solid #dbe2ea;border-radius:10px}
      figcaption{margin-top:8px;font-size:12px;color:#475569;max-width:420px}
      img{display:block;image-rendering:auto}
    </style>
    <h1 style="font-size:20px">Calidad fotográfica · persona ${PERSONA} (retrato destacado)</h1>
    <p>Sin realces ni reescalado artificial. Capturas a ~288 ppp del HTML maquetado del PDF.</p>
    <h2>1 · Archivo recibido de Google (tamaño natural)</h2>
    <div class="fila">
      <figure><img src="${datos(s96)}"><figcaption>Actual: URL guardada <code>=s96-c</code> · 96 × 96 px</figcaption></figure>
      ${s0 ? `<figure><img src="${datos(path.join(SALIDA, s0))}" style="max-width:520px"><figcaption>Original del mismo recurso <code>=s0</code> (mostrado reducido al ancho de la lámina)</figcaption></figure>` : ''}
    </div>
    <h2>2 · Retrato destacado (Coordinación General)</h2>
    <div class="fila">
      <figure><img src="${datos(a.r)}" style="width:420px"><figcaption>Documento actual (fuente 96 px)</figcaption></figure>
      <figure><img src="${datos(h.r)}" style="width:420px"><figcaption>Con variantes (original reducido a 720 px)</figcaption></figure>
    </div>
    <h2>3 · Tarjeta de colaborador</h2>
    <div class="fila">
      <figure><img src="${datos(a.t)}" style="width:300px"><figcaption>Documento actual (fuente 96 px)</figcaption></figure>
      <figure><img src="${datos(h.t)}" style="width:300px"><figcaption>Con variantes (=s256-c, reducida a 360 px como máximo)</figcaption></figure>
    </div>`;
    const archivo = path.join(SALIDA, `comparacion-calidad-${PERSONA}.html`);
    fs.writeFileSync(archivo, lamina, { mode: 0o600 });
    const p = await b.newPage({ viewport: { width: 1200, height: 900 } });
    await p.goto(url(archivo));
    await p.screenshot({ path: archivo.replace(/\.html$/, '.png'), fullPage: true });
    console.log(archivo.replace(/\.html$/, '.png'));
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
