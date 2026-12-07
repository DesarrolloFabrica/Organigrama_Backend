import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { withOverlayQueryParams } from './org-chart-effective-relation.sql';
import { hiddenBranchPersonIdsSql } from './org-chart-hidden-branch.sql';
import { OrgChartHierarchyExceptionService } from './org-chart-hierarchy-exception.service';
import {
  getOrgChartVersionReadPlanCacheKey,
  isOrgChartHierarchyExceptionsApplied,
} from './org-chart-version-read-plan';
import { ORG_CHART_ROOT_PERSON_ID } from './photos/photo.config';

const LOG_TAG = '[OrgChartHiddenBranch]';
const EMPTY: ReadonlySet<string> = new Set<string>();

/**
 * Personas retiradas del mapa vigente por una supresión ACTIVE (ver
 * `hiddenBranchPersonIdsSql`). Las lecturas que no recorren el árbol las
 * excluyen para que una coordinación retirada no reaparezca por otra vía:
 * directorio de los exportadores, buscador de personas y perfiles MC1
 * (explorador de competencias y buscador de skills).
 *
 * Solo aplica con la capa publicada (versión global vigente): en las versiones
 * históricas o borradores no hay supresiones y se devuelve vacío. Debe
 * llamarse dentro del plan de lectura de la petición.
 */
@Injectable()
export class OrgChartHiddenBranchService {
  private readonly log = new Logger(OrgChartHiddenBranchService.name);
  private readonly cache = new Map<
    string,
    { ids: ReadonlySet<string>; expiresAt: number }
  >();
  private readonly cacheTtlMs = 3 * 60 * 1000;

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly hierarchyExceptions: OrgChartHierarchyExceptionService,
  ) {}

  /**
   * Con `manager` se lee sin caché dentro de su transacción (instantánea de
   * los exportadores); sin él, con caché por plan que se vacía al cambiar el
   * change-token.
   */
  async getHiddenPersonIds(
    globalVersionId: string,
    options: { manager?: EntityManager } = {},
  ): Promise<ReadonlySet<string>> {
    if (!isOrgChartHierarchyExceptionsApplied()) return EMPTY;
    if (!(await this.hierarchyExceptions.isSuppressionLayerAvailable())) {
      return EMPTY;
    }

    if (options.manager) {
      return this.read(options.manager, globalVersionId);
    }

    const key = getOrgChartVersionReadPlanCacheKey(globalVersionId);
    const now = Date.now();
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > now) return cached.ids;

    const ids = await this.read(this.dataSource.manager, globalVersionId);
    this.cache.set(key, { ids, expiresAt: now + this.cacheTtlMs });
    return ids;
  }

  clearCache(): void {
    this.cache.clear();
  }

  private async read(
    manager: EntityManager,
    globalVersionId: string,
  ): Promise<ReadonlySet<string>> {
    const { sql, overlayIds } = hiddenBranchPersonIdsSql(
      ORG_CHART_ROOT_PERSON_ID,
    );
    const rows = await manager.query<{ person_id: string }[]>(
      sql,
      withOverlayQueryParams([globalVersionId], overlayIds),
    );
    const ids = new Set((rows ?? []).map((row) => String(row.person_id)));
    if (ids.size > 0) {
      this.log.log(
        `${LOG_TAG} versión ${globalVersionId}: ${ids.size} persona(s) fuera del mapa por supresión`,
      );
    }
    return ids;
  }
}
