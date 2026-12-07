import { Injectable } from '@nestjs/common';
import { SPECIALTY_BY_CODE } from '../../mc-pipeline/catalog/specialties-visual-education';
import {
  CompetencyPeopleSearchService,
  type SearchableProfile,
} from '../competency-people-search.service';
import type { CompetencyPeopleSearchQueryDto } from '../dto/competency-people-search.response.dto';
import type {
  CompetencyTreeLabelDto,
  CompetencyTreePersonDto,
  CompetencyTreeSearchResponseDto,
  CompetencyTreeSkillCatalogResponseDto,
  CompetencyTreeSkillOptionDto,
  CompetencyTreeSkillRefDto,
  CompetencyTreeWarningDto,
} from '../dto/competency-tree-search.response.dto';
import { OrgChartPersonLocationService } from '../locations/org-chart-person-location.service';
import { getOrgChartVersionReadPlanCacheKey } from '../org-chart-version-read-plan';
import type { OrgViewerContext } from '../org-viewer-context';
import { viewerHasGlobalReadAccess } from '../org-viewer-context';
import { ORG_CHART_ROOT_PERSON_ID } from '../photos/photo.config';
import {
  FIELD_BY_CODE,
  MAX_TREE_SKILLS,
  SKILL_OPTIONS_DEFAULT,
  SKILL_OPTIONS_MAX,
  TREE_PAGE_SIZE_DEFAULT,
  TREE_PAGE_SIZE_MAX,
  buildSkillKey,
  canonicalizeContextFilter,
  catalogAcceptsContext,
  cleanNameQuery,
  compareCoordinationRefs,
  compareNames,
  computeBranchCounts,
  computeCoordinationCounts,
  groupSkillsByContext,
  nameMatches,
  normalizeSearchText,
  parseSkillKey,
  readSkillKeyValues,
  toCoordinationRef,
  toPositiveInteger,
  type LocatedMatch,
  type SkillIdentity,
} from './competency-tree-search.rules';
import {
  describeSkillQuery,
  indexSkillDocument,
  parseSkillQuery,
  scoreSkillDocument,
} from './competency-tree-skill-search';

export type CompetencyTreeSearchInput = {
  skills?: string | string[] | null;
  domain?: string | null;
  specialty?: string | null;
  q?: string | null;
  page?: string | number | null;
  pageSize?: string | number | null;
};

export type CompetencyTreeSkillCatalogInput = {
  q?: string | null;
  domain?: string | null;
  specialty?: string | null;
  limit?: string | number | null;
};

/** Una skill contextual del universo autorizado, con quién la tiene. */
type CatalogEntry = SkillIdentity & {
  key: string;
  names: string[];
  people: Set<string>;
};

type ProfilesCacheEntry = {
  value: Promise<SearchableProfile[]>;
  expiresAt: number;
};

/**
 * Corta: el autocompletado y la búsqueda se piden seguidos y cada lectura del
 * universo trae todas las presentaciones MC1 autorizadas. Por viewer y plan,
 * así que nunca se comparte entre usuarios con distinto alcance.
 */
const PROFILES_TTL_MS = 15 * 1000;
const PROFILES_CACHE_MAX = 200;

/**
 * Búsqueda de skills sobre el árbol (fase 2).
 *
 * - Universo y matching: `CompetencyPeopleSearchService` (el del explorador).
 * - Posiciones: índice de la fase 1 (`OrgChartPersonLocationService`), una
 *   lectura por petición, sin consultas por persona.
 * - Orden obligatorio, igual que el explorador: AUTH → MATCH → CONTEOS → LISTA.
 */
@Injectable()
export class CompetencyTreeSearchService {
  private readonly profilesCache = new Map<string, ProfilesCacheEntry>();

  constructor(
    private readonly engine: CompetencyPeopleSearchService,
    private readonly locations: OrgChartPersonLocationService,
  ) {}

  async search(
    viewer: OrgViewerContext,
    versionId: string,
    input: CompetencyTreeSearchInput,
  ): Promise<CompetencyTreeSearchResponseDto> {
    const context = canonicalizeContextFilter(input.domain, input.specialty);
    const warnings: CompetencyTreeWarningDto[] = [...context.warnings];
    const q = cleanNameQuery(input.q);
    const pageSize = Math.min(
      toPositiveInteger(input.pageSize, TREE_PAGE_SIZE_DEFAULT),
      TREE_PAGE_SIZE_MAX,
    );
    const page = toPositiveInteger(input.page, 1);

    const rawKeys = readSkillKeyValues(input.skills);
    const hasCriteria = rawKeys.length > 0 || context.domainCode !== null;

    const empty = (
      skillKeys: string[],
      skills: CompetencyTreeSkillRefDto[],
      universe: number,
    ): CompetencyTreeSearchResponseDto => ({
      query: {
        skillKeys,
        domainCode: context.domainCode,
        specialtyCode: context.specialtyCode,
        q,
      },
      selectedCriteria: {
        domain: this.domainLabel(context.domainCode),
        specialty: this.specialtyLabel(context.specialtyCode),
        skills,
      },
      warnings,
      active: false,
      rootPersonId: ORG_CHART_ROOT_PERSON_ID,
      authorizedUniverseTotal: universe,
      total: 0,
      locatedTotal: 0,
      unlocatedTotal: 0,
      matches: [],
      branches: {},
      coordinations: [],
      people: [],
      pagination: { page: 1, pageSize, totalPages: 0 },
    });

    // Sin criterios de competencias no se lee MC1: la búsqueda por nombre
    // sigue siendo la del buscador de personas.
    if (!hasCriteria) return empty([], [], 0);

    // 1. AUTH: universo autorizado del explorador.
    const profiles = await this.getProfiles(viewer, versionId);
    const catalog = this.buildCatalog(profiles);

    // 2. Claves de skill: exactas y existentes en el universo autorizado.
    const selected: CatalogEntry[] = [];
    for (const [i, raw] of rawKeys.entries()) {
      if (i >= MAX_TREE_SKILLS) {
        warnings.push({ code: 'TOO_MANY_SKILLS', value: raw });
        continue;
      }
      const identity = parseSkillKey(raw);
      if (!identity || !catalogAcceptsContext(identity)) {
        warnings.push({ code: 'SKILL_KEY_INVALID', value: raw });
        continue;
      }
      const entry = catalog.get(buildSkillKey(identity));
      if (!entry) {
        // Misma regla que el explorador: no revela si existe fuera de U0.
        warnings.push({ code: 'SKILL_INVALID', value: raw });
        continue;
      }
      if (!selected.includes(entry)) selected.push(entry);
    }
    const skillRefs = selected.map((entry) => this.toSkillRef(entry));
    const skillKeys = skillRefs.map((ref) => ref.key);

    const queries: CompetencyPeopleSearchQueryDto[] =
      groupSkillsByContext(selected);
    if (context.domainCode) {
      queries.push({
        domainCode: context.domainCode,
        specialtyCode: context.specialtyCode,
        skillCodes: [],
      });
    }
    if (queries.length === 0)
      return empty(skillKeys, skillRefs, profiles.length);

    // 3. MATCH: cada contexto es una consulta del explorador; AND entre ellos.
    const matched = profiles.filter(
      (profile) =>
        queries.every(
          (query) => this.engine.findMatchingFields(profile, query).length > 0,
        ) && nameMatches(profile.displayName, q),
    );

    // 4. Posiciones con una sola lectura del índice de la fase 1.
    const locatedById = await this.locations.locatePeople(
      matched.map((profile) => profile.personId),
      versionId,
    );
    const located: LocatedMatch[] = matched.map((profile) => ({
      personId: profile.personId,
      locations: locatedById.get(profile.personId)?.locations ?? [],
    }));

    // 5. CONTEOS.
    const branches = computeBranchCounts(located);
    const coordinations = computeCoordinationCounts(located);
    const matches = located
      .filter((match) => match.locations.length > 0)
      .map((match) => ({
        personId: match.personId,
        nodeKeys: match.locations.map((location) => location.nodeKey),
      }));

    // 6. LISTA: por coordinación y nombre, paginada.
    const matchedSkills = skillRefs.map((ref) => ({
      key: ref.key,
      label: ref.skill.label,
    }));
    const people: CompetencyTreePersonDto[] = matched
      .map((profile) => {
        const entry = locatedById.get(profile.personId);
        const locations = entry?.locations ?? [];
        return {
          personId: profile.personId,
          displayName: profile.displayName,
          jobTitle: profile.jobTitle,
          matchedSkills,
          group: toCoordinationRef(locations[0] ?? null),
          locations: locations.map((location) => ({
            nodeKey: location.nodeKey,
            depth: location.depth,
            bossName:
              location.path.length > 1
                ? location.path[location.path.length - 2].name || null
                : null,
            path: location.path,
            coordination: toCoordinationRef(location),
          })),
          locationsTruncated: entry?.truncated ?? false,
        };
      })
      .sort(
        (left, right) =>
          compareCoordinationRefs(left.group, right.group) ||
          compareNames(left.displayName, right.displayName) ||
          compareNames(left.personId, right.personId),
      );

    const totalPages =
      people.length === 0 ? 0 : Math.ceil(people.length / pageSize);
    const safePage = totalPages === 0 ? 1 : Math.min(page, totalPages);
    const offset = (safePage - 1) * pageSize;

    return {
      ...empty(skillKeys, skillRefs, profiles.length),
      active: true,
      total: people.length,
      locatedTotal: matches.length,
      unlocatedTotal: people.length - matches.length,
      matches,
      branches,
      coordinations,
      people: people.slice(offset, offset + pageSize),
      pagination: { page: safePage, pageSize, totalPages },
    };
  }

  /**
   * Autocompletado de skills de TODAS las especialidades del universo
   * autorizado, sin exigir dominio. Cada opción es una identidad exacta; un
   * mismo nombre en otra especialidad es otra opción (`ambiguousLabel`).
   */
  async skillCatalog(
    viewer: OrgViewerContext,
    versionId: string,
    input: CompetencyTreeSkillCatalogInput,
  ): Promise<CompetencyTreeSkillCatalogResponseDto> {
    const context = canonicalizeContextFilter(input.domain, input.specialty);
    const rawQ = String(input.q ?? '')
      .trim()
      .slice(0, 120);
    const query = parseSkillQuery(rawQ);
    const limit = Math.min(
      toPositiveInteger(input.limit, SKILL_OPTIONS_DEFAULT),
      SKILL_OPTIONS_MAX,
    );

    const profiles = await this.getProfiles(viewer, versionId);
    const catalog = this.buildCatalog(profiles);

    const domainPeople = new Map<string, Set<string>>();
    const specialtyPeople = new Map<string, Set<string>>();
    // Dominios y especialidades (con o sin skills) son filtros válidos.
    for (const profile of profiles) {
      for (const field of this.engine.usableFields(profile)) {
        this.addAll(domainPeople, field.code, [profile.personId]);
        if (context.domainCode && field.code !== context.domainCode) continue;
        for (const specialty of this.engine.usableSpecialties(field)) {
          this.addAll(specialtyPeople, `${field.code}|${specialty.code}`, [
            profile.personId,
          ]);
        }
      }
    }

    const labelContexts = new Map<string, Set<string>>();
    const options: Array<{
      option: CompetencyTreeSkillOptionDto;
      names: string[];
    }> = [];
    for (const entry of catalog.values()) {
      const ref = this.toSkillRef(entry);
      const normalized = normalizeSearchText(ref.skill.label);
      const contexts = labelContexts.get(normalized) ?? new Set<string>();
      contexts.add(`${entry.domainCode}|${entry.specialtyCode}`);
      labelContexts.set(normalized, contexts);
      options.push({
        option: {
          ...ref,
          count: entry.people.size,
          ambiguousLabel: false,
          match: [],
        },
        names: entry.names,
      });
    }
    for (const { option } of options) {
      option.ambiguousLabel =
        (labelContexts.get(normalizeSearchText(option.skill.label))?.size ??
          0) > 1;
    }

    // Comparación por términos, en nombre, código, especialidad y dominio,
    // con el léxico (`competency-tree-skill-search.ts`).
    const filtered = options
      .filter(
        ({ option }) =>
          (!context.domainCode || option.domain.code === context.domainCode) &&
          (!context.specialtyCode ||
            option.specialty.code === context.specialtyCode),
      )
      .map(({ option, names }) => {
        const result = scoreSkillDocument(
          indexSkillDocument({
            label: option.skill.label,
            names,
            skillCode: option.skill.code,
            specialty: option.specialty,
            domain: option.domain,
          }),
          query,
        );
        if (!result) return null;
        option.match = result.matches;
        return { option, score: result.score };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort(
        (left, right) =>
          right.score - left.score ||
          right.option.count - left.option.count ||
          compareNames(left.option.skill.label, right.option.skill.label) ||
          compareNames(left.option.key, right.option.key),
      );

    const toFacet = (map: Map<string, Set<string>>) => [...map.entries()];
    return {
      query: {
        q: rawQ || null,
        domainCode: context.domainCode,
        specialtyCode: context.specialtyCode,
        terms: describeSkillQuery(query),
        lexiconVersion: query.lexiconVersion,
      },
      authorizedUniverseTotal: profiles.length,
      domains: toFacet(domainPeople)
        .map(([code, people]) => ({
          ...(this.domainLabel(code) as CompetencyTreeLabelDto),
          count: people.size,
        }))
        .sort((a, b) => b.count - a.count || compareNames(a.label, b.label)),
      specialties: toFacet(specialtyPeople)
        .map(([key, people]) => {
          const [domainCode, specialtyCode] = key.split('|');
          return {
            ...(this.specialtyLabel(specialtyCode) as CompetencyTreeLabelDto),
            domainCode,
            count: people.size,
          };
        })
        .sort((a, b) => b.count - a.count || compareNames(a.label, b.label)),
      skills: filtered.slice(0, limit).map(({ option }) => option),
      totalSkills: filtered.length,
    };
  }

  /** Vacía la caché de perfiles (pruebas o publicación de perfiles). */
  clearCache(): void {
    this.profilesCache.clear();
  }

  private getProfiles(
    viewer: OrgViewerContext,
    versionId: string,
  ): Promise<SearchableProfile[]> {
    const scope = viewerHasGlobalReadAccess(viewer) ? 'all' : 'own';
    const key = `${getOrgChartVersionReadPlanCacheKey(versionId)}|${String(
      viewer.personId ?? '',
    ).trim()}|${scope}`;
    const now = Date.now();
    const cached = this.profilesCache.get(key);
    if (cached && cached.expiresAt > now) return cached.value;

    for (const [k, entry] of this.profilesCache) {
      if (entry.expiresAt <= now) this.profilesCache.delete(k);
    }
    if (this.profilesCache.size >= PROFILES_CACHE_MAX) {
      const oldest: string | undefined = this.profilesCache.keys().next()
        .value as string | undefined;
      if (oldest !== undefined) this.profilesCache.delete(oldest);
    }
    const value = this.engine
      .loadAuthorizedProfiles(viewer, versionId)
      .catch((error: unknown) => {
        this.profilesCache.delete(key);
        throw error;
      });
    this.profilesCache.set(key, { value, expiresAt: now + PROFILES_TTL_MS });
    return value;
  }

  /**
   * Skills contextuales del universo con los mismos filtros de catálogo que
   * el explorador (`usableFields`, `usableSpecialties`): coincide con
   * `contextualSkillCodes` para cada pareja dominio/especialidad.
   */
  private buildCatalog(
    profiles: SearchableProfile[],
  ): Map<string, CatalogEntry> {
    const catalog = new Map<string, CatalogEntry>();
    for (const profile of profiles) {
      for (const field of this.engine.usableFields(profile)) {
        for (const specialty of this.engine.usableSpecialties(field)) {
          for (const skill of specialty.skills) {
            const identity = {
              domainCode: field.code,
              specialtyCode: specialty.code,
              skillCode: skill.code,
            };
            const key = buildSkillKey(identity);
            const entry = catalog.get(key) ?? {
              ...identity,
              key,
              names: [],
              people: new Set<string>(),
            };
            entry.names.push(skill.name);
            entry.people.add(profile.personId);
            catalog.set(key, entry);
          }
        }
      }
    }
    return catalog;
  }

  private toSkillRef(entry: CatalogEntry): CompetencyTreeSkillRefDto {
    return {
      key: entry.key,
      domain: this.domainLabel(entry.domainCode)!,
      specialty: this.specialtyLabel(entry.specialtyCode)!,
      skill: {
        code: entry.skillCode,
        label: this.engine.pickStableLabel(entry.names, entry.skillCode),
      },
    };
  }

  private domainLabel(code: string | null): CompetencyTreeLabelDto | null {
    if (!code) return null;
    return { code, label: FIELD_BY_CODE.get(code)?.name ?? code };
  }

  private specialtyLabel(code: string | null): CompetencyTreeLabelDto | null {
    if (!code) return null;
    return { code, label: SPECIALTY_BY_CODE.get(code)?.name ?? code };
  }

  private addAll(
    map: Map<string, Set<string>>,
    key: string,
    people: Iterable<string>,
  ): void {
    const set = map.get(key) ?? new Set<string>();
    for (const person of people) set.add(person);
    map.set(key, set);
  }
}
