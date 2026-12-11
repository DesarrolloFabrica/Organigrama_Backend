/**
 * Identidad visual de las secciones y equipos del PDF.
 *
 * Una sola fuente de verdad con el exportador HTML:
 * - ÁREA → icono: `AREA_COORDINATION_EMBLEMS` (coincidencia EXACTA por nombre
 *   de área normalizado; un área nueva sin icono sale con monograma y color
 *   neutro, nunca con un icono deducido por parecido).
 * - Color oficial: `COORDINATION_COLORS.principal` (medido en cada icono).
 *
 * Lo propio del PDF:
 * - Nombre visible y nombre corto de cada sección (portada, índice, pie).
 * - Coordinación General (no existe en el HTML): icono CoordinacionGeneral.png,
 *   color medido #ef9b00 (generar-recursos-pdf.cjs, mismo método).
 * - Equipos con icono propio (escuelas de Operación Académica, equipos FOCA de
 *   Fábrica, equipos de Homologaciones): se reconocen por PALABRAS del nombre
 *   del equipo y solo dentro de su coordinación.
 */
import {
  AREA_COORDINATION_EMBLEMS,
  COORDINATION_COLORS,
  normalizeAreaName,
  type CoordinationEmblemKey,
} from '../html-export/coordination-emblems.config';
import type { PdfSeccion } from './pdf-document.model';

/** Nombre visible y corto por clave de sección (orden alfabético = el del índice). */
const NOMBRES: Readonly<
  Record<CoordinationEmblemKey, { nombre: string; corto: string }>
> = {
  direccion: { nombre: 'Dirección General de Operaciones', corto: 'Dirección' },
  b2b: { nombre: 'B2B', corto: 'B2B' },
  especializaciones: {
    nombre: 'Especializaciones',
    corto: 'Especializaciones',
  },
  fabrica: { nombre: 'Fábrica y Desarrollo', corto: 'Fábrica' },
  homologaciones: { nombre: 'Homologaciones', corto: 'Homologaciones' },
  operacionAcademica: { nombre: 'Operación Académica', corto: 'Op. Académica' },
  practicas: { nombre: 'Prácticas', corto: 'Prácticas' },
  proyeccionSocial: { nombre: 'Proyección Social', corto: 'Proyección Social' },
  saberPro: { nombre: 'Saber Pro', corto: 'Saber Pro' },
};

export const PDF_SECCION_COORDINACION_GENERAL: PdfSeccion = {
  nombre: 'Coordinación General de Operaciones',
  corto: 'Coordinación General',
  icono: 'coordinacionGeneral',
  color: '#ef9b00',
};

/** Sección neutra para áreas sin icono y para el anexo. */
export const PDF_COLOR_NEUTRO = '#475569';

export const PDF_SECCION_ANEXO: PdfSeccion = {
  nombre: 'Otras personas del organigrama',
  corto: 'Otras personas',
  icono: '',
  color: PDF_COLOR_NEUTRO,
};

/** Igual que el área del exportador HTML: «ESCUELA DE INGENIERÍAS» → «Escuela de Ingenierías». */
const CONECTORES = new Set([
  'de',
  'del',
  'la',
  'las',
  'los',
  'y',
  'e',
  'a',
  'en',
  'para',
  'por',
  'el',
]);
/** Siglas que se conservan en mayúscula (lista explícita: no se adivinan) + tokens con dígitos. */
export const PDF_SIGLAS = new Set([
  'B2B',
  'UX',
  'UI',
  'GIF',
  'TI',
  'TIC',
  'SST',
  'CV',
  'IA',
]);
export function tipoTitulo(texto: string): string {
  return String(texto)
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((palabra, i) => {
      if (
        palabra
          .split('/')
          .every((t) => PDF_SIGLAS.has(t.toUpperCase()) || /\d/.test(t))
      ) {
        return palabra.toUpperCase();
      }
      const baja = palabra.toLocaleLowerCase('es');
      if (i > 0 && CONECTORES.has(baja)) return baja;
      // Palabras compuestas con guion: cada parte con mayúscula inicial
      // (también tras un signo de apertura: «(EDITORES» → «(Editores»).
      return baja
        .split('-')
        .map((p) =>
          p.replace(
            /^([(«"¿¡]*)(.)/u,
            (_, a: string, c: string) => a + c.toLocaleUpperCase('es'),
          ),
        )
        .join('-');
    })
    .join(' ');
}

/**
 * Tipo oración (como `P.tipoOracion` de la plantilla para los cargos): solo
 * la primera letra en mayúscula, salvo las siglas de PDF_SIGLAS.
 */
export function tipoOracion(texto: string): string {
  return String(texto)
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((palabra, i) => {
      if (
        palabra
          .split('/')
          .every((t) => PDF_SIGLAS.has(t.toUpperCase()) || /\d/.test(t))
      ) {
        return palabra.toUpperCase();
      }
      const baja = palabra.toLocaleLowerCase('es');
      return i === 0
        ? baja.charAt(0).toLocaleUpperCase('es') + baja.slice(1)
        : baja;
    })
    .join(' ');
}

/**
 * Nombre de persona para el documento: si viene TODO en mayúsculas (frecuente
 * en Core), se pasa a tipo título; si ya trae mayúsculas y minúsculas, se
 * respeta tal cual (la persona o el sistema lo escribió así).
 */
export function nombreVisible(nombre: string): string {
  const limpio = String(nombre ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!limpio) return '';
  const esMayusculas =
    limpio === limpio.toLocaleUpperCase('es') && /[A-ZÁÉÍÓÚÑ]/.test(limpio);
  return esMayusculas ? tipoTitulo(limpio) : limpio;
}

/** Clave de sección del área (o null si el área no tiene icono oficial). */
export function claveDeArea(areaName: string): CoordinationEmblemKey | null {
  const k = normalizeAreaName(areaName ?? '');
  return Object.prototype.hasOwnProperty.call(AREA_COORDINATION_EMBLEMS, k)
    ? AREA_COORDINATION_EMBLEMS[k]
    : null;
}

/** Identidad de la sección de un área. Sin icono → nombre del área en tipo título y color neutro. */
export function seccionDeArea(areaName: string): {
  clave: string;
  seccion: PdfSeccion;
} {
  const clave = claveDeArea(areaName);
  if (clave) {
    return {
      clave,
      seccion: {
        ...NOMBRES[clave],
        icono: clave,
        color: COORDINATION_COLORS[clave].principal,
      },
    };
  }
  const nombre = tipoTitulo(areaName || 'Sin área');
  const slug = normalizeAreaName(areaName || 'sin area')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  return {
    clave: `area-${slug}`,
    seccion: { nombre, corto: nombre, icono: '', color: PDF_COLOR_NEUTRO },
  };
}

/**
 * Equipos con icono propio. `coordinacion` limita la regla a esa sección;
 * `patron` se prueba sobre el nombre del equipo NORMALIZADO (sin tildes,
 * mayúsculas). Colores: escuelas = los del mapa del frontend (aprobados en el
 * prototipo); equipos FOCA y Transferencias = medidos en su icono;
 * GIF y Homologaciones Externas = los del prototipo (iconos casi sin
 * saturación, la medición no aplica).
 */
export const PDF_EQUIPOS: ReadonlyArray<{
  coordinacion: CoordinationEmblemKey;
  patron: RegExp;
  icono: string;
  color: string;
}> = [
  {
    coordinacion: 'operacionAcademica',
    patron: /INGENIER/,
    icono: 'escuelaIngenierias',
    color: '#bc4c00',
  },
  {
    coordinacion: 'operacionAcademica',
    patron: /NEGOCIO/,
    icono: 'escuelaNegocios',
    color: '#d7502c',
  },
  {
    coordinacion: 'operacionAcademica',
    patron: /BELLAS ARTES/,
    icono: 'escuelaBellasArtes',
    color: '#533583',
  },
  {
    coordinacion: 'operacionAcademica',
    patron: /TRANSFORMACION/,
    icono: 'escuelaTransformacion',
    color: '#540077',
  },
  {
    coordinacion: 'operacionAcademica',
    patron: /TRANSVERSAL/,
    icono: 'escuelaTransversales',
    color: '#c98a12',
  },
  {
    coordinacion: 'fabrica',
    patron: /DESARROLLO/,
    icono: 'fabricaDesarrollo',
    color: '#0e125b',
  },
  {
    coordinacion: 'fabrica',
    patron: /ANALISTA/,
    icono: 'fabricaAnalistas',
    color: '#b20fe8',
  },
  {
    coordinacion: 'fabrica',
    patron: /MARKETING|MERCADEO/,
    icono: 'fabricaMarketing',
    color: '#e95a0c',
  },
  {
    coordinacion: 'fabrica',
    patron: /\bGIF\b/,
    icono: 'fabricaGif',
    color: '#4f7a62',
  },
  {
    coordinacion: 'homologaciones',
    patron: /HOMOLOGACION/,
    icono: 'homologacionesExternas',
    color: '#b08a1e',
  },
  {
    coordinacion: 'homologaciones',
    patron: /TRANSFERENCIA/,
    icono: 'transferenciasInternas',
    color: '#5687bd',
  },
];

/** Icono y color de un equipo (o vacío: usa el color de su coordinación y un monograma). */
export function identidadDeEquipo(
  claveCoordinacion: string,
  nombreEquipo: string,
): { icono: string; color: string } {
  const n = normalizeAreaName(nombreEquipo);
  const regla = PDF_EQUIPOS.find(
    (r) => r.coordinacion === claveCoordinacion && r.patron.test(n),
  );
  return regla
    ? { icono: regla.icono, color: regla.color }
    : { icono: '', color: '' };
}

/**
 * Identidad de LÍDERES de equipo: las MISMAS reglas que el frontend vigente
 * (Organigrama_Frontend `src/features/org-chart/config/coordinationEmblems.ts`,
 * `resolveCoordinationEmblem`, desplegado en 3e17843):
 *  - escuelas de Operación Académica: id de la persona + cargo, aceptando la
 *    redacción anterior y la actual del catálogo (corrección CP-004);
 *  - equipos de Fábrica: por persona (así los identifica el frontend).
 * El nombre visible es la etiqueta del frontend («Fábrica · GIF» → «GIF»
 * dentro de la página de Fábrica). Los colores son los del diseño aprobado
 * (PDF_EQUIPOS, medidos en cada icono para impresión).
 * Si cambian las reglas del frontend, hay que cambiarlas aquí (pruebas en
 * pdf-structure.builder.spec.ts, casos «identidad del aplicativo»).
 * No incluye la regla por `assignment_label` («Fábrica · Analistas»): el PDF
 * no recibe etiquetas de posición y hoy no hay ninguna activa en la versión
 * vigente (ver docs/EXPORTADOR-PDF.md §12).
 */
type ReglaLider = {
  icono: string;
  nombre: string;
  coincide: (p: { id: string; nombre: string; cargo: string }) => boolean;
};
const PDF_LIDERES: readonly ReglaLider[] = [
  {
    icono: 'escuelaIngenierias',
    nombre: 'Escuela de Ingenierías',
    coincide: (p) =>
      p.id === '601' && /COORDINADOR ESCUELA (DE )?INGENIERIA/.test(p.cargo),
  },
  {
    icono: 'escuelaTransversales',
    nombre: 'Escuela de Transversales',
    coincide: (p) =>
      p.id === '1078' &&
      /COORDINADOR ESCUELA (DE )?TRANSVERSALES/.test(p.cargo),
  },
  {
    icono: 'escuelaNegocios',
    nombre: 'Escuela de Negocios',
    coincide: (p) =>
      p.id === '1079' &&
      /COORDINADOR ESCUELA (DE |TRANSFORMACION )NEGOCIOS/.test(p.cargo),
  },
  {
    icono: 'escuelaBellasArtes',
    nombre: 'Escuela de Bellas Artes',
    coincide: (p) =>
      p.id === '1080' && /COORDINADOR ESCUELA (DE )?BELLAS ARTES/.test(p.cargo),
  },
  {
    icono: 'escuelaTransformacion',
    nombre: 'Escuela de Transformación Empresarial',
    coincide: (p) =>
      p.id === '1297' &&
      /COORDINADOR ESCUELA (DE )?TRANSFORMACION EMPRESARIAL/.test(p.cargo),
  },
  {
    icono: 'fabricaGif',
    nombre: 'GIF',
    coincide: (p) => p.nombre === 'SARA JULIANA MARTINEZ LOPEZ',
  },
  {
    icono: 'fabricaDesarrollo',
    nombre: 'Desarrollo',
    coincide: (p) => p.nombre === 'JOHAN SEBASTIAN DAZA SARMIENTO',
  },
  {
    icono: 'fabricaMarketing',
    nombre: 'Marketing',
    coincide: (p) => p.nombre === 'FELIPE GUERRERO BUENAVENTURA',
  },
];

/** Igual que normalizePersonName del frontend: mayúsculas, sin tildes, espacios colapsados. */
function normalizarIdentidad(texto: string): string {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Identidad (icono, color y nombre) del equipo que encabeza una persona, si el aplicativo la define. */
export function identidadDeLider(persona: {
  id: string;
  fullName: string;
  roleName: string;
}): { icono: string; color: string; nombre: string } | null {
  const p = {
    id: String(persona.id),
    nombre: normalizarIdentidad(persona.fullName),
    cargo: normalizarIdentidad(persona.roleName),
  };
  const regla = PDF_LIDERES.find((r) => r.coincide(p));
  if (!regla) return null;
  const color = PDF_EQUIPOS.find((e) => e.icono === regla.icono)?.color ?? '';
  return { icono: regla.icono, color, nombre: regla.nombre };
}

/**
 * Subcoordinación (equipo con identidad propia dentro de una coordinación,
 * p. ej. las escuelas de Operación Académica) a la que pertenece una persona.
 *  1. Estructural, como el PDF del organigrama: la persona o el superior más
 *     cercano (`cadena`, del más cercano al más lejano) que el aplicativo
 *     identifica como líder de un equipo de ESA coordinación (identidadDeLider).
 *  2. Si no hay, su agrupador de core.school con las reglas de PDF_EQUIPOS.
 * El nombre es el del aplicativo («Escuela de Ingenierías»). null = sin
 * subcoordinación (p. ej. Especializaciones, que no tiene equipos con icono).
 */
export function identidadDeSubcoordinacion(
  claveCoordinacion: string,
  cadena: ReadonlyArray<{ id: string; fullName: string; roleName: string }>,
  schoolName: string,
): { icono: string; color: string; nombre: string } | null {
  if (!claveCoordinacion) return null;
  const deLaCoordinacion = (icono: string) =>
    PDF_EQUIPOS.some(
      (e) => e.coordinacion === claveCoordinacion && e.icono === icono,
    );
  for (const persona of cadena) {
    const identidad = identidadDeLider(persona);
    if (identidad && deLaCoordinacion(identidad.icono)) return identidad;
  }
  const escuela = schoolName.trim();
  if (!escuela) return null;
  const { icono, color } = identidadDeEquipo(claveCoordinacion, escuela);
  if (!icono) return null;
  const nombre =
    PDF_LIDERES.find((r) => r.icono === icono)?.nombre ?? tipoTitulo(escuela);
  return { icono, color, nombre };
}

/** Sección de la Dirección (la raíz) según su área. */
export function seccionDireccion(areaName: string): PdfSeccion {
  const { seccion } = seccionDeArea(areaName);
  // La raíz siempre se llama «Dirección General de Operaciones» si su área es la oficial.
  return claveDeArea(areaName) === 'direccion'
    ? seccion
    : { ...seccion, nombre: seccion.nombre, corto: 'Dirección' };
}
