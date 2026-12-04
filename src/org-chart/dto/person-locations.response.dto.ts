/**
 * Respuesta de `GET /api/org-chart/person/:personId/locations`.
 *
 * Solo expone lo que el árbol redactado ya muestra a cualquier sesión
 * (identidad del nodo y nombre). Nunca datos de contacto ni de ficha.
 */

export type PersonLocationStatus =
  /** Tiene al menos una posición alcanzable desde la raíz del mapa. */
  | 'LOCATED'
  /** Persona activa, pero sin posición vigente en el mapa de la versión. */
  | 'NOT_IN_TREE'
  /** No existe o está inactiva. */
  | 'NOT_FOUND';

export type PersonLocationPathStepDto = {
  personId: string;
  /** `OrgNode.relation_id` de ese nodo en el lienzo (null: raíz o hijo por posición). */
  relationId: string | null;
  name: string;
};

export type PersonLocationCoordinationDto = {
  /** `direction`: región de la Dirección; `coordination`: una coordinación. */
  kind: 'direction' | 'coordination';
  /** Área oficial (`core.area.name`) que da nombre al grupo. */
  areaName: string;
  /** Cabeza (o raíz, en la Dirección) por la que pasa ESTA ruta. */
  headPersonId: string;
};

export type PersonLocationDto = {
  /** Clave del nodo en el lienzo (`orgMapNodeKey`). */
  nodeKey: string;
  relationId: string | null;
  /** Jefe de esta posición; null si la persona es la raíz. */
  parentPersonId: string | null;
  /** Saltos desde la raíz (raíz = 0). */
  depth: number;
  /** Raíz → persona, ambas incluidas. */
  path: PersonLocationPathStepDto[];
  coordination: PersonLocationCoordinationDto | null;
};

export type PersonLocationsResponseDto = {
  personId: string;
  status: PersonLocationStatus;
  /** Raíz del mapa con la que se calcularon las rutas. */
  rootPersonId: string;
  locations: PersonLocationDto[];
  /** Hay más posiciones que las devueltas (límite de seguridad). */
  truncated: boolean;
};
