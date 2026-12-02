/** Vacante lista para el frontend (camelCase, IDs numéricos). */
export interface VacancyResponseDto {
  id: number;
  areaId: number | null;
  schoolId: number | null;
  programId: number | null;
  positionName: string | null;
  curricularLine: string | null;
  quantity: number | null;
  operationStatus: string | null;
  createdAt: string | null;
  updatedAt: string | null;

  /** Enriquecidos desde core cuando existe la referencia por ID. */
  areaName: string | null;
  schoolName: string | null;
  programName: string | null;
}

/**
 * Grupo (coordinación o Dirección) al que pertenece el área de la
 * requisición; solo en la respuesta con alcance (`?personId=`).
 */
export interface VacancyCoordinationDto {
  kind: 'coordination' | 'direction';
  /** Área oficial del grupo. */
  areaName: string;
  /** Cabezas de la coordinación, o raíz de la Dirección. */
  headPersonIds: string[];
}

/**
 * Nodo de Organigrama al que pertenece la requisición (ver
 * org-chart-vacancy-placement): el área delimita la rama y la escuela (o la
 * escuela del programa) ubica el nodo.
 */
export interface VacancyPlacementDto {
  /**
   * `placed`: nodo confirmado; `unresolved`: tiene coordinación pero no un
   * nodo inequívoco (cuenta en el total de la rama, nunca como directa);
   * `unassigned`: área sin coordinación (solo la raíz la cuenta).
   */
  status: 'placed' | 'unresolved' | 'unassigned';
  /** Nodo dueño; null si no está ubicada. */
  personId: string | null;
  /** Camino desde la cabeza (o la raíz) hasta el nodo; cabezas si no se ubicó. */
  path: string[];
  /**
   * `school-majority`: escuela repartida en varios equipos; nodo que reúne a
   * la mayoría de sus personas.
   */
  via:
    | 'area'
    | 'school'
    | 'program-school'
    | 'school-majority'
    | 'direction'
    | null;
  reason:
    | 'school-without-node'
    | 'school-ambiguous'
    | 'multiple-heads'
    | 'node-outside-branch'
    | null;
  /** Escuela usada (la de la requisición o la de su programa). */
  schoolId: string | null;
  /** Nombre oficial de esa escuela (`core.school`); null si no hay escuela. */
  schoolName: string | null;
  /** Nodos en empate cuando `reason` es `school-ambiguous`. */
  candidateIds: string[];
}

/** Vacante con su grupo; null si el área no corresponde a ninguno. */
export interface ScopedVacancyResponseDto extends VacancyResponseDto {
  coordination: VacancyCoordinationDto | null;
  placement: VacancyPlacementDto;
  /**
   * Respecto del nodo pedido: `direct` (su tarjeta), `descendant` (de un nodo
   * de su rama) o `unresolved` (solo suma al total de la rama).
   */
  relation: 'direct' | 'descendant' | 'unresolved';
}

/** Envoltura de la respuesta del endpoint de vacantes. */
export interface VacancyListResponseDto {
  items: VacancyResponseDto[];
}

/**
 * Alcance resuelto para `GET /vacancies?personId=` (ver org-chart-vacancy-scope).
 * - `global`: raíz del mapa, todas las requisiciones.
 * - `coordination`: cabeza de coordinación, requisiciones de su área.
 * - `direction`: jefe de coordinaciones en la Dirección (Coordinación
 *   General), requisiciones de esas coordinaciones y de su propia área.
 * - `branch`: nodo dentro de una coordinación (p. ej. la cabeza de una
 *   escuela): requisiciones ubicadas en él o debajo de él.
 * - `none`: otro nodo; `items` vacío y el panel omite el bloque.
 */
export interface VacancyScopeDto {
  kind: 'global' | 'coordination' | 'direction' | 'branch' | 'none';
  personId: string;
  /**
   * `coordination` y `branch`: área oficial de la coordinación; `direction`:
   * área de la persona. null en los demás alcances.
   */
  areaName: string | null;
}

/**
 * Respuesta con alcance: la lista `items` (cada una con su grupo) más el
 * alcance aplicado.
 */
export interface ScopedVacancyListResponseDto {
  items: ScopedVacancyResponseDto[];
  scope: VacancyScopeDto;
}
