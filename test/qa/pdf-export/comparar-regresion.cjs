/**
 * QA del exportador PDF · Regresión de HTML y Excel contra la base.
 *
 * Descarga el HTML y el Excel del MISMO usuario y la MISMA base QA desde dos
 * backends: la base (sin el PDF) y la rama del PDF. Normaliza solo la marca de
 * hora de generación y compara byte a byte.
 *
 * Uso:  node test/qa/pdf-export/comparar-regresion.cjs --base http://localhost:3015 --rama http://localhost:3014
 */
'use strict';
const crypto = require('node:crypto');

const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const BASE = arg('base', 'http://localhost:3015');
const RAMA = arg('rama', 'http://localhost:3014');
for (const u of [BASE, RAMA]) if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(u)) throw new Error(`Solo QA local: ${u}`);
const EMAIL = 'qa_sintetico_directora@cun.edu.co';

async function token(base) {
  const r = await fetch(`${base}/api/auth/dev-login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: EMAIL }),
  });
  const j = await r.json();
  return `Bearer ${j.accessToken || j.access_token || j.token}`;
}

async function bajar(base, ruta, auth) {
  const r = await fetch(`${base}/api/org-chart/${ruta}`, { headers: { authorization: auth } });
  return { status: r.status, tipo: r.headers.get('content-type'), disp: r.headers.get('content-disposition'), texto: Buffer.from(await r.arrayBuffer()).toString('utf8') };
}

/** Quita solo marcas de fecha y hora (la generación es en otro instante). */
const normalizar = (t) =>
  t
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z?/g, '<ISO>')
    .replace(/\b\d{1,2}:\d{2}(:\d{2})?(\s?[ap]\.?\s?m\.?)?/gi, '<HORA>');

const sha = (t) => crypto.createHash('sha256').update(t).digest('hex').slice(0, 16);

(async () => {
  let fallas = 0;
  const [tb, tr] = [await token(BASE), await token(RAMA)];
  for (const [nombre, ruta] of [['HTML', 'export/html'], ['Excel', 'export/directory']]) {
    const b = await bajar(BASE, ruta, tb);
    const r = await bajar(RAMA, ruta, tr);
    const nb = normalizar(b.texto);
    const nr = normalizar(r.texto);
    const iguales = b.status === 200 && r.status === 200 && b.tipo === r.tipo && b.disp === r.disp && nb === nr;
    if (!iguales) fallas += 1;
    console.log(
      `${iguales ? 'OK ' : 'FALLA'} ${nombre}: base ${b.status} ${b.texto.length} B sha=${sha(nb)} | rama ${r.status} ${r.texto.length} B sha=${sha(nr)} | crudo ${b.texto === r.texto ? 'idéntico' : 'difiere solo en hora'}`,
    );
    if (!iguales && nb !== nr) {
      const i = [...nb].findIndex((c, k) => c !== nr[k]);
      console.log(`   primera diferencia en ${i}: base «${nb.slice(i - 60, i + 60)}» | rama «${nr.slice(i - 60, i + 60)}»`);
    }
  }
  // La base no conoce el PDF: el endpoint no existe allí (404) y la rama lo protege (403 a la directora).
  const pb = await bajar(BASE, 'export/pdf', tb);
  const pr = await bajar(RAMA, 'export/pdf', tr);
  console.log(`info PDF: base ${pb.status} (sin endpoint) | rama ${pr.status} (directora sin permiso PDF)`);
  if (pr.status !== 403) fallas += 1;
  console.log(fallas ? `${fallas} FALLAS` : 'HTML y Excel idénticos a la base (salvo la hora de generación)');
  process.exitCode = fallas ? 1 : 0;
})().catch((e) => {
  console.error(e);
  process.exitCode = 2;
});
