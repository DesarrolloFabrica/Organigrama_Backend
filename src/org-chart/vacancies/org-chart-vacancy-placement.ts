/**
 * Ubicación de cada requisición de Orbit en un nodo de Organigrama.
 *
 * Lógica pura (sin base de datos), sobre las mismas ubicaciones efectivas y el
 * mismo agrupador que el alcance (`org-chart-vacancy-scope`). Requerimiento del
 * 30-nov-2026: la tarjeta de una requisición debe aparecer en el nodo de su
 * escuela, no amontonada bajo la cabeza de la coordinación.
 *
 * Reglas, solo con identificadores y relaciones (nunca nombres ni cargos):
 *
 * 1. **El área delimita la rama.** `area_id` → coordinación (índice de
 *    atribución). Un área de la Dirección queda en la raíz; un área sin grupo
 *    no se ubica (solo cuenta en el total global).
 * 2. **La escuela ubica el nodo dentro de la rama.** Escuela = `school_id` de
 *    la requisición o, si solo trae programa, `core.program.school_id` (relación
 *    oficial). El nodo es la persona de la coordinación con
 *    `core.person.school_id` = esa escuela cuyo jefe (dentro de la
 *    coordinación) no tiene la misma escuela: la cabeza de la escuela en la
 *    rama. Si hay varias, gana la de menor profundidad cuando es única (las de
 *    más abajo cuelgan de otra escuela o son excepciones). Si hay empate, va al
 *    nodo más profundo que reúne a la mayoría estricta de las personas de la
 *    escuela (`school-majority`, 2-dic-2026). Sin mayoría o sin nodos → sin
 *    ubicar, con el motivo.
 * 3. **Sin escuela** la requisición es de la cabeza de la coordinación: el área
 *    la confirma. Si la coordinación tiene varias cabezas no hay una sola que
 *    la confirme → sin ubicar.
 *
 * Una requisición sin ubicar sigue en el total de la rama (la cabeza la cuenta
 * por su área) pero nunca se muestra como directa de nadie.
 */

import type { DirectoryCoordinationGrouping } from '../org-chart-directory-coordinations';
import type {
  VacancyAttribution,
  VacancyScopePlacement,
} from './org-chart-vacancy-scope';

/** Lo que la ubicación necesita de una requisición. */
export type VacancyPlacementInput = {
  id: string;
  areaId: string | null;
  schoolId: string | null;
  programId: string | null;
};

export type VacancyUnresolvedReason =
  /** La escuela no tiene ningún nodo en la coordinación. */
  | 'school-without-node'
  /** Varios nodos de la escuela a la misma profundidad. */
  | 'school-ambiguous'
  /** Sin escuela y la coordinación tiene varias cabezas. */
  | 'multiple-heads'
  /** El nodo de la escuela no se alcanza desde la cabeza. */
  | 'node-outside-branch';

export type VacancyPlacement =
  | {
      status: 'placed';
      /** Nodo dueño de la requisición. */
      personId: string;
      /** Camino desde la cabeza de la coordinación (o la raíz) hasta el nodo. */
      path: string[];
      /**
       * `school-majority`: la escuela tiene varios topes empatados y se ubicó
       * en el nodo que reúne a la mayoría de sus personas.
       */
      via:
        | 'area'
        | 'school'
        | 'program-school'
        | 'school-majority'
        | 'direction';
      /** Escuela usada para ubicarla (null si fue por área). */
      schoolId: string | null;
    }
  | {
      status: 'unresolved';
      /** Cabezas de la coordinación: la cuentan en su total. */
      path: string[];
      reason: VacancyUnresolvedReason;
      schoolId: string | null;
      /** Nodos en empate (solo `school-ambiguous`). */
      candidateIds: string[];
    }
  /** Área sin grupo: solo la raíz la cuenta. */
  | { status: 'unassigned' };

type Graph = {
  schoolOf: Map<string, string | null>;
  childrenOf: Map<string, string[]>;
  bossesOf: Map<string, string[]>;
};

function buildGraph(placements: readonly VacancyScopePlacement[]): Graph {
  const schoolOf = new Map<string, string | null>();
  const childrenOf = new Map<string, string[]>();
  const bossesOf = new Map<string, string[]>();
  for (const p of placements) {
    if (!schoolOf.has(p.personId)) schoolOf.set(p.personId, p.schoolId ?? null);
    if (p.bossId == null || p.bossId === p.personId) continue;
    const kids = childrenOf.get(p.bossId) ?? [];
    if (!kids.includes(p.personId)) kids.push(p.personId);
    childrenOf.set(p.bossId, kids);
    const bosses = bossesOf.get(p.personId) ?? [];
    if (!bosses.includes(p.bossId)) bosses.push(p.bossId);
    bossesOf.set(p.personId, bosses);
  }
  return { schoolOf, childrenOf, bossesOf };
}

/** Recorrido en anchura desde las cabezas, sin salir de la coordinación. */
function walkBranch(
  graph: Graph,
  headIds: readonly string[],
  members: ReadonlySet<string>,
): Map<string, { depth: number; parent: string | null }> {
  const seen = new Map<string, { depth: number; parent: string | null }>();
  const queue: string[] = [];
  for (const h of headIds) {
    if (seen.has(h)) continue;
    seen.set(h, { depth: 0, parent: null });
    queue.push(h);
  }
  while (queue.length > 0) {
    const id = queue.shift() as string;
    const { depth } = seen.get(id)!;
    // Orden estable: los hijos en orden de id.
    const kids = [...(graph.childrenOf.get(id) ?? [])].sort();
    for (const child of kids) {
      if (!members.has(child) || seen.has(child)) continue;
      seen.set(child, { depth: depth + 1, parent: id });
      queue.push(child);
    }
  }
  return seen;
}

function pathTo(
  reach: Map<string, { depth: number; parent: string | null }>,
  id: string,
): string[] {
  const path: string[] = [];
  let current: string | null = id;
  while (current != null) {
    path.unshift(current);
    current = reach.get(current)?.parent ?? null;
  }
  return path;
}

/** Contexto precalculado por coordinación para ubicar varias requisiciones. */
type BranchContext = {
  headIds: string[];
  reach: Map<string, { depth: number; parent: string | null }>;
  /** Escuela → nodos cabeza de esa escuela en la rama. */
  schoolTops: Map<string, string[]>;
};

function buildBranchContext(
  graph: Graph,
  coordination: { headIds: string[]; memberIds: string[] },
): BranchContext {
  const members = new Set(coordination.memberIds);
  const reach = walkBranch(graph, coordination.headIds, members);
  const schoolTops = new Map<string, string[]>();
  for (const id of coordination.memberIds) {
    const school = graph.schoolOf.get(id);
    if (!school) continue;
    const bossHasSameSchool = (graph.bossesOf.get(id) ?? []).some(
      (b) => members.has(b) && graph.schoolOf.get(b) === school,
    );
    // Una cabeza de la coordinación es tope aunque su jefe tenga la escuela.
    if (bossHasSameSchool && !coordination.headIds.includes(id)) continue;
    const tops = schoolTops.get(school) ?? [];
    if (!tops.includes(id)) tops.push(id);
    schoolTops.set(school, tops);
  }
  return { headIds: [...coordination.headIds], reach, schoolTops };
}

/**
 * Escuela repartida (empate de topes): el nodo más profundo de la rama cuyo
 * subárbol reúne a la MAYORÍA ESTRICTA de las personas de esa escuela. Es
 * único: dos subárboles disjuntos no pueden tener ambos más de la mitad, así
 * que los nodos con mayoría forman un solo camino desde la cabeza. Si solo la
 * cabeza la tiene (ningún equipo concentra la escuela) → null y la
 * requisición sigue sin ubicar.
 *
 * Caso real (2-dic-2026): Fábrica, escuela 4 (Producción Audiovisual), 6 de
 * sus 7 personas bajo el Líder de Desarrollo y 1 bajo otra líder.
 */
function majorityNode(
  graph: Graph,
  context: BranchContext,
  schoolId: string,
): string | null {
  const members = [...context.reach.keys()].filter(
    (id) => graph.schoolOf.get(id) === schoolId,
  );
  if (members.length === 0) return null;
  const counts = new Map<string, number>();
  for (const id of members) {
    for (const ancestor of pathTo(context.reach, id)) {
      counts.set(ancestor, (counts.get(ancestor) ?? 0) + 1);
    }
  }
  let best: string | null = null;
  let bestDepth = -1;
  for (const [id, count] of counts) {
    if (count * 2 <= members.length) continue;
    const depth = context.reach.get(id)!.depth;
    if (depth > bestDepth) {
      best = id;
      bestDepth = depth;
    }
  }
  if (best == null || context.headIds.includes(best)) return null;
  return best;
}

/** Indica si `personId` es la cabeza de alguna escuela en su coordinación. */
export function isSchoolNode(
  placements: readonly VacancyScopePlacement[],
  grouping: DirectoryCoordinationGrouping,
  personId: string,
): boolean {
  const graph = buildGraph(placements);
  const school = graph.schoolOf.get(personId);
  if (!school) return false;
  return grouping.coordinations.some(
    (c) =>
      c.memberIds.includes(personId) &&
      (buildBranchContext(graph, c).schoolTops.get(school) ?? []).includes(
        personId,
      ),
  );
}

/**
 * Ubica cada requisición. `programSchool` es la relación oficial
 * `core.program.id → core.program.school_id`.
 */
export function placeVacancies(
  inputs: readonly VacancyPlacementInput[],
  placements: readonly VacancyScopePlacement[],
  grouping: DirectoryCoordinationGrouping,
  attribution: ReadonlyMap<string, VacancyAttribution>,
  programSchool: ReadonlyMap<string, string | null>,
): Map<string, VacancyPlacement> {
  const graph = buildGraph(placements);
  const contexts = new Map<string, BranchContext>();
  const contextFor = (headPersonIds: string[]): BranchContext | null => {
    const key = [...headPersonIds].sort().join(',');
    const cached = contexts.get(key);
    if (cached) return cached;
    const coordination = grouping.coordinations.find(
      (c) => [...c.headIds].sort().join(',') === key,
    );
    if (!coordination) return null;
    const context = buildBranchContext(graph, coordination);
    contexts.set(key, context);
    return context;
  };

  const result = new Map<string, VacancyPlacement>();
  for (const input of inputs) {
    const group =
      input.areaId == null ? undefined : attribution.get(input.areaId);
    if (!group) {
      result.set(input.id, { status: 'unassigned' });
      continue;
    }
    if (group.kind === 'direction') {
      const head = group.headPersonIds[0];
      result.set(input.id, {
        status: 'placed',
        personId: head,
        path: [head],
        via: 'direction',
        schoolId: null,
      });
      continue;
    }

    const context = contextFor(group.headPersonIds);
    const heads = context?.headIds ?? group.headPersonIds;
    const programSchoolId =
      input.programId == null
        ? null
        : (programSchool.get(input.programId) ?? null);
    const schoolId = input.schoolId ?? programSchoolId;
    const via: 'school' | 'program-school' = input.schoolId
      ? 'school'
      : 'program-school';

    if (!schoolId || !context) {
      if (heads.length === 1) {
        result.set(input.id, {
          status: 'placed',
          personId: heads[0],
          path: [heads[0]],
          via: 'area',
          schoolId: null,
        });
      } else {
        result.set(input.id, {
          status: 'unresolved',
          path: [...heads],
          reason: 'multiple-heads',
          schoolId: null,
          candidateIds: [],
        });
      }
      continue;
    }

    const tops = context.schoolTops.get(schoolId) ?? [];
    const reachable = tops.filter((id) => context.reach.has(id));
    if (tops.length === 0 || reachable.length === 0) {
      result.set(input.id, {
        status: 'unresolved',
        path: [...heads],
        reason:
          tops.length === 0 ? 'school-without-node' : 'node-outside-branch',
        schoolId,
        candidateIds: [...tops].sort(),
      });
      continue;
    }
    const minDepth = Math.min(
      ...reachable.map((id) => context.reach.get(id)!.depth),
    );
    const shallowest = reachable
      .filter((id) => context.reach.get(id)!.depth === minDepth)
      .sort();
    if (shallowest.length !== 1) {
      const majority = majorityNode(graph, context, schoolId);
      if (majority) {
        result.set(input.id, {
          status: 'placed',
          personId: majority,
          path: pathTo(context.reach, majority),
          via: 'school-majority',
          schoolId,
        });
        continue;
      }
      result.set(input.id, {
        status: 'unresolved',
        path: [...heads],
        reason: 'school-ambiguous',
        schoolId,
        candidateIds: shallowest,
      });
      continue;
    }
    result.set(input.id, {
      status: 'placed',
      personId: shallowest[0],
      path: pathTo(context.reach, shallowest[0]),
      via,
      schoolId,
    });
  }
  return result;
}
