/**
 * Localización de personas dentro del árbol visual (lógica pura, sin BD).
 *
 * Reproduce la regla de hijos del motor del árbol
 * (`OrgChartTreeEngine.buildDirectChildrenForPerson`) sobre filas ya leídas
 * con el MISMO plan de lectura que el mapa (versión, overlays, Planta y
 * excepciones):
 *
 * - Un nodo del lienzo es una POSICIÓN: `(personId, relationId)`, donde
 *   `relationId` es la arista `org_visual_relation.id` que lo produjo. La raíz
 *   y los hijos por posición no tienen arista (`relationId = null`), igual que
 *   `OrgNode.relation_id` en el frontend.
 * - Hijos de `(P, R)`:
 *   1. si `R` tiene hijos por posición activos
 *      (`org_visual_relation_position_child.parent_relation_id = R`), esos, sin
 *      arista;
 *   2. si no, las aristas efectivas con `parent_person_id = P`, cada una con su
 *      propia arista como `relationId`.
 * - Solo personas ACTIVAS: un jefe inactivo corta su rama, como en el mapa.
 *
 * El fallback por nombre de rol del motor (`org-chart.visual-map.ts`) solo
 * actúa cuando la raíz no tiene ninguna arista; no se reproduce aquí (ver la
 * documentación de la fase 1).
 */

/** Arista efectiva del plan de lectura (mismo orden que el motor). */
export type LocationEdgeRow = {
  id: string;
  parentPersonId: string;
  childPersonId: string;
};

/** Hijo colgado de una posición concreta (`org_visual_relation_position_child`). */
export type LocationPositionChildRow = {
  parentRelationId: string;
  childPersonId: string;
};

/** Paso de una ruta: exactamente la identidad del nodo en el lienzo. */
export type LocationPathStep = {
  personId: string;
  /** `OrgNode.relation_id` del nodo; null en la raíz y en hijos por posición. */
  relationId: string | null;
};

export type LocationGraphInput = {
  rootPersonId: string;
  /** Personas activas (las únicas que el motor materializa). */
  activePersonIds: ReadonlySet<string>;
  edges: readonly LocationEdgeRow[];
  positionChildren: readonly LocationPositionChildRow[];
};

export type PersonLocationGraph = {
  rootKey: string | null;
  /** Clave de nodo → identidad. */
  nodes: Map<string, LocationPathStep>;
  /** Clave de nodo → claves de sus padres en el grafo de posiciones. */
  parentsOf: Map<string, string[]>;
  /** personId → claves de sus nodos (una por posición distinta). */
  keysByPerson: Map<string, string[]>;
};

export type EnumerateLocationsOptions = {
  /** Máximo de rutas por persona (salvaguarda ante grafos patológicos). */
  maxLocations?: number;
  /** Profundidad máxima admitida para una ruta. */
  maxDepth?: number;
};

export const DEFAULT_MAX_LOCATIONS = 12;
export const DEFAULT_MAX_DEPTH = 40;

/** Misma convención que `orgMapNodeKey` en el frontend. */
export function locationNodeKey(step: LocationPathStep): string {
  return step.relationId == null || step.relationId === ''
    ? step.personId
    : `${step.personId}::${step.relationId}`;
}

/**
 * Recorre el árbol desde la raíz aplicando la regla de hijos del motor y
 * registra, para cada posición alcanzable, quiénes son sus padres.
 */
export function buildPersonLocationGraph(
  input: LocationGraphInput,
): PersonLocationGraph {
  const nodes = new Map<string, LocationPathStep>();
  const parentsOf = new Map<string, string[]>();
  const keysByPerson = new Map<string, string[]>();

  const rootId = String(input.rootPersonId);
  if (!input.activePersonIds.has(rootId)) {
    return { rootKey: null, nodes, parentsOf, keysByPerson };
  }

  const edgesByParent = new Map<string, LocationEdgeRow[]>();
  for (const edge of input.edges) {
    const list = edgesByParent.get(edge.parentPersonId) ?? [];
    list.push(edge);
    edgesByParent.set(edge.parentPersonId, list);
  }

  const positionChildrenByRelation = new Map<string, string[]>();
  for (const row of input.positionChildren) {
    const list = positionChildrenByRelation.get(row.parentRelationId) ?? [];
    list.push(row.childPersonId);
    positionChildrenByRelation.set(row.parentRelationId, list);
  }

  const childrenOf = (step: LocationPathStep): LocationPathStep[] => {
    if (step.relationId != null) {
      const byPosition = (
        positionChildrenByRelation.get(step.relationId) ?? []
      ).filter((id) => input.activePersonIds.has(id));
      if (byPosition.length > 0) {
        return dedupeByPerson(
          byPosition.map((personId) => ({ personId, relationId: null })),
        );
      }
    }
    const edges = (edgesByParent.get(step.personId) ?? []).filter((edge) =>
      input.activePersonIds.has(edge.childPersonId),
    );
    // El motor indexa la arista por hijo (`relationByChildId`): con dos
    // aristas del mismo padre al mismo hijo gana la última.
    const relationByChild = new Map<string, string>();
    for (const edge of edges) relationByChild.set(edge.childPersonId, edge.id);
    return [...relationByChild].map(([personId, relationId]) => ({
      personId,
      relationId,
    }));
  };

  const rootStep: LocationPathStep = { personId: rootId, relationId: null };
  const rootKey = locationNodeKey(rootStep);
  register(rootKey, rootStep);

  const queue: string[] = [rootKey];
  for (let index = 0; index < queue.length; index += 1) {
    const parentKey = queue[index];
    const parent = nodes.get(parentKey)!;
    for (const child of childrenOf(parent)) {
      const childKey = locationNodeKey(child);
      const isNew = !nodes.has(childKey);
      if (isNew) register(childKey, child);
      const parents = parentsOf.get(childKey)!;
      if (!parents.includes(parentKey)) parents.push(parentKey);
      if (isNew) queue.push(childKey);
    }
  }

  return { rootKey, nodes, parentsOf, keysByPerson };

  function register(key: string, step: LocationPathStep) {
    nodes.set(key, step);
    parentsOf.set(key, []);
    const keys = keysByPerson.get(step.personId) ?? [];
    keys.push(key);
    keysByPerson.set(step.personId, keys);
  }
}

function dedupeByPerson(steps: LocationPathStep[]): LocationPathStep[] {
  const seen = new Set<string>();
  return steps.filter((step) => {
    if (seen.has(step.personId)) return false;
    seen.add(step.personId);
    return true;
  });
}

export type EnumeratedLocations = {
  /** Rutas raíz → persona (incluidas ambas), sin repetidos, en orden estable. */
  paths: LocationPathStep[][];
  /** Se alcanzó `maxLocations`: hay más ubicaciones que las devueltas. */
  truncated: boolean;
};

/**
 * Todas las rutas desde la raíz hasta cada posición de la persona. Una misma
 * posición puede colgar de varios padres (p. ej. un hijo por posición bajo
 * dos jefes): cada camino es una ubicación distinta en el lienzo.
 */
export function enumeratePersonLocations(
  graph: PersonLocationGraph,
  personId: string,
  options: EnumerateLocationsOptions = {},
): EnumeratedLocations {
  const maxLocations = options.maxLocations ?? DEFAULT_MAX_LOCATIONS;
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  const targetKeys = graph.keysByPerson.get(String(personId)) ?? [];
  const found: string[][] = [];
  // Se busca una ruta de más para saber si hubo recorte.
  const enough = () => found.length > maxLocations;

  // DFS hacia arriba: de la posición a la raíz, sin ciclos. El orden es
  // estable: BFS y padres se registran en el orden de las aristas.
  const walkUp = (key: string, suffix: string[], onPath: Set<string>) => {
    if (enough()) return;
    if (key === graph.rootKey) {
      found.push([key, ...suffix]);
      return;
    }
    if (suffix.length + 1 >= maxDepth) return;
    for (const parentKey of graph.parentsOf.get(key) ?? []) {
      if (onPath.has(parentKey)) continue;
      onPath.add(parentKey);
      walkUp(parentKey, [key, ...suffix], onPath);
      onPath.delete(parentKey);
      if (enough()) return;
    }
  };

  for (const key of targetKeys) {
    if (enough()) break;
    walkUp(key, [], new Set([key]));
  }

  return {
    paths: found
      .slice(0, maxLocations)
      .map((keys) => keys.map((k) => graph.nodes.get(k)!)),
    truncated: found.length > maxLocations,
  };
}
