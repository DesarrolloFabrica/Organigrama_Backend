/**
 * Agrupación FUNCIONAL dentro de los equipos del PDF (fase 7.1).
 *
 * Distingue dos conceptos:
 *  - JERARQUÍA: quién es el jefe directo de cada persona. No cambia nunca:
 *    el líder sigue siendo el responsable de todas las personas de su equipo.
 *  - AGRUPACIÓN FUNCIONAL: qué actividad desempeña cada persona. Es solo un
 *    recurso de clasificación y presentación DENTRO del equipo de su líder:
 *    no crea líderes, sub-equipos, coordinaciones ni relaciones nuevas.
 *
 * Fuentes, en orden de prioridad (no se usan nombres ni ids de personas):
 *  1. `core.school` de la persona: el catálogo de agrupadores de la base de
 *     datos, que en «FABRICA Y DESARROLLO» define agrupaciones funcionales
 *     (DESARROLLO, PRODUCCION AUDIOVISUAL DE CONTENIDO…, DISEÑADORES DE
 *     CONTENIDO…, CREACION DE CONTENIDOS ACADEMICOS, DATOS, MARKETING). Se
 *     identifica por su id de catálogo; el nombre visible es el oficial.
 *  2. El id de cargo (`core.role.id`) de la persona, SOLO si la versión
 *     vigente no le cambió el cargo (los overrides solo exponen el nombre).
 *     Sirve para clasificar a quien no tiene agrupador y para detectar
 *     contradicciones entre ambas fuentes.
 *  3. Sin fuente fiable → grupo «Por clasificar» (un cargo nuevo todavía sin
 *     clasificación). Si las fuentes se contradicen → «Clasificación por
 *     confirmar». Nunca se asigna a nadie de forma arbitraria.
 *
 * Mantenimiento: una persona nueva en un cargo o agrupador ya conocido se
 * clasifica sola. Solo hay que tocar este archivo si aparece un agrupador o
 * un cargo NUEVO en la coordinación (hasta entonces sale «Por clasificar» y
 * la prueba de la estructura lo hace visible).
 *
 * Alcance: solo las coordinaciones listadas aquí (hoy, Fábrica). El resto
 * del documento no cambia. Ver docs/EXPORTADOR-PDF.md §17.
 */

export type PdfAgrupadorFuncional = {
  /** `core.school.id` del agrupador (catálogo de la base, no una persona). */
  agrupadorId: string;
  /**
   * Ids de cargo (`core.role.id`) propios de esta función. Se usan para
   * clasificar a quien no tiene agrupador y para detectar contradicciones.
   */
  cargos: readonly string[];
  /**
   * Nombre visible opcional. Vacío = el nombre oficial del agrupador en la
   * base (en tipo título). Solo debe llenarse con una denominación aprobada.
   */
  nombreAprobado?: string;
};

export type PdfConfiguracionFuncional = {
  /** Agrupadores en el orden en que se presentan dentro de cada equipo. */
  agrupadores: readonly PdfAgrupadorFuncional[];
};

/**
 * Configuración por clave de coordinación (`seccionDeArea`). Medido el
 * 2-dic-2026 sobre la copia local de datos reales (auditoría fase 7.1):
 * los 6 agrupadores de «FABRICA Y DESARROLLO» y los cargos que contienen.
 */
export const PDF_AGRUPACION_FUNCIONAL: Readonly<
  Record<string, PdfConfiguracionFuncional>
> = {
  fabrica: {
    agrupadores: [
      // DESARROLLO: desarrolladores fullstack (1), IA (46), QA y automatización (214, 45).
      { agrupadorId: '1', cargos: ['1', '46', '214', '45'] },
      // PRODUCCION AUDIOVISUAL DE CONTENIDO (EDITORES Y PRESENTADORAS):
      // realizadores (76), editores de video (217), presentadores (27, 73).
      { agrupadorId: '4', cargos: ['76', '217', '27', '73'] },
      // DISEÑADORES DE CONTENIDO (ANALISTAS): analistas de diseño (17), UX/UI (44).
      { agrupadorId: '3', cargos: ['17', '44'] },
      // CREACION DE CONTENIDOS ACADEMICOS: cargos GIF (69, 71, 72, 74, 215).
      { agrupadorId: '2', cargos: ['69', '71', '72', '74', '215'] },
      // DATOS (82) y MARKETING (83): hoy sin colaboradores bajo un líder de Fábrica.
      { agrupadorId: '82', cargos: [] },
      { agrupadorId: '83', cargos: [] },
    ],
  },
};

export type PdfClasificacion =
  | { tipo: 'funcional'; agrupadorId: string; fuente: 'agrupador' | 'cargo' }
  | { tipo: 'por-confirmar'; agrupadorId: string; cargoSugiere: string }
  | { tipo: 'por-clasificar' };

/**
 * Clasifica a una persona dentro de la configuración de su coordinación.
 * Función pura: depende solo de ids de catálogo (agrupador y cargo).
 */
export function clasificarFuncional(
  config: PdfConfiguracionFuncional,
  persona: { agrupadorId: string | null; cargoId: string | null },
): PdfClasificacion {
  const porAgrupador = persona.agrupadorId
    ? config.agrupadores.find((a) => a.agrupadorId === persona.agrupadorId)
    : undefined;
  const porCargo = persona.cargoId
    ? config.agrupadores.find((a) => a.cargos.includes(persona.cargoId!))
    : undefined;
  if (porAgrupador) {
    // Contradicción: el cargo pertenece a OTRA función conocida.
    if (porCargo && porCargo.agrupadorId !== porAgrupador.agrupadorId) {
      return {
        tipo: 'por-confirmar',
        agrupadorId: porAgrupador.agrupadorId,
        cargoSugiere: porCargo.agrupadorId,
      };
    }
    return {
      tipo: 'funcional',
      agrupadorId: porAgrupador.agrupadorId,
      fuente: 'agrupador',
    };
  }
  if (porCargo) {
    return {
      tipo: 'funcional',
      agrupadorId: porCargo.agrupadorId,
      fuente: 'cargo',
    };
  }
  return { tipo: 'por-clasificar' };
}

/**
 * Ortografía de los nombres oficiales de agrupadores: la base los guarda en
 * mayúsculas SIN tildes. Lista explícita palabra → palabra con tilde (no
 * cambia ninguna denominación, solo la acentuación). Una palabra que no esté
 * aquí se muestra tal como viene de la base.
 */
export const PDF_ORTOGRAFIA_AGRUPADORES: Readonly<Record<string, string>> = {
  PRODUCCION: 'PRODUCCIÓN',
  CREACION: 'CREACIÓN',
  ACADEMICOS: 'ACADÉMICOS',
  ACADEMICAS: 'ACADÉMICAS',
  DISENO: 'DISEÑO',
  DISENADORES: 'DISEÑADORES',
};

/** Aplica PDF_ORTOGRAFIA_AGRUPADORES a un nombre oficial (antes del tipo título). */
export function conTildes(nombreOficial: string): string {
  return nombreOficial
    .split(/(\s+|[()])/)
    .map((t) => PDF_ORTOGRAFIA_AGRUPADORES[t.toUpperCase()] ?? t)
    .join('');
}

/** Nombres visibles de los grupos que no son agrupadores oficiales. */
export const PDF_GRUPO_POR_CONFIRMAR = 'Clasificación por confirmar';
export const PDF_GRUPO_POR_CLASIFICAR = 'Por clasificar';
