/**
 * Contratos de la búsqueda de skills dentro del árbol (fase 2 del buscador de
 * skills). Reutilizan el universo y el matching de
 * `CompetencyPeopleSearchService`; no exponen correo, teléfono, documento,
 * porcentajes, niveles ni el perfil completo.
 */

export type CompetencyTreeLabelDto = { code: string; label: string };

/**
 * Identidad exacta de una skill MC1: `(dominio, especialidad, skill)`.
 * `key` = `DOMINIO|ESPECIALIDAD|skill` y es el valor que viaja en `skills=`.
 */
export type CompetencyTreeSkillRefDto = {
  key: string;
  domain: CompetencyTreeLabelDto;
  specialty: CompetencyTreeLabelDto;
  skill: CompetencyTreeLabelDto;
};

export type CompetencyTreeWarningCode =
  | 'SKILL_KEY_INVALID'
  | 'SKILL_INVALID'
  | 'TOO_MANY_SKILLS'
  | 'DOMAIN_INVALID'
  | 'SPECIALTY_REQUIRES_DOMAIN'
  | 'SPECIALTY_INVALID'
  | 'SPECIALTY_OUTSIDE_DOMAIN';

export type CompetencyTreeWarningDto = {
  code: CompetencyTreeWarningCode;
  value: string;
};

export type CompetencyTreeQueryDto = {
  skillKeys: string[];
  domainCode: string | null;
  specialtyCode: string | null;
  /** Filtro opcional por nombre (persona Y skills). */
  q: string | null;
};

export type CompetencyTreeCoordinationRefDto = {
  kind: 'direction' | 'coordination' | 'none' | 'unlocated';
  areaName: string | null;
  headPersonId: string | null;
  /** Nombre de la cabeza: distingue coordinaciones con la misma área. */
  headName: string | null;
};

export type CompetencyTreeCoordinationCountDto =
  CompetencyTreeCoordinationRefDto & {
    /** Personas distintas con coincidencia en esa coordinación. */
    count: number;
  };

/** Lo mínimo para marcar una coincidencia en el árbol. */
export type CompetencyTreeMatchDto = {
  personId: string;
  nodeKeys: string[];
};

export type CompetencyTreePersonLocationDto = {
  nodeKey: string;
  depth: number;
  bossName: string | null;
  /** Ruta jerárquica desde la raíz (solo identidad del nodo y nombre). */
  path: Array<{ personId: string; relationId: string | null; name: string }>;
  coordination: CompetencyTreeCoordinationRefDto;
};

export type CompetencyTreePersonDto = {
  personId: string;
  displayName: string;
  jobTitle: string | null;
  /** Skills seleccionadas que explican la coincidencia (todas, por ser AND). */
  matchedSkills: Array<{ key: string; label: string }>;
  /** Grupo de la lista: coordinación de su primera posición. */
  group: CompetencyTreeCoordinationRefDto;
  locations: CompetencyTreePersonLocationDto[];
  locationsTruncated: boolean;
};

export type CompetencyTreeSearchResponseDto = {
  query: CompetencyTreeQueryDto;
  selectedCriteria: {
    domain: CompetencyTreeLabelDto | null;
    specialty: CompetencyTreeLabelDto | null;
    skills: CompetencyTreeSkillRefDto[];
  };
  warnings: CompetencyTreeWarningDto[];
  /** `false` sin criterios de competencias: no se calcula nada. */
  active: boolean;
  rootPersonId: string;
  /** Perfiles MC1 publicados evaluados (universo autorizado del viewer). */
  authorizedUniverseTotal: number;
  /** Personas distintas que cumplen todos los criterios. */
  total: number;
  locatedTotal: number;
  /** Coincidencias sin posición vigente en el árbol de la versión. */
  unlocatedTotal: number;
  /** TODAS las coincidencias ubicadas (no paginadas). */
  matches: CompetencyTreeMatchDto[];
  /**
   * nodeKey → personas distintas con coincidencia por DEBAJO del nodo
   * (incluye niveles no cargados en el cliente; el propio nodo no cuenta).
   */
  branches: Record<string, number>;
  coordinations: CompetencyTreeCoordinationCountDto[];
  /** Página de la lista, ordenada por coordinación y nombre. */
  people: CompetencyTreePersonDto[];
  pagination: { page: number; pageSize: number; totalPages: number };
};

/** Por qué una sugerencia coincidió con un término de la consulta. */
export type CompetencyTreeSkillMatchDto = {
  /** Término de la consulta, tal como se interpretó. */
  term: string;
  /** Dónde coincidió: nombre, código, especialidad o dominio de la skill. */
  field: 'skill' | 'skillCode' | 'specialty' | 'domain';
  /** Forma del léxico que coincidió; `null` si coincidió lo escrito. */
  via: string | null;
};

export type CompetencyTreeSkillOptionDto = CompetencyTreeSkillRefDto & {
  /** Personas distintas del universo autorizado con esa skill. */
  count: number;
  /** El mismo nombre existe en otra especialidad o dominio. */
  ambiguousLabel: boolean;
  /** Un elemento por término de la consulta; vacío sin consulta. */
  match: CompetencyTreeSkillMatchDto[];
};

export type CompetencyTreeSkillCatalogResponseDto = {
  query: {
    q: string | null;
    domainCode: string | null;
    specialtyCode: string | null;
    /** Cómo se interpretó `q`: términos (AND) y lo que añadió el léxico. */
    terms: Array<{ text: string; alternatives: string[] }>;
    lexiconVersion: string;
  };
  authorizedUniverseTotal: number;
  domains: Array<CompetencyTreeLabelDto & { count: number }>;
  specialties: Array<
    CompetencyTreeLabelDto & { domainCode: string; count: number }
  >;
  skills: CompetencyTreeSkillOptionDto[];
  /** Opciones de skill que cumplen `q` antes del límite. */
  totalSkills: number;
};
