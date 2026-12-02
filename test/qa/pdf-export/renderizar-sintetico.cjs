/**
 * QA del exportador PDF · Genera el PDF SIN backend HTTP ni base de datos.
 *
 * Usa los módulos COMPILADOS del backend (dist/): misma estructura
 * (pdf-structure.builder) y el MISMO cliente (pdf-render.client) contra el
 * RENDERIZADOR QA independiente (127.0.0.1:3040, ver renderizador-qa.cjs).
 * El HTML para capturas (capturar-paginas.cjs) sale del motor del
 * renderizador en proceso, con la misma plantilla. Los datos son el
 * organigrama sintético de organigrama-sintetico.cjs y las fotos, los
 * retratos sintéticos de generar-fotos-qa.cjs.
 *
 * Requiere `npm run build` (backend y servicios/renderizador-pdf) y el renderizador QA en marcha.
 * Uso: node test/qa/pdf-export/renderizar-sintetico.cjs [salida.pdf] [carpetaFotos]
 */
'use strict';
const path = require('node:path');
const fs = require('node:fs');

const RAIZ = path.resolve(__dirname, '..', '..', '..');
const dist = (m) => require(path.join(RAIZ, 'dist', 'org-chart', 'pdf-export', m));
const { construirEstructuraPdf, idsRetratoGrande, personasDelDocumento } = dist('pdf-structure.builder.js');
const qa = require('./renderizador-qa.cjs');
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
  const grandes = idsRetratoGrande(modelo);
  qa.usarRenderizadorQa();
  const { cliente, config } = qa.clienteRender();
  const r = await cliente.generar(config, { modelo, fotos, grandes });
  const motor = qa.motorLocal();
  const html = await motor.documentoHtml(modelo, qa.fotosParaMotor(fotos, grandes));
  await motor.cerrarNavegador('fin');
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
        avisosMaquetacion: r.avisosMaquetacion,
        solicitudesBloqueadas: r.solicitudesBloqueadas,
        kbEnviados: Math.round(r.bytesEnviados / 1024),
        msTotal: Date.now() - t0,
        msFotos: r.msFotos,
        msRender: r.msRender,
        msLlamada: r.msLlamada,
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
