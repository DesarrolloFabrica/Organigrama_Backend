/**
 * Validación con datos reales · Comparación antes/después de los textos que
 * estaban recortados. Busca cada elemento por su texto (cargo o nombre de
 * equipo) en el HTML ANTERIOR y en el ACTUAL, recorta su tarjeta o fila
 * completa a 2× y arma una lámina. Todo queda en la carpeta protegida.
 *
 * Uso: node scripts/pdf-export/copia-local-real/comparar-textos.cjs --antes <html> --despues <html> [--salida <carpeta>]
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
const ANTES = path.resolve(arg('antes'));
const DESPUES = path.resolve(arg('despues'));
const SALIDA = path.resolve(arg('salida', 'C:/dev/Organigrama/_integracion/datos-reales-pdf/textos-corregidos'));
const url = (f) => 'file:///' + f.split(path.sep).join('/');

/** Los nueve elementos recortados en la fase 4 (selector del contenedor + texto buscado). */
const CASOS = [
  ['.tarjeta', 'innovacion y transformacion edu . esp. innovaci'],
  ['.tarjeta', 'innovacion y transformacion educativa'],
  ['.tarjeta', 'analitica de datos'],
  ['.equipos-leyenda li', 'escuela de transformacion empresarial'],
  ['.equipos-leyenda li', 'escuela de transversales'],
  ['.tarjeta', 'coordinador escuela transformacion empresarial'],
  ['.tarjeta', 'profesional competencias ciudadanas'],
  ['.tarjeta', 'profesional competencias lectura critica'],
  ['.tarjeta', 'profesional competencias comunicativas'],
];

async function recortar(navegador, archivo, etiqueta) {
  const p = await navegador.newPage({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 2 });
  await p.goto(url(archivo));
  await p.waitForFunction(() => window.__PDF_LISTO || window.__PDF_ERROR, null, { timeout: 120000 });
  const salidas = [];
  for (let i = 0; i < CASOS.length; i += 1) {
    const [sel, texto] = CASOS[i];
    const idx = await p.evaluate(
      ([s, t]) => {
        const n = (x) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
        const todos = [...document.querySelectorAll(s)];
        return todos.findIndex((el) => n(el.textContent).includes(t));
      },
      [sel, texto],
    );
    if (idx < 0) {
      salidas.push(null);
      continue;
    }
    const f = path.join(SALIDA, `texto-${i + 1}-${etiqueta}.png`);
    // Con margen: el pie de la tarjeta se extiende 0,8 mm más allá de su caja (diseño).
    await p.locator(sel).nth(idx).scrollIntoViewIfNeeded();
    const caja = await p.locator(sel).nth(idx).boundingBox();
    await p.screenshot({ path: f, clip: { x: caja.x - 8, y: caja.y - 4, width: caja.width + 16, height: caja.height + 8 } });
    salidas.push(f);
  }
  await p.close();
  return salidas;
}

(async () => {
  fs.mkdirSync(SALIDA, { recursive: true });
  const b = await chromium.launch({ channel: 'chrome' });
  try {
    const a = await recortar(b, ANTES, 'antes');
    const d = await recortar(b, DESPUES, 'despues');
    const img = (f) => (f ? `<img src="data:image/png;base64,${fs.readFileSync(f).toString('base64')}">` : '<em>no encontrado</em>');
    const filas = CASOS.map(
      (c, i) => `<tr><td>${i + 1}</td><td>${c[0] === '.tarjeta' ? 'Cargo en tarjeta' : 'Lista lateral de equipos'}</td><td>${img(a[i])}</td><td>${img(d[i])}</td></tr>`,
    ).join('');
    const html = `<!doctype html><meta charset="utf-8"><style>
      body{font:13px system-ui;margin:20px;background:#f4f6fa;color:#0f172a} table{border-collapse:collapse}
      td,th{border:1px solid #dbe2ea;padding:8px;vertical-align:top;background:#fff} img{max-width:440px;display:block}
    </style><h1 style="font-size:18px">Textos recortados en la fase 4 · antes y después (datos reales)</h1>
    <table><tr><th>#</th><th>Elemento</th><th>Fase 4 (antes)</th><th>Fase 5 (después)</th></tr>${filas}</table>`;
    const archivo = path.join(SALIDA, 'comparacion-textos.html');
    fs.writeFileSync(archivo, html, { mode: 0o600 });
    const p = await b.newPage({ viewport: { width: 1100, height: 900 } });
    await p.goto(url(archivo));
    await p.screenshot({ path: archivo.replace(/\.html$/, '.png'), fullPage: true });
    console.log(archivo.replace(/\.html$/, '.png'), `antes=${a.filter(Boolean).length}/9 despues=${d.filter(Boolean).length}/9`);
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
