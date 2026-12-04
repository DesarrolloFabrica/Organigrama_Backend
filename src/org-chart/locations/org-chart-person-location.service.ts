import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ORG_CHART_ROOT_PERSON_ID } from '../photos/photo.config';
import {
  visualRelationSqlSource,
  withOverlayQueryParams,
} from '../org-chart-effective-relation.sql';
import {
  getOrgChartVersionReadPlan,
  getOrgChartVersionReadPlanCacheKey,
} from '../org-chart-version-read-plan';
import {
  groupDirectoryByCoordination,
  type CoordinationPlacement,
  type DirectoryCoordinationGrouping,
} from '../org-chart-directory-coordinations';
import type {
  PersonLocationCoordinationDto,
  PersonLocationDto,
  PersonLocationsResponseDto,
} from '../dto/person-locations.response.dto';
import {
  buildPersonLocationGraph,
  enumeratePersonLocations,
  locationNodeKey,
  type LocationEdgeRow,
  type LocationPathStep,
  type LocationPositionChildRow,
  type PersonLocationGraph,
} from './org-chart-person-location.graph';

/** Mapa ya resuelto para un plan de lectura (versión + overlays + capas). */
type LocationIndex = {
  graph: PersonLocationGraph;
  nameById: Map<string, string>;
  grouping: DirectoryCoordinationGrouping;
  /** Cabeza de coordinación → índice en `grouping.coordinations`. */
  coordinationByHead: Map<string, number>;
  directionMembers: Set<string>;
};

type CacheEntry = { value: Promise<LocationIndex>; expiresAt: number };

/** Resultado por persona de `locatePeople`. */
export type PersonLocationBatchEntry = {
  locations: PersonLocationDto[];
  truncated: boolean;
};

/** Igual que las demás cachés de respuesta del mapa: corta y por plan. */
const LOCATION_INDEX_TTL_MS = 60 * 1000;
const PERSON_ID_PATTERN = /^\d{1,18}$/;

/**
 * Localiza personas dentro del árbol visual con el MISMO plan de lectura que
 * el mapa (lo fija `OrgChartVersionReadPlanInterceptor` en el controlador).
 *
 * Reutiliza:
 * - `visualRelationSqlSource`: la fuente de aristas que usan el árbol, las
 *   vacantes y el directorio (versión, overlays, Planta y excepciones);
 * - `groupDirectoryByCoordination`: la regla estructural de Dirección y
 *   coordinaciones que ya usan las vacantes y el Excel.
 *
 * No usa `directoryPlacementCtes` tal cual: esa consulta aplana los hijos por
 * posición (pierde de qué posición cuelgan y no aplica su precedencia sobre
 * los hijos por persona), así que sus rutas podrían no coincidir con el mapa.
 */
@Injectable()
export class OrgChartPersonLocationService {
  private readonly log = new Logger(OrgChartPersonLocationService.name);
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async locatePerson(
    personId: string,
    versionId: string,
  ): Promise<PersonLocationsResponseDto> {
    const id = String(personId ?? '').trim();
    const base = {
      personId: id,
      rootPersonId: ORG_CHART_ROOT_PERSON_ID,
      locations: [] as PersonLocationDto[],
      truncated: false,
    };
    if (!PERSON_ID_PATTERN.test(id)) {
      return { ...base, status: 'NOT_FOUND' };
    }

    const index = await this.getIndex(versionId);
    if (!index.graph.keysByPerson.has(id)) {
      const active = await this.isActivePerson(id);
      return { ...base, status: active ? 'NOT_IN_TREE' : 'NOT_FOUND' };
    }

    const { paths, truncated } = enumeratePersonLocations(index.graph, id);
    if (paths.length === 0) {
      return { ...base, status: 'NOT_IN_TREE' };
    }

    return {
      ...base,
      status: 'LOCATED',
      truncated,
      locations: paths.map((path) => this.toLocationDto(path, index)),
    };
  }

  /**
   * Ubicaciones de varias personas con UNA sola lectura del índice del plan
   * (fase 2: coincidencias de skills). No consulta la base por persona: quien
   * no aparece en el árbol del plan queda con `locations: []`.
   */
  async locatePeople(
    personIds: Iterable<string>,
    versionId: string,
  ): Promise<Map<string, PersonLocationBatchEntry>> {
    const index = await this.getIndex(versionId);
    const result = new Map<string, PersonLocationBatchEntry>();
    for (const raw of personIds) {
      const id = String(raw ?? '').trim();
      if (!PERSON_ID_PATTERN.test(id) || result.has(id)) continue;
      if (!index.graph.keysByPerson.has(id)) {
        result.set(id, { locations: [], truncated: false });
        continue;
      }
      const { paths, truncated } = enumeratePersonLocations(index.graph, id);
      result.set(id, {
        truncated,
        locations: paths.map((path) => this.toLocationDto(path, index)),
      });
    }
    return result;
  }

  /** Vacía la caché (p. ej. tras editar la estructura). */
  clearCache(): void {
    this.cache.clear();
  }

  private toLocationDto(
    path: LocationPathStep[],
    index: LocationIndex,
  ): PersonLocationDto {
    const target = path[path.length - 1];
    const parent = path.length > 1 ? path[path.length - 2] : null;
    return {
      nodeKey: locationNodeKey(target),
      relationId: target.relationId,
      parentPersonId: parent?.personId ?? null,
      depth: path.length - 1,
      path: path.map((step) => ({
        personId: step.personId,
        relationId: step.relationId,
        name: index.nameById.get(step.personId) ?? '',
      })),
      coordination: this.resolveCoordination(path, index),
    };
  }

  /**
   * La primera cabeza de coordinación de la ruta (desde la raíz) define la
   * coordinación; sin cabeza, la ruta está en la Dirección o fuera de ambas.
   */
  private resolveCoordination(
    path: LocationPathStep[],
    index: LocationIndex,
  ): PersonLocationCoordinationDto | null {
    for (const step of path) {
      const at = index.coordinationByHead.get(step.personId);
      if (at === undefined) continue;
      return {
        kind: 'coordination',
        areaName: index.grouping.coordinations[at].areaName,
        headPersonId: step.personId,
      };
    }
    const target = path[path.length - 1];
    if (index.directionMembers.has(target.personId)) {
      const direction = index.grouping.directions.find((d) =>
        d.memberIds.includes(target.personId),
      );
      if (direction) {
        return {
          kind: 'direction',
          areaName: direction.areaName,
          headPersonId: direction.headIds[0] ?? path[0].personId,
        };
      }
    }
    return null;
  }

  private getIndex(versionId: string): Promise<LocationIndex> {
    const key = getOrgChartVersionReadPlanCacheKey(versionId);
    const now = Date.now();
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > now) return cached.value;

    for (const [k, entry] of this.cache) {
      if (entry.expiresAt <= now) this.cache.delete(k);
    }
    const value = this.buildIndex(versionId).catch((error: unknown) => {
      // Un fallo no queda en caché: la siguiente petición reintenta.
      this.cache.delete(key);
      throw error;
    });
    this.cache.set(key, { value, expiresAt: now + LOCATION_INDEX_TTL_MS });
    return value;
  }

  private async buildIndex(versionId: string): Promise<LocationIndex> {
    const startedAt = Date.now();
    // Mismo criterio que `findActiveVisualRelationsByParentId`.
    const globalVersionId =
      getOrgChartVersionReadPlan()?.globalVersionId ?? versionId;

    const edges = await this.readEdges(globalVersionId);
    const positionChildren = await this.readPositionChildren();

    const ids = new Set<string>([ORG_CHART_ROOT_PERSON_ID]);
    for (const e of edges) {
      ids.add(e.parentPersonId);
      ids.add(e.childPersonId);
    }
    for (const pc of positionChildren) ids.add(pc.childPersonId);
    const people = await this.readActivePeople([...ids]);

    const nameById = new Map<string, string>();
    const areaById = new Map<string, string>();
    for (const p of people) {
      nameById.set(p.id, p.full_name ?? '');
      areaById.set(p.id, p.area_name ?? '');
    }

    const graph = buildPersonLocationGraph({
      rootPersonId: ORG_CHART_ROOT_PERSON_ID,
      activePersonIds: new Set(nameById.keys()),
      edges,
      positionChildren,
    });

    // Ubicaciones (persona → jefe) del árbol tal como lo dibuja el mapa.
    const placements: CoordinationPlacement[] = [];
    for (const [key, step] of graph.nodes) {
      const parents = graph.parentsOf.get(key) ?? [];
      const base = {
        personId: step.personId,
        areaName: areaById.get(step.personId) ?? '',
        fullName: nameById.get(step.personId) ?? '',
      };
      if (parents.length === 0) {
        placements.push({ ...base, bossId: null });
        continue;
      }
      for (const parentKey of parents) {
        placements.push({
          ...base,
          bossId: graph.nodes.get(parentKey)!.personId,
        });
      }
    }
    const grouping = groupDirectoryByCoordination(
      placements,
      ORG_CHART_ROOT_PERSON_ID,
    );
    const coordinationByHead = new Map<string, number>();
    grouping.coordinations.forEach((c, i) => {
      for (const head of c.headIds) coordinationByHead.set(head, i);
    });
    const directionMembers = new Set(
      grouping.directions.flatMap((d) => d.memberIds),
    );

    this.log.log(
      `[OrgPersonLocation] índice ${getOrgChartVersionReadPlanCacheKey(versionId)}: ` +
        `${graph.nodes.size} posiciones, ${graph.keysByPerson.size} personas, ` +
        `${Date.now() - startedAt} ms`,
    );

    return {
      graph,
      nameById,
      grouping,
      coordinationByHead,
      directionMembers,
    };
  }

  /** Aristas efectivas en el orden del motor (`visual_level`, `child_person_id`). */
  private async readEdges(globalVersionId: string): Promise<LocationEdgeRow[]> {
    const source = visualRelationSqlSource('r', '$1', '$2');
    const rows = await this.dataSource.query<
      { id: string; parent_id: string; child_id: string }[]
    >(
      `
      SELECT r.id::text AS id,
             r.parent_person_id::text AS parent_id,
             r.child_person_id::text AS child_id
        FROM ${source.from}
       WHERE ${source.versionPredicate}
         AND r.is_active = true
         AND r.parent_person_id <> r.child_person_id
       ORDER BY r.visual_level ASC NULLS LAST, r.child_person_id ASC, r.id ASC
      `,
      withOverlayQueryParams([globalVersionId], source.overlayIds),
    );
    return (rows ?? []).map((r) => ({
      id: String(r.id),
      parentPersonId: String(r.parent_id),
      childPersonId: String(r.child_id),
    }));
  }

  /** Hijos por posición activos (sin filtro de versión, como el motor). */
  private async readPositionChildren(): Promise<LocationPositionChildRow[]> {
    const rows = await this.dataSource.query<
      { parent_relation_id: string; child_id: string }[]
    >(
      `
      SELECT pc.parent_relation_id::text AS parent_relation_id,
             pc.child_person_id::text AS child_id
        FROM organigrama.org_visual_relation_position_child pc
       WHERE pc.is_active = true
       ORDER BY pc.visual_level ASC, pc.child_person_id ASC
      `,
    );
    return (rows ?? []).map((r) => ({
      parentRelationId: String(r.parent_relation_id),
      childPersonId: String(r.child_id),
    }));
  }

  private async readActivePeople(
    ids: string[],
  ): Promise<
    { id: string; full_name: string | null; area_name: string | null }[]
  > {
    const numeric = ids.filter((id) => PERSON_ID_PATTERN.test(id));
    if (numeric.length === 0) return [];
    const rows = await this.dataSource.query<
      { id: string; full_name: string | null; area_name: string | null }[]
    >(
      `
      SELECT p.id::text AS id, p.full_name, a.name AS area_name
        FROM core.person p
        LEFT JOIN core.area a ON a.id = p.area_id
       WHERE p.is_active = true
         AND p.id = ANY($1::bigint[])
      `,
      [numeric],
    );
    return rows ?? [];
  }

  private async isActivePerson(id: string): Promise<boolean> {
    const rows = await this.dataSource.query<{ ok: boolean }[]>(
      `SELECT true AS ok FROM core.person WHERE id = $1::bigint AND is_active = true`,
      [id],
    );
    return (rows ?? []).length > 0;
  }
}
