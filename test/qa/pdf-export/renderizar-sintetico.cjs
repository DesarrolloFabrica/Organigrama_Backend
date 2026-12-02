/**
 * QA del exportador PDF · Genera el PDF SIN servidor ni base de datos.
 *
 * Usa los módulos COMPILADOS del backend (dist/): misma estructura
 * (pdf-structure.builder), misma plantilla (pdf-assets.service), mismo HTML y
 * mismo motor (pdf-renderer.service, Chromium). Los datos son el organigrama
 * sintético de organigrama-sintetico.cjs y las fotos, los retratos sintéticos
 * de generar-fotos-qa.cjs. Sirve para iterar la maquetación y como prueba de
 * integración del motor (tiempos, tamaño, páginas).
 *
 * Requiere `npm run build`.
 * Uso: node test/qa/pdf-export/renderizar-sintetico.cjs [salida.pdf] [carpetaFotos]
 */
'use strict';
const path = require('node:path');
const fs = require('node:fs');

const RAIZ = path.resolve(__dirname, '..', '..', '..');
const dist = (m) => require(path.join(RAIZ, 'dist', 'org-chart', 'pdf-export', m));
const { construirEstructuraPdf, idsRetratoGrande, marcarFotos, personasDelDocumento } = dist('pdf-structure.builder.js');
const { PdfAssetsService } = dist('pdf-assets.service.js');
const { construirHtmlPdf } = dist('pdf-html.builder.js');
const { PdfRendererService } = dist('pdf-renderer.service.js');
const { organigramaSintetico } = require('./organigrama-sintetico.cjs');

const SALIDA = path.resolve(process.argv[2] || path.join(RAIZ, '..', 'qa-pdf', 'salida', 'sintetico-sin-servidor.pdf'));
const FOTOS = path.resolve(process.argv[3] || path.join(RAIZ, '..', 'qa-pdf', 'fotos'));

(async () => {
  const { personas: base, areas, escuelas, raizId } = organigramaSintetico();
  // Igual que el exportador: elegibles = activos que no son docentes de planta ni vacantes.
  const activos = base.filter((p) => p.activo);
  const elegibles = activos.filter((p) => !/DOCENTE/.test(p.cargo) || /LIDER|LÍDER/.test(p.cargo));
  const personas = elegibles.map((p) => ({
    personId: String(p.id),
    fullName: p.nombre,
    roleName: p.cargo,
    areaName: areas[p.area].nombre,
    schoolName: p.escuela ? escuelas[p.escuela].nombre : '',
  }));
  // Ubicaciones de TODOS los activos (como la consulta: el jefe inactivo no es ubicación).
  const idsActivos = new Set(activos.map((p) => p.id));
  const placements = activos.flatMap((p) =>
    (p.jefes.length ? p.jefes : [null]).map((j) => ({
      personId: String(p.id),
      bossId: j == null ? null : String(j),
      areaName: areas[p.area].nombre,
      fullName: p.nombre,
    })),
  );
  void idsActivos;

  const t0 = Date.now();
  const modelo = construirEstructuraPdf({
    personas,
    placements,
    rootPersonId: String(raizId),
    versionLabel: 'Versión QA Sintética · qa-vigente (activa)',
    generadoEn: new Date(),
  });
  const fotos = new Map();
  for (const p of personasDelDocumento(modelo)) {
    const archivo = path.join(FOTOS, `${p.id}.jpg`);
    if (fs.existsSync(archivo)) fotos.set(p.id, { bytes: fs.readFileSync(archivo), contentType: 'image/jpeg' });
  }
  const plantilla = new PdfAssetsService().plantilla();
  const renderer = new PdfRendererService();
  let html = '';
  const r = await renderer.conTurno(() => renderer.generar({
    fotos,
    grandes: idsRetratoGrande(modelo),
    construirHtml: (opt) => {
      marcarFotos(modelo, new Set(Object.keys(opt)));
      html = construirHtmlPdf({ estilos: plantilla.estilos, script: plantilla.script, modelo, recursos: plantilla.recursos, fotos: opt });
      return html;
    },
  }));
  await renderer.onModuleDestroy();
  fs.mkdirSync(path.dirname(SALIDA), { recursive: true });
  fs.writeFileSync(SALIDA, r.pdf);
  fs.writeFileSync(SALIDA.replace(/\.pdf$/, '.html'), html);
  console.log(
    JSON.stringify(
      {
        salida: SALIDA,
        paginas: r.paginas,
        kb: Math.round(r.pdf.length / 1024),
        personas: modelo.total,
        coordinaciones: modelo.coordinaciones.map((c) => `${c.seccion.corto}:${c.personas}`),
        anexo: modelo.anexo?.personas ?? 0,
        fotosIncrustadas: r.fotosIncrustadas,
        fotosDanadas: r.fotosDanadas,
        msTotal: Date.now() - t0,
        msFotos: r.msFotos,
        msRender: r.msRender,
        kbHtml: Math.round(html.length / 1024),
      },
      null,
      1,
    ),
  );
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
