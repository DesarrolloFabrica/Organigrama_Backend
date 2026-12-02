/**
 * QA del exportador PDF · Analiza un PDF: páginas, tamaño A4, enlaces internos,
 * fuentes incrustadas e imágenes (cantidad, dimensiones, filtro y peso).
 * Sin dependencias: lee los diccionarios de objeto del archivo.
 *
 * Uso: node test/qa/pdf-export/analizar-pdf.cjs archivo.pdf [--json]
 */
'use strict';
const fs = require('node:fs');

function analizar(ruta) {
  const buf = fs.readFileSync(ruta);
  const txt = buf.toString('latin1');
  const objetos = [];
  const re = /(\d+) 0 obj\s*<<([\s\S]*?)>>\s*stream\r?\n/g;
  for (let m = re.exec(txt); m; m = re.exec(txt)) {
    const dic = m[2];
    const largo = Number((/\/Length (\d+)/.exec(dic) || [])[1] || 0);
    objetos.push({ id: m[1], dic, largo });
  }
  const imagenes = objetos.filter((o) => /\/Subtype\s*\/Image/.test(o.dic));
  const enmascaras = new Set(imagenes.map((o) => (/\/SMask (\d+) 0 R/.exec(o.dic) || [])[1]).filter(Boolean));
  const det = imagenes.map((o) => ({
    id: o.id,
    w: Number((/\/Width (\d+)/.exec(o.dic) || [])[1]),
    h: Number((/\/Height (\d+)/.exec(o.dic) || [])[1]),
    filtro: (/\/Filter\s*\/(\w+)/.exec(o.dic) || [])[1] || '—',
    kb: Math.round(o.largo / 1024),
    mascara: enmascaras.has(o.id),
  }));
  const porFiltro = {};
  for (const d of det) {
    const k = `${d.filtro}${d.mascara ? ' (máscara alfa)' : ''}`;
    porFiltro[k] = porFiltro[k] || { n: 0, kb: 0 };
    porFiltro[k].n += 1;
    porFiltro[k].kb += d.kb;
  }
  const fuentes = objetos.filter((o) => /\/Length1|\/Subtype\s*\/(Type1C|CIDFontType0C|OpenType)/.test(o.dic));
  return {
    kb: Math.round(buf.length / 1024),
    paginas: (txt.match(/\/Type\s*\/Page[^s]/g) || []).length,
    mediaBox: [...new Set(txt.match(/\/MediaBox\s*\[[^\]]+\]/g) || [])],
    enlacesInternos: (txt.match(/\/Subtype\s*\/Link/g) || []).length,
    destinos: (txt.match(/\/Dest\b/g) || []).length,
    enlacesExternos: (txt.match(/\/URI\s*\(/g) || []).length,
    fuentesIncrustadas: fuentes.length,
    kbFuentes: Math.round(fuentes.reduce((s, f) => s + f.largo, 0) / 1024),
    nombresFuentes: [...new Set((txt.match(/\/BaseFont\s*\/[A-Z]{6}\+([\w-]+)/g) || []).map((s) => s.split('+')[1]))],
    imagenes: det.length,
    imagenesPorFiltro: porFiltro,
    mayores: det.sort((a, b) => b.kb - a.kb).slice(0, 8),
  };
}

if (require.main === module) {
  const r = analizar(process.argv[2]);
  console.log(JSON.stringify(r, null, process.argv.includes('--json') ? 0 : 1));
}
module.exports = { analizar };
