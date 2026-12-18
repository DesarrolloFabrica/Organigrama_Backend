import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, ILike, In, Not, Repository } from 'typeorm';
import { OrgChartHiddenBranchService } from './org-chart-hidden-branch.service';
import { Role } from '../catalogs/entities/role.entity';
import { Hierarchy } from '../catalogs/entities/hierarchy.entity';
import { Area } from '../catalogs/entities/area.entity';
import { School } from '../catalogs/entities/school.entity';
import { Campus } from '../catalogs/entities/campus.entity';
import { Program } from '../catalogs/entities/program.entity';
import { City } from '../catalogs/entities/city.entity';
import { ContractType } from '../catalogs/entities/contract-type.entity';
import { Region } from '../catalogs/entities/region.entity';
import { Person } from '../person/entities/person.entity';
import { OrgChartPersonOverride } from './entities/org-chart-person-override.entity';
import { OrgVisualRelation } from './entities/org-visual-relation.entity';
import { OrgVisualRelationOverride } from './entities/org-visual-relation-override.entity';
import type {
  OrgChartSearchHit,
  OrgNode,
  OrgNodeHierarchy,
  OrgNodeRole,
} from './types/org-node.type';
import { resolveOrgLevelFromRoleName } from './org-chart.visual-map';
import {
  isVacancyPerson as detectVacancyPerson,
  resolveOrgNodeKindFromPerson,
  VACANCY_PERSON_SQL_WHERE,
  VACANCY_ROLE_NAMES_NORMALIZED,
} from './org-chart-vacancy';
import { findActivePeopleByRoleName } from './org-chart-person.query';
import { OrgChartTreeEngine } from './org-chart-tree.engine';
import {
  effectiveRelationsCte,
  visualRelationSqlSource,
  withOverlayQueryParams,
} from './org-chart-effective-relation.sql';
import {
  getOrgChartOverlayVersionIds,
  getOrgChartVersionReadPlanCacheKey,
} from './org-chart-version-read-plan';
import { PhotoUrlBuilder } from './photos/photo-url.builder';
import { ProfilePhotoLookupService } from './photos/profile-photo-lookup.service';
import {
  getApiPublicBaseUrl,
  getPublicAssetBaseUrl,
  isOrgChartPhotosEnabled,
} from './photos/photo.config';
import { resolvePublicPhotoUrl, isBundledProfilePhotoPath } from './photos/profile-photo-url.util';
import type { GeneralAreaSummaryDto } from './types/general-area-summary.dto';
import type { OrgPersonDetailResponseDto } from './types/org-person-detail.response';
import type { OrgPersonFullProfileDto } from './types/org-person-full-profile.dto';
import type {
  OrgSummaryItemDto,
  OrgSummaryResponseDto,
} from './types/org-summary.dto';
import { ProfileService } from '../profile/profile.service';
import { OrgChartVisibilityService } from './org-chart-visibility.service';
import { OrgChartWorkforceEventsService } from './workforce-events/org-chart-workforce-events.service';
import { OrgChartSecondInCommandService } from './org-chart-second-in-command.service';
import {
  redactOrgChartSearchHit,
  redactOrgNodeTreeForViewer,
  redactOrgSummaryItem,
  resolveVisiblePhone,
} from './org-chart-visibility.mapper';
import type { OrgRedactionOptions } from './org-chart-visibility.mapper';
import type { OrgViewerContext } from './org-viewer-context';
import {
  viewerCanReadAllContacts,
  viewerHasGlobalReadAccess,
} from './org-viewer-context';

// ─── Catalog maps helper ──────────────────────────────────────────────────────

/** Datos efectivos de un override por relación (ya normalizados a string|null). */
interface RelationOverrideData {
  roleIdOverride: string | null;
  assignmentStatus: string | null;
  assignmentLabel: string | null;
}

interface OrgCatalogs {
  roleById: Map<string, Role>;
  hierarchyById: Map<string, Hierarchy>;
  areaById: Map<string, Area>;
  schoolById: Map<string, School>;
  programById: Map<string, Program>;
  cityById: Map<string, City>;
  campusById: Map<string, Campus>;
  contractTypeById: Map<string, ContractType>;
  regionById: Map<string, Region>;
}

// ─── Role → Org-level mapping ─────────────────────────────────────────────────
// resolveOrgLevelFromRoleName: org-chart.visual-map.ts

/**
 * Indica si una persona entra en la fase actual del organigrama.
 *
 * Fase 1: solo quien tenga rol con nivel resuelto = 1.
 * Expandir cuando se integren niveles 2, 3, etc.
 */
export function isPersonIncludedInCurrentOrgPhase(
  person: Person,
  roleById: Map<string, Role>,
): boolean {
  const role = person.role_id
    ? (roleById.get(String(person.role_id)) ?? null)
    : null;
  const level = resolveOrgLevelFromRoleName(role?.name);

  // En Fase 2 permitimos niveles 1 y 2.
  return level !== null && level <= 5;
}

// ─────────────────────────────────────────────────────────────────────────────

/** Id de la persona raíz del organigrama en Core (GET /org-chart/root). */
const ORG_CHART_ROOT_PERSON_ID = '1144';

// ─────────────────────────────────────────────────────────────────────────────

@Injectable()
export class OrgChartService {
  private readonly log = new Logger(OrgChartService.name);

  private catalogsCache: { value: OrgCatalogs; expiresAt: number } | null =
    null;

  private readonly catalogsCacheTtlMs = 5 * 60 * 1000;

  private orgChartRootCache = new Map<
    string,
    { value: OrgNode; expiresAt: number }
  >();

  private orgChartNodeCache = new Map<
    string,
    { value: OrgNode; expiresAt: number }
  >();

  private roleOverrideCache = new Map<
    string,
    { value: Map<string, string>; expiresAt: number }
  >();

  /** Cache por versión: relation_id → override activo de esa relación. */
  private relationOverrideCache = new Map<
    string,
    { value: Map<string, RelationOverrideData>; expiresAt: number }
  >();

  private readonly orgChartResponseCacheTtlMs = 3 * 60 * 1000;

  private readonly enableOrgChartPerfLogs =
    process.env.ORG_CHART_PERF_LOGS === 'true';

  /** Set de person_id con foto Google persistida (ámbito de una petición de árbol). */
  private googlePhotoPersonIds: Set<string> | null = null;

  /**
   * Mapa person_id → URL pública absoluta de foto directa (no-Google, p. ej.
   * 'upload'). Precargado por petición de árbol para evitar N+1.
   */
  private directPhotoUrlByPersonId: Map<string, string> | null = null;

  constructor(
    private readonly treeEngine: OrgChartTreeEngine,
    private readonly photoUrlBuilder: PhotoUrlBuilder,
    private readonly profilePhotoLookup: ProfilePhotoLookupService,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    @InjectRepository(Person)
    private readonly persons: Repository<Person>,
    @InjectRepository(OrgChartPersonOverride)
    private readonly personOverrides: Repository<OrgChartPersonOverride>,
    @InjectRepository(OrgVisualRelationOverride)
    private readonly relationOverrides: Repository<OrgVisualRelationOverride>,
    @InjectRepository(Role)
    private readonly roles: Repository<Role>,
    @InjectRepository(Hierarchy)
    private readonly hierarchies: Repository<Hierarchy>,
    @InjectRepository(Area)
    private readonly areas: Repository<Area>,
    @InjectRepository(School)
    private readonly schools: Repository<School>,
    @InjectRepository(Program)
    private readonly programs: Repository<Program>,
    @InjectRepository(City)
    private readonly cities: Repository<City>,
    @InjectRepository(Campus)
    private readonly campuses: Repository<Campus>,
    @InjectRepository(ContractType)
    private readonly contractTypes: Repository<ContractType>,
    @InjectRepository(Region)
    private readonly regions: Repository<Region>,
    @Inject(forwardRef(() => ProfileService))
    private readonly profileService: ProfileService,
    private readonly visibility: OrgChartVisibilityService,
    private readonly workforceEvents: OrgChartWorkforceEventsService,
    @Optional()
    private readonly hiddenBranch?: OrgChartHiddenBranchService,
    @Optional()
    private readonly secondInCommand?: OrgChartSecondInCommandService,
  ) {}

  private nodeCacheKey(
    versionId: string,
    personId: string,
    relationId?: string | null,
  ): string {
    const readKey = getOrgChartVersionReadPlanCacheKey(versionId);
    return relationId
      ? `${readKey}:${personId}:rel:${relationId}`
      : `${readKey}:${personId}`;
  }

  /**
   * Derechos de lectura puntuales del viewer (hoy solo ORG_CONTACT_READ_ALL).
   *
   * SOLO se usa en la ficha individual (`getPersonDetail`). Las superficies
   * masivas —árbol, hijos y búsqueda— no lo consultan a propósito: tener derecho
   * al teléfono no significa recibirlo en una carga masiva del organigrama.
   */
  private redactionOptions(viewer: OrgViewerContext): OrgRedactionOptions {
    return { canReadAllContacts: viewerCanReadAllContacts(viewer) };
  }

  private async applyTreeVisibility(
    node: OrgNode,
    viewer: OrgViewerContext,
    versionId: string,
  ): Promise<OrgNode> {
    const visible = viewerHasGlobalReadAccess(viewer)
      ? node
      : redactOrgNodeTreeForViewer(
          node,
          viewer.personId,
          await this.visibility.getVisibleDescendantIds(viewer, versionId),
        );
    const withEvents = await this.workforceEvents.attachCurrentToTree(visible);
    return this.secondInCommand
      ? this.secondInCommand.attachToTree(withEvents)
      : withEvents;
  }

  private async applyChildrenVisibility(
    nodes: OrgNode[],
    viewer: OrgViewerContext,
    versionId: string,
  ): Promise<OrgNode[]> {
    let visible = nodes;
    if (!viewerHasGlobalReadAccess(viewer)) {
      const descendants = await this.visibility.getVisibleDescendantIds(
        viewer,
        versionId,
      );
      visible = nodes.map((node) =>
        redactOrgNodeTreeForViewer(node, viewer.personId, descendants),
      );
    }
    const withEvents = await this.workforceEvents.attachCurrentToNodes(visible);
    return this.secondInCommand
      ? this.secondInCommand.attachToNodes(withEvents)
      : withEvents;
  }

  private async canViewerSeeFullProfile(
    viewer: OrgViewerContext,
    targetPersonId: string,
    versionId: string,
    descendantIds?: Set<string>,
  ): Promise<boolean> {
    if (viewerHasGlobalReadAccess(viewer)) {
      return true;
    }
    if (String(viewer.personId) === String(targetPersonId)) {
      return true;
    }
    const descendants =
      descendantIds ??
      (await this.visibility.getVisibleDescendantIds(viewer, versionId));
    return descendants.has(String(targetPersonId));
  }

  private applySummaryVisibility(
    summary: OrgSummaryResponseDto,
    viewer: OrgViewerContext,
    descendants: Set<string>,
  ): OrgSummaryResponseDto {
    if (viewerHasGlobalReadAccess(viewer)) {
      return summary;
    }
    const canView = (id: string) =>
      String(viewer.personId) === String(id) || descendants.has(String(id));

    return {
      general: redactOrgSummaryItem(
        summary.general,
        canView(summary.general.id),
      ),
      areas: summary.areas.map((item) =>
        redactOrgSummaryItem(item, canView(item.id)),
      ),
      vacancyItems: summary.vacancyItems.map((item) =>
        redactOrgSummaryItem(item, canView(item.id)),
      ),
    };
  }

  // ─── GET /org-chart ────────────────────────────────────────────────────────

  /**
   * Construye el árbol del organigrama desde el modelo nativo de Core.
   *
   * FASE 1: devuelve el nodo raíz (Director de Operaciones) con children = [].
   * Detección del root: core.role.name ILIKE '%DIRECTOR DE OPERACIONES%'.
   * No usa org_relation ni ninguna tabla externa.
   */
  async getOrgChartTree(
    viewer: OrgViewerContext,
    versionId: string,
  ): Promise<OrgNode> {
    const viewerPersonId = viewer.personId;
    const allRoles = await this.roles.find({ order: { id: 'ASC' } });
    const roleById = this.buildMapById(allRoles);

    const level1Roles = allRoles.filter(
      (r) => resolveOrgLevelFromRoleName(r.name) === 1,
    );

    if (level1Roles.length === 0) {
      throw new NotFoundException(
        'No existe ningún rol con nombre similar a "DIRECTOR DE OPERACIONES" en Core. ' +
          'Verificar tabla core.role.',
      );
    }

    // Candidatos a root: join Person + Role en BD (ILIKE), solo activos, orden por id.
    const directorCandidates = await findActivePeopleByRoleName(
      this.persons,
      'DIRECTOR DE OPERACIONES',
      { match: 'ilike' },
    );

    const personsCoreHierarchyLevel1 = await this.persons
      .createQueryBuilder('p')
      .innerJoin(Hierarchy, 'h', 'h.id = p.hierarchy_id')
      .where('p.is_active = :active', { active: true })
      .andWhere('h.level = :lvl', { lvl: 1 })
      .getMany();

    const excludedCoreLevel1NotVisualRoot = personsCoreHierarchyLevel1.filter(
      (p) => !isPersonIncludedInCurrentOrgPhase(p, roleById),
    ).length;

    // ── Reporte de integración ────────────────────────────────────────────
    const [totalActive, totalAll] = await Promise.all([
      this.persons.count({ where: { is_active: true } }),
      this.persons.count(),
    ]);

    this.log.log(
      `[OrgFase1] Roles nivel-1 (mapeo visual): [${level1Roles.map((r) => `"${r.name}"`).join(', ')}]`,
    );
    this.log.log(
      `[OrgFase1] Candidatos a root (Person+Role ILIKE, activos, orden id): ${directorCandidates.length} ` +
        `(ids: ${directorCandidates.map((p) => p.id).join(', ') || 'ninguno'})`,
    );
    this.log.log(
      `[OrgFase1] Personas activas con core.hierarchy.level=1 excluidas del árbol en esta fase ` +
        `(solo se integra el root visual por rol, no todo el nivel Core): ${excludedCoreLevel1NotVisualRoot}`,
    );
    this.log.log(
      `[OrgFase1] Personas activas en Core: ${totalActive} / ${totalAll} total. ` +
        `No integradas en esta fase: ${totalActive - directorCandidates.length}.`,
    );

    const unmappedRoles = allRoles.filter(
      (r) => resolveOrgLevelFromRoleName(r.name) === null,
    );
    this.log.log(
      `[OrgFase1] Roles sin mapear (candidatos para fases siguientes): ` +
        unmappedRoles.map((r) => `"${r.name}"(id=${r.id})`).join(' | '),
    );
    // ─────────────────────────────────────────────────────────────────────

    if (directorCandidates.length === 0) {
      throw new NotFoundException(
        'No se encontró ninguna persona activa con rol "DIRECTOR DE OPERACIONES" en Core.',
      );
    }

    if (directorCandidates.length > 1) {
      this.log.warn(
        `[OrgFase1] CONFLICTO: ${directorCandidates.length} personas activas con rol Director (ILIKE). ` +
          // Solo el id: el nombre es un dato personal innecesario en el log (fase 7.3).
          `Se seleccionó id=${directorCandidates[0].id}. ` +
          `Revisar duplicidad en Core.`,
      );
    } else {
      this.log.log(
        `[OrgFase1] Root seleccionado: id=${directorCandidates[0].id}`,
      );
    }

    const root = directorCandidates[0];
    const catalogs = await this.loadCatalogs();

    const children = await this.treeEngine.buildChildrenForPerson(
      root,
      catalogs,
      (nodePerson, nodeCatalogs, nodeChildren, directReportsCount, nodeRelation) =>
        this.buildOrgNode(
          nodePerson,
          nodeCatalogs,
          nodeChildren,
          directReportsCount,
          versionId,
          nodeRelation,
        ),
      versionId,
    );

    const node = await this.buildOrgNode(root, catalogs, children, undefined, versionId);
    return this.applyTreeVisibility(node, viewer, versionId);
  }

  // ─── GET /org-chart/team/:id ───────────────────────────────────────────────

  /**
   * Devuelve el subárbol con la persona indicada como raíz.
   * Fase 1: la persona como nodo único con children = [].
   */
  async getOrgChartSubtree(
    personId: string,
    viewer: OrgViewerContext,
    versionId: string,
  ): Promise<OrgNode> {
    // Buscamos la persona raíz del subárbol solicitado.
    const person = await this.persons.findOne({ where: { id: personId } });

    if (!person) {
      throw new NotFoundException(
        `No existe una persona con id ${personId} en Core.`,
      );
    }

    // Cargamos catálogos para enriquecer la respuesta igual que en el árbol principal.
    const catalogs = await this.loadCatalogs();

    // El engine decide automáticamente si este rol tiene hijos visuales.
    // Si no existen reglas para el rol actual, devuelve [].
    const children = await this.treeEngine.buildChildrenForPerson(
      person,
      catalogs,
      (nodePerson, nodeCatalogs, nodeChildren, directReportsCount, nodeRelation) =>
        this.buildOrgNode(
          nodePerson,
          nodeCatalogs,
          nodeChildren,
          directReportsCount,
          versionId,
          nodeRelation,
        ),
      versionId,
    );

    const node = await this.buildOrgNode(person, catalogs, children, undefined, versionId);
    return this.applyTreeVisibility(node, viewer, versionId);
  }

  async getOrgChartChildren(
    personId: string,
    viewer: OrgViewerContext,
    versionId: string,
    /**
     * Posición visual (`org_visual_relation.id`) de la que se piden hijos. Si se
     * provee y la posición tiene equipo propio, se devuelven esos hijos; si no,
     * se mantiene el comportamiento por `parent_person_id` (compatibilidad).
     */
    relationId?: string | null,
  ): Promise<OrgNode[]> {
    return this.withGooglePhotoContext(async () => {
      const person = await this.persons.findOne({ where: { id: personId } });

      if (!person) {
        throw new NotFoundException(
          `No existe una persona con id ${personId} en Core.`,
        );
      }

      const catalogs = await this.loadCatalogsCached();

      const children = await this.treeEngine.buildDirectChildrenForPerson(
        person,
        catalogs,
        (nodePerson, nodeCatalogs, nodeChildren, directReportsCount, nodeRelation) =>
          this.buildOrgNode(
            nodePerson,
            nodeCatalogs,
            nodeChildren,
            directReportsCount,
            versionId,
            nodeRelation,
          ),
        versionId,
        relationId ?? null,
      );
      return this.applyChildrenVisibility(children, viewer, versionId);
    });
  }

  /**
   * Nodo raíz del lienzo de exploración: persona activa + hijos directos (sin recursión).
   * GET /api/org-chart/node/:id
   */
  async getOrgChartNode(
    personId: string,
    viewer: OrgViewerContext,
    versionId: string,
    /**
     * Posición visual (`org_visual_relation.id`) que ocupa esta persona. Si se
     * provee, los hijos directos del nodo se resuelven para esa posición; si no,
     * comportamiento actual por `parent_person_id`.
     */
    relationId?: string | null,
  ): Promise<OrgNode> {
    const now = Date.now();
    const cacheKey = this.nodeCacheKey(versionId, personId, relationId);
    const cachedNode = this.orgChartNodeCache.get(cacheKey);

    if (cachedNode && cachedNode.expiresAt > now) {
      this.logOrgChartPerf(
        `[CacheNode] id=${personId} version=${versionId} hit`,
      );
      return this.applyTreeVisibility(cachedNode.value, viewer, versionId);
    }

    this.logOrgChartPerf(
      `[CacheNode] id=${personId} version=${versionId} miss`,
    );

    return this.withGooglePhotoContext(async () => {
      const perfTotalStart = Date.now();
      const perfId = personId;

      const perfFindPersonStart = Date.now();
      const person = await this.persons.findOne({
        where: {
          id: personId,
          is_active: true,
        },
      });
      this.logOrgChartPerf(
        `[PerfNode] id=${perfId} findPerson: ${Date.now() - perfFindPersonStart}ms`,
      );

      if (!person) {
        throw new NotFoundException(
          `No existe una persona activa con id ${personId} en Core.`,
        );
      }

      const perfLoadCatalogsStart = Date.now();
      const catalogs = await this.loadCatalogsCached();
      this.logOrgChartPerf(
        `[PerfNode] id=${perfId} loadCatalogs: ${Date.now() - perfLoadCatalogsStart}ms`,
      );

      const perfBuildDirectChildrenStart = Date.now();
      const children = await this.treeEngine.buildDirectChildrenForPerson(
        person,
        catalogs,
        (nodePerson, nodeCatalogs, nodeChildren, directReportsCount, nodeRelation) =>
          this.buildOrgNode(
            nodePerson,
            nodeCatalogs,
            nodeChildren,
            directReportsCount,
            versionId,
            nodeRelation,
          ),
        versionId,
        relationId ?? null,
      );
      this.logOrgChartPerf(
        `[PerfNode] id=${perfId} buildDirectChildren: ${Date.now() - perfBuildDirectChildrenStart}ms`,
      );

      const perfBuildOrgNodeStart = Date.now();
      const node = await this.buildOrgNode(
        person,
        catalogs,
        children,
        undefined,
        versionId,
        relationId
          ? ({ id: String(relationId) } as OrgVisualRelation)
          : undefined,
      );
      // Conserva la identidad de la posición pedida para que el frontend siga
      // solicitando hijos de ESTA posición al expandir/refrescar el lienzo.
      if (relationId) {
        node.relation_id = String(relationId);
      }
      this.logOrgChartPerf(
        `[PerfNode] id=${perfId} buildOrgNode: ${Date.now() - perfBuildOrgNodeStart}ms`,
      );

      this.logOrgChartPerf(
        `[PerfNode] id=${perfId} total: ${Date.now() - perfTotalStart}ms`,
      );

      this.pruneExpiredOrgChartNodeCache(now);
      this.orgChartNodeCache.set(cacheKey, {
        value: node,
        expiresAt: now + this.orgChartResponseCacheTtlMs,
      });

      return this.applyTreeVisibility(node, viewer, versionId);
    });
  }

  /** Raíz del organigrama sin redacción (uso interno / agregados). */
  private async fetchOrgChartRootNode(versionId: string): Promise<OrgNode> {
    const now = Date.now();
    const cacheKey = getOrgChartVersionReadPlanCacheKey(versionId);

    const cachedRoot = this.orgChartRootCache.get(cacheKey);
    if (cachedRoot && cachedRoot.expiresAt > now) {
      this.logOrgChartPerf(`[CacheRoot] version=${cacheKey} hit`);
      return cachedRoot.value;
    }

    this.logOrgChartPerf(`[CacheRoot] version=${cacheKey} miss`);

    return this.withGooglePhotoContext(async () => {
      const perfTotalStart = Date.now();

      const perfFindDirectorStart = Date.now();
      const root = await this.persons.findOne({
        where: {
          id: ORG_CHART_ROOT_PERSON_ID,
          is_active: true,
        },
      });
      this.logOrgChartPerf(
        `[PerfRoot] findDirector: ${Date.now() - perfFindDirectorStart}ms`,
      );

      if (!root) {
        throw new NotFoundException(
          `No se encontró la persona raíz del organigrama (id=${ORG_CHART_ROOT_PERSON_ID}, activa) en Core.`,
        );
      }

      const perfLoadCatalogsStart = Date.now();
      const catalogs = await this.loadCatalogsCached();
      this.logOrgChartPerf(
        `[PerfRoot] loadCatalogs: ${Date.now() - perfLoadCatalogsStart}ms`,
      );

      const perfBuildDirectChildrenStart = Date.now();
      const children = await this.treeEngine.buildDirectChildrenForPerson(
        root,
        catalogs,
        (nodePerson, nodeCatalogs, nodeChildren, directReportsCount, nodeRelation) =>
          this.buildOrgNode(
            nodePerson,
            nodeCatalogs,
            nodeChildren,
            directReportsCount,
            versionId,
            nodeRelation,
          ),
        versionId,
      );
      this.logOrgChartPerf(
        `[PerfRoot] buildDirectChildren: ${Date.now() - perfBuildDirectChildrenStart}ms`,
      );

      const perfBuildRootNodeStart = Date.now();
      const rootNode = await this.buildOrgNode(
        root,
        catalogs,
        children,
        undefined,
        versionId,
      );
      this.logOrgChartPerf(
        `[PerfRoot] buildOrgNode: ${Date.now() - perfBuildRootNodeStart}ms`,
      );

      this.logOrgChartPerf(
        `[PerfRoot] total: ${Date.now() - perfTotalStart}ms`,
      );

      this.orgChartRootCache.set(cacheKey, {
        value: rootNode,
        expiresAt: now + this.orgChartResponseCacheTtlMs,
      });

      return rootNode;
    });
  }

  async getOrgChartRoot(
    viewer: OrgViewerContext,
    versionId: string,
  ): Promise<OrgNode> {
    const rootNode = await this.fetchOrgChartRootNode(versionId);
    return this.applyTreeVisibility(rootNode, viewer, versionId);
  }

  // ─── GET /org-chart/summary/general-areas ───────────────────────────────────

  /**
   * Resumen por áreas generales: hijos directos del root visual y total de
   * personas bajo cada jerarquía (todos los descendientes vía org_visual_relation).
   *
   * `totalPeople` = personas únicas en el subárbol (sin contar al propio nodo).
   * `vacancies` cuenta solo placeholders con rol vacante en el subárbol del área (incluye el nodo área si aplica).
   */
  async getGeneralAreasSummary(
    viewer: OrgViewerContext,
    versionId: string,
  ): Promise<GeneralAreaSummaryDto[]> {
    const rootNode = await this.fetchOrgChartRootNode(versionId);
    const generalAreas = rootNode.children;

    if (generalAreas.length === 0) {
      return [];
    }

    if (viewerHasGlobalReadAccess(viewer)) {
      return Promise.all(
        generalAreas.map(async (area) => {
          const [totalPeople, vacancies] = await Promise.all([
            this.countAllDescendants(area.id, versionId),
            this.countVacanciesInSubtree(area.id, true, versionId),
          ]);
          return {
            id: area.id,
            name: area.name,
            roleName: area.role?.name ?? null,
            totalPeople,
            vacancies,
            nodeKind: 'person' as const,
          } satisfies OrgSummaryItemDto;
        }),
      );
    }

    const descendants = await this.visibility.getVisibleDescendantIds(
      viewer,
      versionId,
    );

    const summaries = await Promise.all(
      generalAreas.map(async (area) => {
        const [totalPeople, vacancies] = await Promise.all([
          this.countAllDescendants(area.id, versionId),
          this.countVacanciesInSubtree(area.id, true, versionId),
        ]);

        const item: OrgSummaryItemDto = {
          id: area.id,
          name: area.name,
          roleName: area.role?.name ?? null,
          totalPeople,
          vacancies,
          nodeKind: 'person' as const,
        };

        return redactOrgSummaryItem(
          item,
          await this.canViewerSeeFullProfile(
            viewer,
            area.id,
            versionId,
            descendants,
          ),
        );
      }),
    );

    return summaries;
  }

  // ─── GET /org-chart/summary/:personId ─────────────────────────────────────

  /**
   * Resumen jerárquico de un nodo:
   *  - general: total de descendientes del nodo actual.
   *  - areas: hijos directos que no son vacantes, con totales de su jerarquía.
   *  - vacancyItems: nivel visual 1 → todas las vacantes del subárbol; nivel 2+ → solo vacantes directas.
   *
   * `totalPeople` = personas únicas bajo el nodo (sin contar al propio nodo).
   * `vacancies` cuenta placeholders con rol vacante (descendientes; en `areas` también el hijo directo si aplica).
   */
  async getNodeSummary(
    personId: string,
    viewer: OrgViewerContext,
    versionId: string,
  ): Promise<OrgSummaryResponseDto> {
    const person = await this.persons.findOne({
      where: { id: personId, is_active: true },
    });

    if (!person) {
      throw new NotFoundException(
        `Persona ${personId} no encontrada o inactiva.`,
      );
    }

    const catalogs = await this.loadCatalogsCached();
    const role = await this.getEffectiveRole(person, catalogs, versionId);
    const viewerVisualLevel = resolveOrgLevelFromRoleName(role?.name);
    const includeSubtreeVacancies = viewerVisualLevel === 1;
    const directChildrenCte = effectiveRelationsCte('$2', '$3');

    const [totalPeople, directChildRows, subtreeVacancyRows] =
      await Promise.all([
        this.countAllDescendants(personId, versionId),
        this.dataSource.query(
          `
          WITH ${directChildrenCte.sql}
          SELECT child_person_id
          FROM effective
          WHERE parent_person_id = $1
          `,
          withOverlayQueryParams(
            [personId, versionId],
            directChildrenCte.overlayIds,
          ),
        ),
        includeSubtreeVacancies
          ? this.listVacanciesInSubtree(personId, versionId)
          : Promise.resolve([]),
      ]);

    const childIds = directChildRows.map((r) => r.child_person_id);

    let areas: OrgSummaryResponseDto['areas'] = [];
    let vacancyItems: OrgSummaryResponseDto['vacancyItems'] = [];

    if (childIds.length > 0) {
      const childPersons = await this.persons.find({
        where: childIds.map((id) => ({ id, is_active: true })),
      });

      const childMap = new Map(childPersons.map((p) => [String(p.id), p]));
      const orderedChildren = childIds
        .filter((id) => childMap.has(id))
        .map((id) => childMap.get(id)!);

      const directVacancyPeople = orderedChildren.filter((child) =>
        this.isVacancyPerson(child, catalogs),
      );
      const directTeamPeople = orderedChildren.filter(
        (child) => !this.isVacancyPerson(child, catalogs),
      );

      vacancyItems = includeSubtreeVacancies
        ? subtreeVacancyRows.map((row) => ({
            id: row.id,
            name: row.name,
            roleName: row.roleName,
            totalPeople: 0,
            vacancies: 0,
            nodeKind: 'vacancy' as const,
          }))
        : await Promise.all(
            directVacancyPeople.map(async (child) => {
              const childRole = await this.getEffectiveRole(
                child,
                catalogs,
                versionId,
              );
              return {
                id: String(child.id),
                name: child.full_name,
                roleName: childRole?.name ?? null,
                totalPeople: 0,
                vacancies: 0,
                nodeKind: 'vacancy' as const,
              };
            }),
          );

      areas = await Promise.all(
        directTeamPeople.map(async (child) => {
          const id = String(child.id);
          const childRole = await this.getEffectiveRole(
            child,
            catalogs,
            versionId,
          );
          const [childTotal, childVacancies] = await Promise.all([
            this.countAllDescendants(id, versionId),
            this.countVacanciesInSubtree(id, true, versionId),
          ]);

          return {
            id,
            name: child.full_name,
            roleName: childRole?.name ?? null,
            totalPeople: childTotal,
            vacancies: childVacancies,
            nodeKind: 'person' as const,
          };
        }),
      );
    } else if (includeSubtreeVacancies) {
      vacancyItems = subtreeVacancyRows.map((row) => ({
        id: row.id,
        name: row.name,
        roleName: row.roleName,
        totalPeople: 0,
        vacancies: 0,
        nodeKind: 'vacancy' as const,
      }));
    }

    const generalVacancies = includeSubtreeVacancies
      ? await this.countVacancyDescendants(personId, versionId)
      : vacancyItems.length;

    const generalNodeKind = this.isVacancyPerson(person, catalogs)
      ? ('vacancy' as const)
      : ('person' as const);

    const response: OrgSummaryResponseDto = {
      general: {
        id: String(person.id),
        name: person.full_name,
        roleName: role?.name ?? null,
        totalPeople,
        vacancies: generalVacancies,
        nodeKind: generalNodeKind,
      },
      areas,
      vacancyItems,
    };

    const descendants = await this.visibility.getVisibleDescendantIds(
      viewer,
      versionId,
    );
    return this.applySummaryVisibility(response, viewer, descendants);
  }

  // ─── GET /org-chart/search?q= ──────────────────────────────────────────────

  /**
   * Búsqueda ligera de personas activas por nombre, correo o documento.
   * La ruta jerárquica (`path`) es mínima (solo el propio hit) hasta integrar el árbol.
   */
  async searchOrgChart(
    query: string,
    viewer: OrgViewerContext,
    versionId: string,
  ): Promise<OrgChartSearchHit[]> {
    const term = (query ?? '').trim();
    if (term.length < 2) {
      return [];
    }

    const pattern = `%${term}%`;
    // Coordinaciones retiradas del mapa vigente: tampoco se encuentran aquí.
    const hidden = this.hiddenBranch
      ? await this.hiddenBranch.getHiddenPersonIds(versionId)
      : new Set<string>();
    const visible =
      hidden.size > 0 ? { id: Not(In([...hidden])) } : ({} as const);
    const matches = await this.persons.find({
      where: [
        { ...visible, is_active: true, full_name: ILike(pattern) },
        { ...visible, is_active: true, email: ILike(pattern) },
        { ...visible, is_active: true, edu_email: ILike(pattern) },
        { ...visible, is_active: true, document: ILike(pattern) },
      ],
      take: 20,
      order: { id: 'ASC' },
    });

    if (matches.length === 0) {
      return [];
    }

    const catalogs = await this.loadCatalogs();
    const globalRead = viewerHasGlobalReadAccess(viewer);
    const descendants = globalRead
      ? null
      : await this.visibility.getVisibleDescendantIds(viewer, versionId);

    const hits = await Promise.all(
      matches.map(async (person) => {
        const roleId = await this.getEffectiveRoleId(person, versionId);
        const role = roleId
          ? (catalogs.roleById.get(String(roleId)) ?? null)
          : null;
      const hierarchy = person.hierarchy_id
        ? (catalogs.hierarchyById.get(String(person.hierarchy_id)) ?? null)
        : null;

        const nodeKind = resolveOrgNodeKindFromPerson(person, role);

      const personId = String(person.id);
      const canView =
        globalRead ||
        personId === viewer.personId ||
        (descendants?.has(personId) ?? false);

      const hit: OrgChartSearchHit = {
        id: personId,
        document: person.document ?? '',
        name: person.full_name ?? '',
        nodeKind,
          role_id: roleId,
        role: role
          ? {
              id: String(role.id),
              name: role.name ?? '',
              description: role.description,
            }
          : null,
        hierarchy_id: person.hierarchy_id,
        hierarchy: hierarchy
          ? {
              id: String(hierarchy.id),
              name: hierarchy.name ?? '',
              description: hierarchy.description,
            }
          : null,
        area_id: person.area_id,
        school_id: person.school_id,
        program_id: person.program_id,
        email: person.email,
        edu_email: person.edu_email,
        phone: person.phone,
          path: [this.buildPathNode(person, role, hierarchy, roleId)],
      };

        // Superficie masiva: nunca emite teléfono de terceros redactados.
        return redactOrgChartSearchHit(hit, canView);
      }),
    );

    return hits;
  }

  // ─── GET /org-chart/person/:id ─────────────────────────────────────────────

  async getPersonDetail(
    id: string,
    viewer: OrgViewerContext,
    versionId: string,
  ): Promise<OrgPersonDetailResponseDto> {
    const person = await this.persons.findOne({ where: { id } });

    if (!person) {
      throw new NotFoundException(`No existe una persona con id ${id}.`);
    }

    const catalogs = await this.loadCatalogs();
    const roleId = await this.getEffectiveRoleId(person, versionId);
    const role = roleId ? (catalogs.roleById.get(String(roleId)) ?? null) : null;
    const nodeKind = resolveOrgNodeKindFromPerson(person, role);
    const photoUrl =
      nodeKind === 'vacancy' ? null : await this.resolvePhotoUrl(person);

    const canViewFullProfile = await this.visibility.canViewFullProfile(
      viewer,
      String(person.id),
      versionId,
    );

    const base: OrgPersonDetailResponseDto = {
      id: String(person.id),
      name: person.full_name ?? '',
      institutionalEmail: person.edu_email ?? null,
      canViewFullProfile,
      photoUrl,
      nodeKind,
      // Único campo privado que puede aparecer con la ficha redactada
      // (ORG_CONTACT_READ_ALL). La decisión vive en el mapper central.
      phone: resolveVisiblePhone(
        person.phone,
        canViewFullProfile,
        this.redactionOptions(viewer),
      ),
      profile: null,
    };

    if (!canViewFullProfile) {
      return base;
    }

    const hierarchy = person.hierarchy_id
      ? (catalogs.hierarchyById.get(String(person.hierarchy_id)) ?? null)
      : null;
    const area = person.area_id
      ? (catalogs.areaById.get(String(person.area_id)) ?? null)
      : null;
    const school = person.school_id
      ? (catalogs.schoolById.get(String(person.school_id)) ?? null)
      : null;
    const program = person.program_id
      ? (catalogs.programById.get(String(person.program_id)) ?? null)
      : null;
    const city = person.city_id
      ? (catalogs.cityById.get(String(person.city_id)) ?? null)
      : null;
    const campus = person.campus_id
      ? (catalogs.campusById.get(String(person.campus_id)) ?? null)
      : null;
    const region = person.region_id
      ? (catalogs.regionById.get(String(person.region_id)) ?? null)
      : null;
    const contractType = person.contract_type_id
      ? (catalogs.contractTypeById.get(String(person.contract_type_id)) ?? null)
      : null;

    const directReportsCount = await this.countDirectVisualChildren(
      String(person.id),
      versionId,
    );

    const emergency_contact =
      await this.profileService.getEmergencyContactForPerson(String(person.id));

    const profile = {
      document: person.document,
      type_document: person.type_document,
      full_name: person.full_name,
      role_id: roleId,
      role: role
        ? {
            id: String(role.id),
            name: role.name,
            description: role.description,
          }
        : null,
      hierarchy_id: person.hierarchy_id,
      hierarchy: hierarchy
        ? {
            id: String(hierarchy.id),
            name: hierarchy.name,
            description: hierarchy.description,
          }
        : null,
      area_id: person.area_id,
      area: area
        ? {
            id: String(area.id),
            name: area.name,
            description: area.description,
          }
        : null,
      school_id: person.school_id,
      school: school
        ? {
            id: String(school.id),
            name: school.name,
            description: school.description,
          }
        : null,
      program_id: person.program_id,
      program: program
        ? {
            id: String(program.id),
            name: program.name,
            description: program.description,
            school_id: program.school_id,
          }
        : null,
      contract_type_id: person.contract_type_id,
      contract_type: contractType
        ? {
            id: String(contractType.id),
            name: contractType.name,
            description: contractType.description,
          }
        : null,
      email: person.email,
      edu_email: person.edu_email,
      phone: person.phone,
      address: person.address,
      emergency_contact,
      gender: person.gender,
      marital_status: person.marital_status,
      born_date: person.born_date,
      born_city: person.born_city,
      location: {
        region: region ? { id: region.id, name: region.name } : null,
        city: city ? { id: String(city.id), name: city.name } : null,
        campus: campus ? { id: Number(campus.id), name: campus.name } : null,
      },
      hierarchy_path: [this.buildPathNode(person, role, hierarchy, roleId)],
      direct_reports_count: directReportsCount,
      direct_reports: [],
    } as OrgPersonFullProfileDto;

    return { ...base, profile };
  }

  /**
   * Overrides de cargo vigentes para `versionId`, con la MISMA precedencia que
   * el mapa (`buildOrgNode`): por arista (`relation_id`) > por persona
   * (overlay > global) > `core.person.role_id`.
   *
   * Devuelve nombres de cargo resueltos con el catálogo del mapa. Un override
   * cuyo cargo no existe en el catálogo queda como '' (el mapa lo pinta sin
   * cargo; no cae al cargo base). Solo lectura.
   *
   * - Sin `manager`: reutiliza las cachés en memoria del mapa (hasta 3 min).
   * - Con `manager`: lee la base en ese momento, sin leer ni escribir cachés,
   *   por la conexión del `manager` (así comparte la instantánea de su
   *   transacción). Lo usan los exportadores: cada descarga refleja el estado
   *   vigente, también en otra instancia de Cloud Run.
   *
   * Debe llamarse dentro de `runWithOrgChartVersionReadPlan` para que los
   * overlays del plan se apliquen (usado por los exportadores del directorio).
   */
  async getRoleNameOverridesForVersion(
    versionId: string,
    options: { manager?: EntityManager } = {},
  ): Promise<{
    byPerson: ReadonlyMap<string, string>;
    byRelation: ReadonlyMap<string, string>;
    /**
     * Nombre de cargo (mayúsculas, sin espacios extremos) → id, solo para
     * nombres ÚNICOS del catálogo ya leído (sin consulta adicional). Permite
     * a la agrupación funcional del PDF conocer el id del cargo efectivo.
     */
    roleIdByName: ReadonlyMap<string, string>;
  }> {
    const { manager } = options;
    // Con manager, consultas en serie: una transacción usa una sola conexión.
    const [roleById, personOverrides, relationOverrides] = manager
      ? [
          this.buildMapById(
            await manager.getRepository(Role).find({ order: { id: 'ASC' } }),
          ),
          await this.readRoleOverrideMap(
            manager.getRepository(OrgChartPersonOverride),
            versionId,
          ),
          await this.readRelationOverrideMap(
            manager.getRepository(OrgVisualRelationOverride),
            versionId,
          ),
        ]
      : await Promise.all([
          this.loadCatalogsCached().then((catalogs) => catalogs.roleById),
          this.getRoleOverrideMap(versionId),
          this.getRelationOverrideMap(versionId),
        ]);
    const roleName = (roleId: string): string =>
      roleById.get(String(roleId))?.name ?? '';

    const byPerson = new Map<string, string>();
    for (const [personId, roleId] of personOverrides) {
      byPerson.set(personId, roleName(roleId));
    }
    const byRelation = new Map<string, string>();
    for (const [relationId, data] of relationOverrides) {
      if (data.roleIdOverride) {
        byRelation.set(relationId, roleName(data.roleIdOverride));
      }
    }
    const roleIdByName = new Map<string, string>();
    const repetidos = new Set<string>();
    for (const [id, role] of roleById) {
      const clave = String(role?.name ?? '')
        .trim()
        .toUpperCase();
      if (!clave) continue;
      if (roleIdByName.has(clave)) repetidos.add(clave);
      else roleIdByName.set(clave, String(id));
    }
    repetidos.forEach((clave) => roleIdByName.delete(clave));
    return { byPerson, byRelation, roleIdByName };
  }

  // ─── Private helpers ──────────────────────────────────────────────────────

  private async getRoleOverrideMap(
    versionId: string,
  ): Promise<Map<string, string>> {
    const now = Date.now();
    const cacheKey = getOrgChartVersionReadPlanCacheKey(versionId);
    const cached = this.roleOverrideCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }

    const value = await this.readRoleOverrideMap(
      this.personOverrides,
      versionId,
    );
    this.roleOverrideCache.set(cacheKey, {
      value,
      expiresAt: now + this.orgChartResponseCacheTtlMs,
    });
    return value;
  }

  /** person_id → role_id del override por persona (overlay > global). Sin caché. */
  private async readRoleOverrideMap(
    repository: Repository<OrgChartPersonOverride>,
    versionId: string,
  ): Promise<Map<string, string>> {
    const overlayIds = getOrgChartOverlayVersionIds();
    const versionIds = [versionId, ...overlayIds];
    const rows = await repository.find({
      where: versionIds.map((id) => ({ version_id: id })),
    });
    const overlayVersionSet = new Set(overlayIds);
    const value = new Map<string, string>();
    for (const row of rows) {
      if (!row.role_id_override) continue;
      if (overlayVersionSet.has(String(row.version_id))) continue;
      value.set(String(row.person_id), String(row.role_id_override));
    }
    for (const row of rows) {
      if (!row.role_id_override) continue;
      if (!overlayVersionSet.has(String(row.version_id))) continue;
      value.set(String(row.person_id), String(row.role_id_override));
    }
    return value;
  }

  private async getEffectiveRoleId(
    person: Person,
    versionId: string,
  ): Promise<string | null> {
    const overrides = await this.getRoleOverrideMap(versionId);
    return overrides.get(String(person.id)) ?? person.role_id ?? null;
  }

  /**
   * Mapa por versión: relation_id → override activo (rol y asignación).
   * Solo incluye overrides con is_active = true para la versión dada.
   */
  private async getRelationOverrideMap(
    versionId: string,
  ): Promise<Map<string, RelationOverrideData>> {
    const now = Date.now();
    const cacheKey = getOrgChartVersionReadPlanCacheKey(versionId);
    const cached = this.relationOverrideCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }

    const value = await this.readRelationOverrideMap(
      this.relationOverrides,
      versionId,
    );
    this.relationOverrideCache.set(cacheKey, {
      value,
      expiresAt: now + this.orgChartResponseCacheTtlMs,
    });
    return value;
  }

  /** relation_id → override activo de la versión y sus overlays. Sin caché. */
  private async readRelationOverrideMap(
    repository: Repository<OrgVisualRelationOverride>,
    versionId: string,
  ): Promise<Map<string, RelationOverrideData>> {
    const overlayIds = getOrgChartOverlayVersionIds();
    const versionIds = [versionId, ...overlayIds];
    const rows = await repository.find({
      where: versionIds.map((id) => ({ version_id: id, is_active: true })),
    });
    const value = new Map<string, RelationOverrideData>();
    for (const row of rows) {
      value.set(String(row.relation_id), {
        roleIdOverride: row.role_id_override
          ? String(row.role_id_override)
          : null,
        assignmentStatus: row.assignment_status ?? null,
        assignmentLabel: row.assignment_label ?? null,
      });
    }
    return value;
  }

  private async getRelationOverride(
    versionId: string,
    relationId: string,
  ): Promise<RelationOverrideData | null> {
    const map = await this.getRelationOverrideMap(versionId);
    return map.get(relationId) ?? null;
  }

  private async getEffectiveRole(
    person: Person,
    catalogs: OrgCatalogs,
    versionId: string,
  ): Promise<Role | null> {
    const roleId = await this.getEffectiveRoleId(person, versionId);
    return roleId ? (catalogs.roleById.get(String(roleId)) ?? null) : null;
  }

  private logOrgChartPerf(message: string): void {
    if (this.enableOrgChartPerfLogs) {
      this.log.log(message);
    }
  }

  /**
   * Hijos directos activos en `organigrama.org_visual_relation` (para ficha y acciones).
   */
  private async countDirectVisualChildren(
    personId: string,
    versionId: string,
  ): Promise<number> {
    const source = visualRelationSqlSource('r', '$2', '$3');
    const result = await this.dataSource.query(
      `
      SELECT COUNT(DISTINCT r.child_person_id)::int AS total
      FROM ${source.from}
      INNER JOIN core.person p
        ON p.id = r.child_person_id
        AND p.is_active = true
      WHERE ${source.versionPredicate}
        AND r.parent_person_id = $1
        AND r.is_active = true;
      `,
      withOverlayQueryParams([personId, versionId], source.overlayIds),
    );

    return Number(result?.[0]?.total ?? 0);
  }

  /**
   * Cuenta personas únicas descendientes activas bajo `personId` en el grafo visual.
   * Usa UNION (no UNION ALL) en el CTE recursivo para no inflar por multi-padre.
   */
  private async countAllDescendants(
    personId: string,
    versionId: string,
  ): Promise<number> {
    const cte = effectiveRelationsCte('$2', '$3');
    const result = await this.dataSource.query(
      `
      WITH RECURSIVE ${cte.sql},
      descendants AS (
        SELECT
          r.child_person_id AS person_id
        FROM effective r
        INNER JOIN core.person p
          ON p.id = r.child_person_id
          AND p.is_active = true
        WHERE r.parent_person_id = $1

        UNION

        SELECT
          r.child_person_id AS person_id
        FROM effective r
        INNER JOIN descendants d
          ON r.parent_person_id = d.person_id
        INNER JOIN core.person p
          ON p.id = r.child_person_id
          AND p.is_active = true
      )
      SELECT COUNT(*)::int AS total
      FROM descendants;
      `,
      withOverlayQueryParams([personId, versionId], cte.overlayIds),
    );

    return Number(result?.[0]?.total ?? 0);
  }

  /**
   * Placeholders con rol vacante entre los descendientes activos (sin incluir a `personId`).
   */
  private async countVacancyDescendants(
    personId: string,
    versionId: string,
  ): Promise<number> {
    return this.countVacanciesInSubtree(personId, false, versionId);
  }

  /**
   * Cuenta vacantes en el subárbol visual bajo `rootPersonId`.
   * Con `includeRoot`, el propio nodo cuenta si su rol es vacante.
   */
  private async countVacanciesInSubtree(
    rootPersonId: string,
    includeRoot: boolean,
    versionId: string,
  ): Promise<number> {
    const cte = effectiveRelationsCte('$3', '$4');
    if (includeRoot) {
      const result = await this.dataSource.query(
        `
        WITH RECURSIVE ${cte.sql},
        subtree AS (
          SELECT $1::bigint AS person_id

          UNION

          SELECT
            r.child_person_id
          FROM effective r
          INNER JOIN subtree s
            ON r.parent_person_id = s.person_id
          INNER JOIN core.person p
            ON p.id = r.child_person_id
            AND p.is_active = true
        )
        SELECT COUNT(DISTINCT s.person_id)::int AS total
        FROM subtree s
        INNER JOIN core.person p
          ON p.id = s.person_id
          AND p.is_active = true
        LEFT JOIN core.role ro
          ON ro.id = p.role_id
        WHERE ${VACANCY_PERSON_SQL_WHERE};
        `,
        withOverlayQueryParams(
          [rootPersonId, VACANCY_ROLE_NAMES_NORMALIZED, versionId],
          cte.overlayIds,
        ),
      );
      return Number(result?.[0]?.total ?? 0);
    }

    const result = await this.dataSource.query(
      `
      WITH RECURSIVE ${cte.sql},
      descendants AS (
        SELECT
          r.child_person_id AS person_id
        FROM effective r
        INNER JOIN core.person p
          ON p.id = r.child_person_id
          AND p.is_active = true
        WHERE r.parent_person_id = $1

        UNION

        SELECT
          r.child_person_id AS person_id
        FROM effective r
        INNER JOIN descendants d
          ON r.parent_person_id = d.person_id
        INNER JOIN core.person p
          ON p.id = r.child_person_id
          AND p.is_active = true
      )
      SELECT COUNT(DISTINCT d.person_id)::int AS total
      FROM descendants d
      INNER JOIN core.person p
        ON p.id = d.person_id
        AND p.is_active = true
      LEFT JOIN core.role ro
        ON ro.id = p.role_id
      WHERE ${VACANCY_PERSON_SQL_WHERE};
      `,
      withOverlayQueryParams(
        [rootPersonId, VACANCY_ROLE_NAMES_NORMALIZED, versionId],
        cte.overlayIds,
      ),
    );

    return Number(result?.[0]?.total ?? 0);
  }

  /**
   * Placeholders de vacante bajo `rootPersonId` (descendientes activos, sin el propio nodo).
   */
  private async listVacanciesInSubtree(
    rootPersonId: string,
    versionId: string,
  ): Promise<{ id: string; name: string; roleName: string | null }[]> {
    const cte = effectiveRelationsCte('$3', '$4');
    const result = await this.dataSource.query<
      { id: string; name: string; role_name: string | null }[]
    >(
      `
      WITH RECURSIVE ${cte.sql},
      descendants AS (
        SELECT
          r.child_person_id AS person_id
        FROM effective r
        INNER JOIN core.person p
          ON p.id = r.child_person_id
          AND p.is_active = true
        WHERE r.parent_person_id = $1

        UNION

        SELECT
          r.child_person_id AS person_id
        FROM effective r
        INNER JOIN descendants d
          ON r.parent_person_id = d.person_id
        INNER JOIN core.person p
          ON p.id = r.child_person_id
          AND p.is_active = true
      )
      SELECT DISTINCT ON (p.id)
        p.id::text AS id,
        p.full_name AS name,
        ro.name AS role_name
      FROM descendants d
      INNER JOIN core.person p
        ON p.id = d.person_id
        AND p.is_active = true
      LEFT JOIN core.role ro
        ON ro.id = p.role_id
      WHERE ${VACANCY_PERSON_SQL_WHERE}
      ORDER BY p.id, p.full_name ASC;
      `,
      withOverlayQueryParams(
        [rootPersonId, VACANCY_ROLE_NAMES_NORMALIZED, versionId],
        cte.overlayIds,
      ),
    );

    return (result ?? []).map((row) => ({
      id: String(row.id),
      name: row.name ?? '',
      roleName: row.role_name ?? null,
    }));
  }

  private isVacancyPerson(person: Person, catalogs: OrgCatalogs): boolean {
    return detectVacancyPerson(person, catalogs.roleById);
  }

  /** Tras persistir foto de perfil: el JSON cacheado puede omitir `photoUrl`. */
  clearResponseCaches(): void {
    this.orgChartRootCache.clear();
    this.orgChartNodeCache.clear();
    this.roleOverrideCache.clear();
    this.relationOverrideCache.clear();
  }

  private async withGooglePhotoContext<T>(fn: () => Promise<T>): Promise<T> {
    const [ids, directStates] = await Promise.all([
      this.profilePhotoLookup.findAllGooglePhotoPersonIds(),
      this.profilePhotoLookup.findAllDirectPhotoStates(),
    ]);
    this.googlePhotoPersonIds = new Set(ids);

    const directMap = new Map<string, string>();
    const publicBaseUrl = getPublicAssetBaseUrl();
    for (const state of directStates) {
      if (isBundledProfilePhotoPath(state.url)) {
        continue;
      }
      const resolved = resolvePublicPhotoUrl(state.url, {
        personId: state.personId,
        source: state.source,
        publicBaseUrl,
        logger: this.log,
      });
      if (resolved) {
        directMap.set(state.personId, resolved);
      }
    }
    this.directPhotoUrlByPersonId = directMap;

    try {
      return await fn();
    } finally {
      this.googlePhotoPersonIds = null;
      this.directPhotoUrlByPersonId = null;
    }
  }

  private pruneExpiredOrgChartNodeCache(now: number): void {
    for (const [key, entry] of this.orgChartNodeCache.entries()) {
      if (entry.expiresAt <= now) {
        this.orgChartNodeCache.delete(key);
      }
    }
  }

  private async loadCatalogsCached(): Promise<OrgCatalogs> {
    const now = Date.now();

    if (this.catalogsCache && this.catalogsCache.expiresAt > now) {
      return this.catalogsCache.value;
    }

    const value = await this.loadCatalogs();

    this.catalogsCache = {
      value,
      expiresAt: now + this.catalogsCacheTtlMs,
    };

    return value;
  }

  private async loadCatalogs(): Promise<OrgCatalogs> {
    const [
      roles,
      hierarchies,
      areas,
      schools,
      programs,
      cities,
      campuses,
      contractTypes,
      regions,
    ] = await Promise.all([
      this.roles.find({ order: { id: 'ASC' } }),
      this.hierarchies.find({ order: { id: 'ASC' } }),
      this.areas.find({ order: { id: 'ASC' } }),
      this.schools.find({ order: { id: 'ASC' } }),
      this.programs.find({ order: { id: 'ASC' } }),
      this.cities.find({ order: { id: 'ASC' } }),
      this.campuses.find({ order: { id: 'ASC' } }),
      this.contractTypes.find({ order: { id: 'ASC' } }),
      this.regions.find({ order: { id: 'ASC' } }),
    ]);

    return {
      roleById: this.buildMapById(roles),
      hierarchyById: this.buildMapById(hierarchies),
      areaById: this.buildMapById(areas),
      schoolById: this.buildMapById(schools),
      programById: this.buildMapById(programs),
      cityById: this.buildMapById(cities),
      campusById: this.buildMapById(campuses),
      contractTypeById: this.buildMapById(contractTypes),
      regionById: this.buildMapById(regions),
    };
  }

  private async buildOrgNode(
    person: Person,
    catalogs: OrgCatalogs,
    children: OrgNode[],
    directReportsCount?: number,
    versionId?: string,
    relation?: OrgVisualRelation,
  ): Promise<OrgNode> {
    // Rol base: override por persona/versión si existe, si no core.person.role_id.
    let roleId = versionId
      ? await this.getEffectiveRoleId(person, versionId)
      : (person.role_id ?? null);

    // Sin override de relación, la asignación es null (DTO por defecto).
    let assignmentStatus: string | null = null;
    let assignmentLabel: string | null = null;

    // El override POR RELACIÓN tiene prioridad sobre el rol base para esta
    // posición específica. No modifica core.person ni el override por persona.
    if (versionId && relation) {
      const relOverride = await this.getRelationOverride(
        versionId,
        String(relation.id),
      );
      if (relOverride) {
        if (relOverride.roleIdOverride) {
          roleId = relOverride.roleIdOverride;
        }
        assignmentStatus = relOverride.assignmentStatus;
        assignmentLabel = relOverride.assignmentLabel;
      }
    }

    const role = roleId ? (catalogs.roleById.get(String(roleId)) ?? null) : null;
    const hierarchy = person.hierarchy_id
      ? (catalogs.hierarchyById.get(String(person.hierarchy_id)) ?? null)
      : null;
    const area = person.area_id
      ? (catalogs.areaById.get(String(person.area_id)) ?? null)
      : null;
    const school = person.school_id
      ? (catalogs.schoolById.get(String(person.school_id)) ?? null)
      : null;
    const program = person.program_id
      ? (catalogs.programById.get(String(person.program_id)) ?? null)
      : null;
    const city = person.city_id
      ? (catalogs.cityById.get(String(person.city_id)) ?? null)
      : null;
    const campus = person.campus_id
      ? (catalogs.campusById.get(String(person.campus_id)) ?? null)
      : null;
    const contractType = person.contract_type_id
      ? (catalogs.contractTypeById.get(String(person.contract_type_id)) ?? null)
      : null;
    const region = person.region_id
      ? (catalogs.regionById.get(String(person.region_id)) ?? null)
      : null;

    const nodeKind = resolveOrgNodeKindFromPerson(person, role);

    return {
      id: String(person.id),
      document: person.document ?? '',
      name: person.full_name ?? '',
      nodeKind,
      role_id: roleId,
      role: role
        ? {
            id: String(role.id),
            name: role.name ?? '',
            description: role.description,
          }
        : null,
      relation_id: relation ? String(relation.id) : null,
      parent_person_id: relation ? String(relation.parent_person_id) : null,
      assignment_status: assignmentStatus,
      assignment_label: assignmentLabel,
      current_workforce_event: null,
      current_workforce_event_count: 0,
      // Se adjunta después, junto con las novedades (OrgChartSecondInCommandService).
      second_in_command_scopes: [],
      hierarchy_id: person.hierarchy_id,
      hierarchy: hierarchy
        ? {
            id: String(hierarchy.id),
            name: hierarchy.name ?? '',
            description: hierarchy.description,
          }
        : null,
      area_id: person.area_id,
      area: area
        ? {
            id: String(area.id),
            name: area.name ?? '',
            description: area.description,
          }
        : null,
      school_id: person.school_id,
      school: school
        ? {
            id: String(school.id),
            name: school.name ?? '',
            description: school.description,
          }
        : null,
      program_id: person.program_id,
      program: program
        ? {
            id: String(program.id),
            name: program.name ?? '',
            description: program.description,
            school_id: program.school_id,
          }
        : null,
      city: city ? { id: String(city.id), name: city.name ?? '' } : null,
      campus: campus
        ? { id: Number(campus.id), name: campus.name ?? '' }
        : null,
      contract_type: contractType
        ? {
            id: String(contractType.id),
            name: contractType.name ?? '',
            description: contractType.description,
          }
        : null,
      region_id: person.region_id ?? null,
      location: {
        region: region ? { id: region.id, name: region.name } : null,
        city: city ? { id: String(city.id), name: city.name ?? '' } : null,
        campus: campus
          ? { id: Number(campus.id), name: campus.name ?? '' }
          : null,
      },
      email: person.email,
      edu_email: person.edu_email,
      phone: person.phone,
      direct_reports_count: directReportsCount ?? children.length,
      children,
      photoUrl:
        nodeKind === 'vacancy' ? null : await this.resolvePhotoUrl(person),
    };
  }

  /**
   * URL de foto: disco local vía proxy, upload público, o Google/Workspace vía proxy.
   */
  private async resolvePhotoUrl(person: Person): Promise<string | null> {
    if (!isOrgChartPhotosEnabled()) {
      return this.photoUrlBuilder.buildLegacyDirectPhotoUrl(person);
    }

    const personId = String(person.id);

    // 1) Foto en disco (`public/profile-photos/{id}.*`): siempre proxy.
    // Evita devolver URLs de localhost persistidas en BD, que en Cloud Run
    // el navegador no puede cargar.
    if (this.photoUrlBuilder.hasLocalDiskPhoto(personId)) {
      return `${getApiPublicBaseUrl()}/api/org-chart/photos/${person.id}`;
    }

    // 2) Foto directa (no-Google, p. ej. 'upload' en CDN): URL pública absoluta
    // resuelta (nunca loopback ni `public/profile-photos/{id}.*` empaquetado).
    // Las rutas empaquetadas solo se exponen si el archivo existe (paso 1);
    // si no, devolverlas provoca <img> rotos.
    const directUrl =
      this.directPhotoUrlByPersonId !== null
        ? (this.directPhotoUrlByPersonId.get(personId) ?? null)
        : await this.resolveDirectPhotoUrl(personId);
    if (directUrl) {
      return directUrl;
    }

    // 3) Foto Google persistida / mock root / Workspace: se expone vía proxy.
    const hasPersisted =
      this.googlePhotoPersonIds?.has(personId) ??
      (await this.profilePhotoLookup.hasPersistedGooglePhoto(personId));

    if (this.photoUrlBuilder.shouldExposeProxyUrl(person, hasPersisted)) {
      return `${getApiPublicBaseUrl()}/api/org-chart/photos/${person.id}`;
    }

    return null;
  }

  /** Resuelve la URL pública absoluta de una foto directa (no-Google). */
  private async resolveDirectPhotoUrl(
    personId: string,
  ): Promise<string | null> {
    const state = await this.profilePhotoLookup.findDirectPhotoState(personId);
    if (!state) {
      return null;
    }

    if (isBundledProfilePhotoPath(state.profile_photo_url)) {
      return null;
    }

    return resolvePublicPhotoUrl(state.profile_photo_url, {
      personId,
      source: state.profile_photo_source,
      publicBaseUrl: getPublicAssetBaseUrl(),
      logger: this.log,
    });
  }

  private buildPathNode(
    person: Person,
    role: Role | null,
    hierarchy: Hierarchy | null,
    roleId?: string | null,
  ): {
    id: string;
    name: string;
    role_id: string | null;
    role: OrgNodeRole | null;
    hierarchy_id: string | null;
    hierarchy: OrgNodeHierarchy | null;
  } {
    return {
      id: String(person.id),
      name: person.full_name ?? '',
      role_id: roleId ?? person.role_id,
      role: role
        ? {
            id: String(role.id),
            name: role.name ?? '',
            description: role.description,
          }
        : null,
      hierarchy_id: person.hierarchy_id,
      hierarchy: hierarchy
        ? {
            id: String(hierarchy.id),
            name: hierarchy.name ?? '',
            description: hierarchy.description,
          }
        : null,
    };
  }

  private buildMapById<T extends { id: string | number }>(
    rows: T[],
  ): Map<string, T> {
    const map = new Map<string, T>();
    for (const row of rows) {
      map.set(String(row.id), row);
    }
    return map;
  }
}
