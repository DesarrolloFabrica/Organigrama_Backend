/**
 * QA del exportador PDF · Textos extremos (datos SINTÉTICOS, sin servidor ni BD).
 *
 * Comprueba la regla general de legibilidad sin recortes:
 *  1. Con nombres, cargos y nombres de equipo muy largos, y con muchos cargos
 *     distintos en una página Foco, el documento se maqueta SIN avisos de
 *     desborde (todo completo; tarjetas, filas o rejillas crecen y la
 *     paginación lo absorbe).
 *  2. Control negativo: si se reintroduce un recorte por CSS, el detector
 *     de desbordes lo reporta (el 0 del punto 1 es significativo).
 *
 * Requiere `npm run build`. Uso: node test/qa/pdf-export/probar-textos-extremos.cjs [carpetaCapturas]
 */
'use strict';
const path = require('node:path');
const fs = require('node:fs');

const RAIZ = path.resolve(__dirname, '..', '..', '..');
const dist = (m) => require(path.join(RAIZ, 'dist', 'org-chart', 'pdf-export', m));
const { construirEstructuraPdf } = dist('pdf-structure.builder.js');
const { PdfAssetsService } = dist('pdf-assets.service.js');
const { construirHtmlPdf } = dist('pdf-html.builder.js');
const { PdfRendererService } = dist('pdf-renderer.service.js');
const { organigramaSintetico } = require('./organigrama-sintetico.cjs');
const CAPTURAS = process.argv[2] ? path.resolve(process.argv[2]) : null;

const CARGO_LARGO =
  'COORDINADOR DE PROYECTOS ESPECIALES DE ARTICULACIÓN INSTITUCIONAL CON EMPRESAS Y ORGANIZACIONES DEL SECTOR PRODUCTIVO, SOCIAL Y CULTURAL';
const NOMBRE_LARGO = 'MARÍA DE LOS ÁNGELES DEL PILAR GUADALUPE FERNÁNDEZ DE LA TORRE VILLALOBOS';
const ESCUELA_LARGA = 'ESCUELA DE INGENIERÍAS, CIENCIAS BÁSICAS Y TECNOLOGÍAS DE LA INFORMACIÓN Y LA COMUNICACIÓN';

function modeloExtremo() {
  const { personas: base, areas, escuelas, raizId } = organigramaSintetico();
  escuelas.ingenierias.nombre = ESCUELA_LARGA;
  const activos = base.filter((p) => p.activo);
  let k = 0;
  for (const p of activos) {
    if (p.area === 'saberPro' && !/COORDINADOR/.test(p.cargo)) p.cargo = `PROFESIONAL ESPECIALIZADO EN COMPETENCIAS GENÉRICAS Y ESPECÍFICAS NÚMERO ${++k} DEL PROGRAMA`;
    if (p.area === 'b2b' && !/SUPERVISOR|COORDINADOR/.test(p.cargo)) p.cargo = CARGO_LARGO;
    if (p.area === 'practicas' && p.id % 3 === 0) p.cargo = `${CARGO_LARGO} Y DE PRÁCTICAS PROFESIONALES`;
    if (p.area === 'oa' && p.id % 7 === 0) p.nombre = NOMBRE_LARGO;
  }
  const elegibles = activos.filter((p) => !/DOCENTE/.test(p.cargo) || /LIDER|LÍDER/.test(p.cargo));
  return construirEstructuraPdf({
    personas: elegibles.map((p) => ({
      personId: String(p.id),
      fullName: p.nombre,
      roleName: p.cargo,
      areaName: areas[p.area].nombre,
      schoolName: p.escuela ? escuelas[p.escuela].nombre : '',
    })),
    placements: activos.flatMap((p) =>
      (p.jefes.length ? p.jefes : [null]).map((j) => ({
        personId: String(p.id),
        bossId: j == null ? null : String(j),
        areaName: areas[p.area].nombre,
        fullName: p.nombre,
      })),
    ),
    rootPersonId: String(raizId),
    versionLabel: 'Versión QA Sintética · textos extremos',
    generadoEn: new Date(),
  });
}

async function generar(estilosExtra) {
  const modelo = modeloExtremo();
  const plantilla = new PdfAssetsService().plantilla();
  const motor = new PdfRendererService();
  let html = '';
  try {
    const r = await motor.conTurno(() =>
      motor.generar({
        fotos: new Map(),
        grandes: new Set(),
        construirHtml: (f) =>
          (html = construirHtmlPdf({ estilos: plantilla.estilos + (estilosExtra || ''), script: plantilla.script, modelo, recursos: plantilla.recursos, fotos: f })),
      }),
    );
    return { paginas: r.paginas, avisos: r.avisosMaquetacion, html };
  } finally {
    await motor.onModuleDestroy();
  }
}

(async () => {
  let fallas = 0;
  const ok = (n, c, d = '') => {
    if (!c) fallas += 1;
    console.log(`${c ? 'OK ' : 'FALLA'} ${n}${d ? ` — ${d}` : ''}`);
  };
  const extremo = await generar();
  ok('textos extremos: sin avisos de desborde', extremo.avisos.length === 0, `${extremo.paginas} páginas, ${extremo.avisos.length} avisos ${JSON.stringify(extremo.avisos.slice(0, 3))}`);
  ok('textos completos en el HTML (sin «…» añadidos)', !/…<\/(span|b)>/.test(extremo.html));
  const control = await generar('.t-cargo{max-height:2.5mm;overflow:hidden}.equipos-leyenda span{white-space:nowrap}');
  ok('control negativo: un recorte reintroducido se detecta', control.avisos.length > 0, `${control.avisos.length} avisos`);
  if (CAPTURAS) {
    fs.mkdirSync(CAPTURAS, { recursive: true });
    const archivo = path.join(CAPTURAS, 'textos-extremos.html');
    fs.writeFileSync(archivo, extremo.html);
    console.log(`HTML para capturas: ${archivo}`);
  }
  console.log(fallas ? `${fallas} FALLAS` : 'todas las comprobaciones OK');
  process.exitCode = fallas ? 1 : 0;
})().catch((e) => {
  console.error(e);
  process.exitCode = 2;
});
