/**
 * PDF «Docentes por líder» (contrato `organigrama-pdf-docentes/1`, 11-dic-2026).
 *
 * Decisiones aprobadas por el responsable del proyecto:
 * - Un solo documento: cada líder es una sección con sus docentes.
 * - Solo docentes DIRECTOS: los que tienen a ese líder como jefe inmediato en
 *   la versión vigente del organigrama (un docente con dos jefes aparece bajo
 *   ambos y cuenta una vez en el total).
 * - Docentes activos sin jefe en la versión vigente (p. ej. los de «Programa
 *   Investigativo», que no están en el mapa) → sección «Sin líder asignado».
 * - Sin fotografía: solo nombre y cargo. El cargo es el del contrato, el mismo
 *   que calcula el buscador de skills (`teacherJobTitle`):
 *   «Docente · Tiempo completo · Presencial»; sin contrato → «Docente».
 *
 * Función pura: la lectura (misma instantánea que Excel/HTML/PDF) vive en
 * OrgChartDirectoryExportService; autorización y auditoría, en runAuditedExport.
 * Sin datos personales innecesarios: id interno, nombre y cargo.
 */
import { conTildes } from './pdf-functional-groups.config';
import type { PdfSeccion } from './pdf-document.model';
import {
  identidadDeEquipo,
  identidadDeSubcoordinacion,
  nombreVisible,
  seccionDeArea,
  tipoOracion,
  tipoTitulo,
} from './pdf-sections.config';
import { fechasDocumento } from './pdf-structure.builder';
import { PDF_TEXTOS_DOCENTES } from './pdf-texts.config';

/** Copia de los tipos del contrato del renderizador (servicios/renderizador-pdf/src/contrato.ts). */
export type PdfDocente = { id: string; nombre: string; cargo: string };
export type PdfLiderDocentes = {
  id: string;
  nombre: string;
  /** Cargo vigente del líder en el texto de la BD (la plantilla lo pasa a tipo oración). */
  cargo: string;
  /** Escuela (o área) del líder: agrupa el índice. '' si no se conoce. */
  grupo: string;
  /** Clave de su coordinación en `coordinaciones` ('' = fuera de las coordinaciones). */
  coordinacion: string;
  /**
   * Clave de su subcoordinación en `subcoordinaciones` ('' = ninguna): equipo
   * con identidad propia dentro de la coordinación (escuelas de Operación
   * Académica), con su icono y su color.
   */
  subcoordinacion: string;
  inactivo: boolean;
  docentes: PdfDocente[];
};

/** Identidad visual de una coordinación (la misma del PDF del organigrama). */
export type PdfCoordinacionDocentes = { clave: string; seccion: PdfSeccion };
/** Identidad visual de una subcoordinación (la del equipo en el PDF del organigrama). */
export type PdfSubcoordinacionDocentes = {
  clave: string;
  /** Clave de la coordinación a la que pertenece (en `coordinaciones`). */
  coordinacion: string;
  seccion: PdfSeccion;
};
export type PdfDocentesModel = {
  tipo: 'docentes';
  version: string;
  fecha: string;
  fechaCorta: string;
  totalDocentes: number;
  /** Coordinaciones de los líderes, en el orden del documento. */
  coordinaciones: PdfCoordinacionDocentes[];
  /** Subcoordinaciones de los líderes, en el orden del documento. */
  subcoordinaciones: PdfSubcoordinacionDocentes[];
  lideres: PdfLiderDocentes[];
  sinLider: PdfDocente[];
  textos: Record<string, { texto: string; aprobado: boolean }>;
};

/** Docente activo (en el mapa o fuera de él). */
export type FuenteDocente = {
  personId: string;
  fullName: string;
  /** Cargo efectivo (overrides incluidos). */
  roleName: string;
  /** core.contract_type.work_schedule («DOCENTES TIEMPO COMPLETO»…). */
  workSchedule: string | null;
  /** core.contract_type.modality («PRESENCIAL», «VIRTUAL»…). */
  modality: string | null;
  /** core.program.name: se muestra solo si no hay tipo de contrato. */
  programName: string | null;
  /** Jefes efectivos en la versión vigente (vacío = sin líder). */
  bossIds: string[];
};

/** Jefe de al menos un docente. */
export type FuenteLider = {
  personId: string;
  fullName: string;
  /** Cargo efectivo; '' si el líder no está en la versión (p. ej. inactivo). */
  roleName: string;
  schoolName: string;
  areaName: string;
  activo: boolean;
  /**
   * Área de la coordinación de cuyo árbol cuelga el líder en la versión
   * vigente (regla de groupDirectoryByCoordination, la de las pestañas del
   * Excel y el PDF). null = Dirección o fuera de las coordinaciones.
   */
  coordinacionArea: string | null;
  /**
   * Superiores del líder en la versión vigente, del más cercano al más lejano
   * (todos los jefes de cada nivel). Sirven para hallar su subcoordinación
   * igual que el PDF del organigrama (identidadDeSubcoordinacion).
   */
  superiores: ReadonlyArray<{ personId: string; fullName: string; roleName: string }>;
};

export type FuenteDocentes = {
  docentes: FuenteDocente[];
  lideres: ReadonlyMap<string, FuenteLider>;
  versionLabel: string;
  generadoEn: Date;
};

const CARGO_DOCENTE = 'Docente';

/**
 * «Docente · Tiempo completo · Presencial»: los segmentos de `teacherJobTitle`
 * en tipo oración. Un cargo efectivo distinto de «DOCENTE» (p. ej. «DOCENTE
 * MEDIOS AUDIOVISUALES») se conserva como primer segmento.
 * Sin tipo de contrato en Core (ni jornada ni modalidad), se muestra su
 * programa: «Docente · Programa Investigativo» (decisión del 11-dic-2026).
 */
export function cargoDocente(
  roleName: string | null | undefined,
  workSchedule: string | null | undefined,
  modality: string | null | undefined,
  programName?: string | null,
): string {
  const base = String(roleName ?? '').trim();
  const jornada = String(workSchedule ?? '')
    .trim()
    .replace(/^DOCENTES?\s+/i, '');
  const modalidad = String(modality ?? '').trim();
  const programa = String(programName ?? '').trim();
  return [
    base ? tipoOracion(base) : CARGO_DOCENTE,
    jornada ? tipoOracion(jornada) : '',
    modalidad ? tipoOracion(modalidad) : '',
    !jornada && !modalidad && programa ? tipoTitulo(acentuar(programa)) : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * Acentuación de los nombres de escuela de este documento (la base los
 * guarda sin tildes). Solo acentúa; no cambia la denominación. Se aplica
 * además de PDF_ORTOGRAFIA_AGRUPADORES, sin modificar el PDF del organigrama.
 */
const ORTOGRAFIA_ESCUELAS: Readonly<Record<string, string>> = {
  INGENIERIA: 'INGENIERÍA',
  INGENIERIAS: 'INGENIERÍAS',
  ACADEMICA: 'ACADÉMICA',
  OPERACION: 'OPERACIÓN',
  TRANSFORMACION: 'TRANSFORMACIÓN',
  // Nombres de programa (cargo de los docentes sin tipo de contrato).
  BASICA: 'BÁSICA',
  BASICAS: 'BÁSICAS',
  PUBLICA: 'PÚBLICA',
  PUBLICO: 'PÚBLICO',
};

function acentuar(nombre: string): string {
  return conTildes(nombre)
    .split(/(\s+|[()])/)
    .map((t) => {
      const T = t.toUpperCase();
      if (ORTOGRAFIA_ESCUELAS[T]) return ORTOGRAFIA_ESCUELAS[T];
      // «…CION» en mayúsculas siempre lleva tilde en singular (ADMINISTRACIÓN).
      return t === T && /^[A-ZÑ]{2,}CION$/.test(T) ? `${T.slice(0, -4)}CIÓN` : t;
    })
    .join('');
}

/** Grupo del índice: escuela del líder; si no tiene, su área. */
export function grupoDelLider(lider: Pick<FuenteLider, 'schoolName' | 'areaName'>): string {
  const escuela = lider.schoolName.trim();
  if (escuela) return tipoTitulo(acentuar(escuela));
  const area = lider.areaName.trim();
  return area ? tipoTitulo(acentuar(area)) : '';
}

const porNombre = (a: { nombre: string; id: string }, b: { nombre: string; id: string }) =>
  a.nombre.localeCompare(b.nombre, 'es') || a.id.localeCompare(b.id);

export function construirModeloDocentes(f: FuenteDocentes): PdfDocentesModel {
  const docentePorId = new Map<string, PdfDocente>();
  const idsPorLider = new Map<string, Set<string>>();
  const sinLider = new Set<string>();

  for (const d of f.docentes) {
    const id = d.personId.trim();
    if (!id || docentePorId.has(id)) continue;
    docentePorId.set(id, {
      id,
      nombre: nombreVisible(d.fullName),
      cargo: cargoDocente(d.roleName, d.workSchedule, d.modality, d.programName),
    });
    const jefes = [...new Set(d.bossIds.map((b) => b.trim()))].filter(
      (b) => b && b !== id,
    );
    if (!jefes.length) {
      sinLider.add(id);
      continue;
    }
    for (const jefe of jefes) {
      const ids = idsPorLider.get(jefe) ?? new Set<string>();
      ids.add(id);
      idsPorLider.set(jefe, ids);
    }
  }

  // Identidad de cada coordinación: la oficial del PDF del organigrama.
  const coordinacionPorClave = new Map<string, PdfCoordinacionDocentes>();
  const claveDeCoordinacion = (area: string | null | undefined): string => {
    if (!area || !area.trim()) return '';
    const { clave, seccion } = seccionDeArea(area);
    if (!coordinacionPorClave.has(clave)) {
      coordinacionPorClave.set(clave, { clave, seccion });
    }
    return clave;
  };

  // Subcoordinación: la del equipo en el PDF del organigrama (estructural y,
  // si no, por escuela). Clave única: «coordinación-icono».
  const subcoordinacionPorClave = new Map<string, PdfSubcoordinacionDocentes>();
  const subcoordinacionDe = (
    coordinacion: string,
    fuente: FuenteLider | undefined,
  ): { clave: string; mismaEscuela: boolean } => {
    if (!coordinacion || !fuente) return { clave: '', mismaEscuela: false };
    const identidad = identidadDeSubcoordinacion(
      coordinacion,
      [fuente, ...fuente.superiores].map((p) => ({
        id: p.personId,
        fullName: p.fullName,
        roleName: p.roleName,
      })),
      fuente.schoolName,
    );
    if (!identidad) return { clave: '', mismaEscuela: false };
    const clave = `${coordinacion}-${identidad.icono}`;
    if (!subcoordinacionPorClave.has(clave)) {
      subcoordinacionPorClave.set(clave, {
        clave,
        coordinacion,
        seccion: {
          nombre: identidad.nombre,
          corto: identidad.nombre.replace(/^Escuela de /, ''),
          icono: identidad.icono,
          color: identidad.color,
        },
      });
    }
    // ¿Su escuela registrada es esa misma subcoordinación? Entonces el grupo se
    // nombra como ella (no se repite «Ingeniería» bajo «Escuela de Ingenierías»).
    const mismaEscuela =
      !!fuente.schoolName.trim() &&
      identidadDeEquipo(coordinacion, fuente.schoolName).icono === identidad.icono;
    return { clave, mismaEscuela };
  };

  const lideres: PdfLiderDocentes[] = [...idsPorLider].map(([id, ids]) => {
    const fuente = f.lideres.get(id);
    const coordinacion = claveDeCoordinacion(fuente?.coordinacionArea);
    const sub = subcoordinacionDe(coordinacion, fuente);
    const grupo = sub.mismaEscuela
      ? subcoordinacionPorClave.get(sub.clave)!.seccion.nombre
      : fuente
        ? grupoDelLider(fuente)
        : '';
    return {
      id,
      nombre: nombreVisible(fuente?.fullName ?? '') || 'Líder sin nombre registrado',
      cargo: (fuente?.roleName ?? '').trim(),
      grupo,
      coordinacion,
      subcoordinacion: sub.clave,
      inactivo: fuente ? !fuente.activo : false,
      docentes: [...ids].map((d) => docentePorId.get(d)!).sort(porNombre),
    };
  });
  // Coordinaciones por nombre; los líderes fuera de ellas, al final.
  const coordinaciones = [...coordinacionPorClave.values()].sort((a, b) =>
    a.seccion.nombre.localeCompare(b.seccion.nombre, 'es'),
  );
  const ordenCoordinacion = new Map(
    coordinaciones.map((c, i) => [c.clave, i] as const),
  );
  const posicion = (l: PdfLiderDocentes) =>
    l.coordinacion ? ordenCoordinacion.get(l.coordinacion)! : coordinaciones.length;
  // Subcoordinaciones por coordinación y nombre.
  const subcoordinaciones = [...subcoordinacionPorClave.values()].sort(
    (a, b) =>
      ordenCoordinacion.get(a.coordinacion)! -
        ordenCoordinacion.get(b.coordinacion)! ||
      a.seccion.nombre.localeCompare(b.seccion.nombre, 'es'),
  );
  const ordenSub = new Map(
    subcoordinaciones.map((s, i) => [s.clave, i] as const),
  );
  const posicionSub = (l: PdfLiderDocentes) =>
    l.subcoordinacion
      ? ordenSub.get(l.subcoordinacion)!
      : subcoordinaciones.length;
  // Orden del documento: coordinación → subcoordinación (sin ella al final) →
  // escuela/área (sin grupo al final) → nombre.
  lideres.sort(
    (a, b) =>
      posicion(a) - posicion(b) ||
      posicionSub(a) - posicionSub(b) ||
      Number(!a.grupo) - Number(!b.grupo) ||
      a.grupo.localeCompare(b.grupo, 'es') ||
      porNombre(a, b),
  );

  const textos: PdfDocentesModel['textos'] = {};
  for (const [clave, t] of Object.entries(PDF_TEXTOS_DOCENTES)) {
    textos[clave] = { texto: t.texto, aprobado: t.aprobado };
  }

  return {
    tipo: 'docentes',
    version: f.versionLabel,
    ...fechasDocumento(f.generadoEn),
    totalDocentes: docentePorId.size,
    coordinaciones,
    subcoordinaciones,
    lideres,
    sinLider: [...sinLider].map((id) => docentePorId.get(id)!).sort(porNombre),
    textos,
  };
}
