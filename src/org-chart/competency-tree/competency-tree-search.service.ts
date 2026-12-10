import { Injectable, Logger } from '@nestjs/common';
import { SPECIALTY_BY_CODE } from '../../mc-pipeline/catalog/specialties-visual-education';
import {
  CompetencyPeopleSearchService,
  type SearchableProfile,
} from '../competency-people-search.service';
import type { CompetencyPeopleSearchQueryDto } from '../dto/competency-people-search.response.dto';
import type {
  CompetencyTreeContextOptionDto,
  CompetencyTreeContextRefDto,
  CompetencyTreeLabelDto,
  CompetencyTreePersonDto,
  CompetencyTreeSearchResponseDto,
  CompetencyTreeSkillCatalogResponseDto,
  CompetencyTreeSkillMatchDto,
  CompetencyTreeSkillOptionDto,
  CompetencyTreeSkillRefDto,
  CompetencyTreeTermRefDto,
  CompetencyTreeWarningDto,
} from '../dto/competency-tree-search.response.dto';
import { OrgChartPersonLocationService } from '../locations/org-chart-person-location.service';
import { getOrgChartVersionReadPlanCacheKey } from '../org-chart-version-read-plan';
import type { OrgViewerContext } from '../org-viewer-context';
import { viewerHasGlobalReadAccess } from '../org-viewer-context';
import { ORG_CHART_ROOT_PERSON_ID } from '../photos/photo.config';
import {
  FIELD_BY_CODE,
  MAX_TREE_CRITERIA,
  MAX_TREE_SKILLS,
  SKILL_OPTIONS_DEFAULT,
  SKILL_OPTIONS_MAX,
  TERM_SKILLS_LISTED,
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
  parseContextKey,
  parseSkillKey,
  readSkillKeyValues,
  readTermValues,
  toCoordinationRef,
  toPositiveInteger,
  type ContextIdentity,
  type LocatedMatch,
  type SkillIdentity,
} from './competency-tree-search.rules';
import {
  describeSkillQuery,
  indexContextDocument,
  indexSkillDocument,
  parseSkillQuery,
  scoreSkillDocument,
  type ParsedSkillQuery,
} from './competency-tree-skill-search';
import {
  MENTION_DOMAIN,
  MENTION_SPECIALTY_CODE,
  buildProfileMentions,
  describeMentionSources,
  groupMentionsByArea,
  mentionAreaKey,
  mentionSources,
  parseMentionKey,
  rankProfileMentions,
  type CvSkillMention,
  type MentionArea,
  type ProfileMention,
  type RankedMention,
} from './competency-tree-profile-mentions';
import {
  parseSkillSearchPopulation,
  teacherSpecialtyLabel,
  type SkillSearchPopulation,
} from './competency-tree-teachers';

export type CompetencyTreeSearchInput = {
  skills?: string | string[] | null;
  /** Criterios `DOMINIO` o `DOMINIO|ESPECIALIDAD` (AND). */
  contexts?: string | string[] | null;
  /** Términos libres: cualquiera de sus skills (OR dentro, AND entre ellos). */
  terms?: string | string[] | null;
  domain?: string | null;
  specialty?: string | null;
  q?: string | null;
  page?: string | number | null;
  pageSize?: string | number | null;
  /** `administrativos` (MC1, por defecto) o `docentes`. */
  population?: string | null;
};

export type CompetencyTreeSkillCatalogInput = {
  q?: string | null;
  domain?: string | null;
  specialty?: string | null;
  limit?: string | number | null;
  /** `administrativos` (MC1, por defecto) o `docentes`. */
  population?: string | null;
};

/** Una skill contextual del universo autorizado, con quién la tiene. */
type CatalogEntry = SkillIdentity & {
  key: string;
  names: string[];
  people: Set<string>;
};

/** Una skill del catálogo que cumple una consulta textual. */
type RankedEntry = {
  entry: CatalogEntry;
  ref: CompetencyTreeSkillRefDto;
  score: number;
  match: CompetencyTreeSkillMatchDto[];
};

/**
 * Un término resuelto contra el universo autorizado: skills del catálogo y,
 * después, menciones del perfil (herramientas y hoja de vida).
 */
type ResolvedTerm = {
  text: string;
  ranked: RankedEntry[];
  mentions: RankedMention[];
  people: Set<string>;
};

type ProfilesCacheEntry = {
  value: Promise<SearchableProfile[]>;
  /** Se construyen la primera vez que un término las necesita. */
  mentions?: Promise<ProfileMention[]>;
  expiresAt: number;
};

/**
 * Corta: el autocompletado y la búsqueda se piden seguidos y cada lectura del
 * universo trae todas las presentaciones MC1 autorizadas. Por viewer y plan,
 * así que nunca se comparte entre usuarios con distinto alcance.
 */
const PROFILES_TTL_MS = 15 * 1000;
const PROFILES_CACHE_MAX = 200;
/** Sugerencias de dominio/especialidad en el autocompletado. */
const CONTEXT_OPTIONS_MAX = 5;
/** Skills de un término que se citan por persona. */
const PERSON_TERM_SKILLS_LISTED = 3;
/** Fuente de una mención en la lista de personas: «Excel (herramienta)». */
const MENTION_SOURCE_SHORT = { tool: 'herramienta', cv: 'hoja de vida' };

/**
 * Búsqueda de skills sobre el árbol (fase 2).
 *
 * - Universo y matching: `CompetencyPeopleSearchService` (el del explorador).
 * - Posiciones: índice de la fase 1 (`OrgChartPersonLocationService`), una
 *   lectura por petición, sin consultas por persona.
 * - Orden obligatorio, igual que el explorador: AUTH → MATCH → CONTEOS → LISTA.
 * - Criterios (AND entre todos, tope `MAX_TREE_CRITERIA`):
 *   - skills exactas (`skills=`), agrupadas por contexto como el explorador;
 *   - contextos (`contexts=`): tener el dominio o la especialidad;
 *   - términos (`terms=`): tener CUALQUIERA de las skills que el buscador
 *     encuentra para el texto en el universo autorizado, o mencionarlo en
 *     las herramientas del perfil o en las skills de la hoja de vida
 *     (`competency-tree-profile-mentions.ts`);
 *   - el filtro avanzado `domain`/`specialty`, sin cambios.
 */
@Injectable()
export class CompetencyTreeSearchService {
  private readonly logger = new Logger(CompetencyTreeSearchService.name);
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
    const population = parseSkillSearchPopulation(input.population);

    const rawKeys = readSkillKeyValues(input.skills);
    const rawContexts = readSkillKeyValues(input.contexts);
    const rawTerms = readTermValues(input.terms);
    const hasCriteria =
      rawKeys.length > 0 ||
      rawContexts.length > 0 ||
      rawTerms.length > 0 ||
      context.domainCode !== null;

    const empty = (
      criteria: {
        skills: CompetencyTreeSkillRefDto[];
        contexts: CompetencyTreeContextRefDto[];
        terms: CompetencyTreeTermRefDto[];
      },
      universe: number,
    ): CompetencyTreeSearchResponseDto => ({
      query: {
        skillKeys: criteria.skills.map((ref) => ref.key),
        contexts: criteria.contexts.map((ref) => ref.key),
        terms: criteria.terms.map((ref) => ref.text),
        domainCode: context.domainCode,
        specialtyCode: context.specialtyCode,
        q,
        population,
      },
      selectedCriteria: {
        domain: this.domainLabel(context.domainCode),
        specialty: this.specialtyLabel(context.specialtyCode),
        skills: criteria.skills,
        contexts: criteria.contexts,
        terms: criteria.terms,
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
    if (!hasCriteria) return empty({ skills: [], contexts: [], terms: [] }, 0);

    // 1. AUTH: universo autorizado del explorador (o el de docentes).
    const profiles = await this.getProfiles(viewer, versionId, population);
    const catalog = this.buildCatalog(profiles);
    let budget = MAX_TREE_CRITERIA;

    // 2a. Claves de skill: exactas y existentes en el universo autorizado.
    const selected: CatalogEntry[] = [];
    // Menciones del perfil: solo si hay términos o criterios de menciones.
    const mentions =
      rawTerms.length > 0 || rawKeys.some((raw) => parseMentionKey(raw))
        ? await this.getMentions(viewer, versionId, population)
        : [];
    const selectedMentions: Array<{
      ref: CompetencyTreeSkillRefDto;
      area: MentionArea;
    }> = [];
    const skillRefs: CompetencyTreeSkillRefDto[] = [];
    for (const [i, raw] of rawKeys.entries()) {
      if (i >= MAX_TREE_SKILLS || budget <= 0) {
        warnings.push({ code: 'TOO_MANY_SKILLS', value: raw });
        continue;
      }
      // Criterio de menciones de un área (`DOMINIO|MENCION|texto`).
      const mention = parseMentionKey(raw);
      if (mention) {
        const area = this.resolveMentionArea(
          mentions,
          mention.domainCode,
          mention.text,
        );
        if (!area) {
          warnings.push({ code: 'SKILL_INVALID', value: raw });
          continue;
        }
        const ref = this.toMentionAreaRef(mention.domainCode, mention.text);
        if (!selectedMentions.some((item) => item.ref.key === ref.key)) {
          selectedMentions.push({ ref, area });
          skillRefs.push(ref);
          budget -= 1;
        }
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
      if (!selected.includes(entry)) {
        selected.push(entry);
        skillRefs.push(this.toSkillRef(entry));
        budget -= 1;
      }
    }

    // 2b. Contextos: taxonomía pública del catálogo MC1.
    const contexts: ContextIdentity[] = [];
    for (const raw of rawContexts) {
      const identity = parseContextKey(raw);
      if (!identity) {
        warnings.push({ code: 'CONTEXT_INVALID', value: raw });
        continue;
      }
      if (contexts.some((c) => c.key === identity.key)) continue;
      if (budget <= 0) {
        warnings.push({ code: 'TOO_MANY_CRITERIA', value: raw });
        continue;
      }
      contexts.push(identity);
      budget -= 1;
    }
    const contextRefs = contexts.map((c) => this.toContextRef(c));

    // 2c. Términos: se resuelven con el mismo buscador del autocompletado,
    // sobre el catálogo autorizado y las menciones de esos mismos perfiles
    // (nunca revelan skills ni personas fuera de U0).
    const terms: ResolvedTerm[] = [];
    for (const text of rawTerms) {
      if (budget <= 0) {
        warnings.push({ code: 'TOO_MANY_CRITERIA', value: text });
        continue;
      }
      const parsed = parseSkillQuery(text);
      const ranked = this.rankCatalog(catalog.values(), parsed);
      const mentioned = rankProfileMentions(mentions, parsed);
      if (ranked.length === 0 && mentioned.length === 0) {
        warnings.push({ code: 'TERM_EMPTY', value: text });
      }
      terms.push({
        text,
        ranked,
        mentions: mentioned,
        people: this.termPeople(ranked, mentioned),
      });
      budget -= 1;
    }
    const termRefs: CompetencyTreeTermRefDto[] = terms.map((term) => ({
      text: term.text,
      skillCount: term.ranked.length + term.mentions.length,
      skills: [
        ...term.ranked.slice(0, TERM_SKILLS_LISTED).map((item) => item.ref),
        ...term.mentions
          .slice(0, TERM_SKILLS_LISTED)
          .map((item) => this.toMentionRef(item.mention)),
      ].slice(0, TERM_SKILLS_LISTED),
    }));

    const criteria = {
      skills: skillRefs,
      contexts: contextRefs,
      terms: termRefs,
    };

    const queries: CompetencyPeopleSearchQueryDto[] =
      groupSkillsByContext(selected);
    for (const c of contexts) {
      queries.push({
        domainCode: c.domainCode,
        specialtyCode: c.specialtyCode,
        skillCodes: [],
      });
    }
    if (context.domainCode) {
      queries.push({
        domainCode: context.domainCode,
        specialtyCode: context.specialtyCode,
        skillCodes: [],
      });
    }
    if (
      queries.length === 0 &&
      terms.length === 0 &&
      selectedMentions.length === 0
    ) {
      return empty(criteria, profiles.length);
    }

    // 3. MATCH: cada contexto es una consulta del explorador; cada término,
    // un conjunto de personas. AND entre todos.
    const matched = profiles.filter(
      (profile) =>
        queries.every(
          (query) => this.engine.findMatchingFields(profile, query).length > 0,
        ) &&
        terms.every((term) => term.people.has(profile.personId)) &&
        selectedMentions.every((item) =>
          item.area.people.has(profile.personId),
        ) &&
        nameMatches(profile.displayName, q),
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
          matchedTerms: [
            ...terms.map((term) => {
              // Primero sus skills del catálogo; después sus menciones.
              const own = [
                ...term.ranked
                  .filter((item) => item.entry.people.has(profile.personId))
                  .map((item) => ({
                    key: item.ref.key,
                    label: item.ref.skill.label,
                  })),
                ...this.personMentions(term.mentions, profile.personId),
              ];
              return {
                text: term.text,
                skills: own.slice(0, PERSON_TERM_SKILLS_LISTED),
                total: own.length,
              };
            }),
            // Criterios de menciones de un área: qué menciona la persona.
            ...selectedMentions.map((item) => {
              const own = this.personMentions(
                item.area.mentions,
                profile.personId,
              );
              return {
                text: item.ref.skill.code,
                skills: own.slice(0, PERSON_TERM_SKILLS_LISTED),
                total: own.length,
              };
            }),
          ],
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
      ...empty(criteria, profiles.length),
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
   * Además sugiere dominios y especialidades que coinciden con `q`
   * (`contexts`) y el término completo como criterio (`term`).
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

    const population = parseSkillSearchPopulation(input.population);
    const profiles = await this.getProfiles(viewer, versionId, population);
    const catalog = this.buildCatalog(profiles);

    const domainPeople = new Map<string, Set<string>>();
    const specialtyPeople = new Map<string, Set<string>>();
    // Todas las especialidades, para sugerirlas; las facetas se filtran después.
    const allSpecialtyPeople = new Map<string, Set<string>>();
    // Dominios y especialidades (con o sin skills) son filtros válidos.
    for (const profile of profiles) {
      for (const field of this.engine.usableFields(profile)) {
        this.addAll(domainPeople, field.code, [profile.personId]);
        for (const specialty of this.engine.usableSpecialties(field)) {
          const key = `${field.code}|${specialty.code}`;
          this.addAll(allSpecialtyPeople, key, [profile.personId]);
          if (context.domainCode && field.code !== context.domainCode) continue;
          this.addAll(specialtyPeople, key, [profile.personId]);
        }
      }
    }

    const labelContexts = new Map<string, Set<string>>();
    for (const entry of catalog.values()) {
      const normalized = normalizeSearchText(
        this.toSkillRef(entry).skill.label,
      );
      const contexts = labelContexts.get(normalized) ?? new Set<string>();
      contexts.add(`${entry.domainCode}|${entry.specialtyCode}`);
      labelContexts.set(normalized, contexts);
    }

    // Comparación por términos, en nombre, código, especialidad y dominio,
    // con el léxico (`competency-tree-skill-search.ts`).
    const ranked = this.rankCatalog(catalog.values(), query);
    const filtered = ranked.filter(
      ({ entry }) =>
        (!context.domainCode || entry.domainCode === context.domainCode) &&
        (!context.specialtyCode ||
          entry.specialtyCode === context.specialtyCode),
    );
    const toOption = (item: RankedEntry): CompetencyTreeSkillOptionDto => ({
      ...item.ref,
      count: item.entry.people.size,
      ambiguousLabel:
        (labelContexts.get(normalizeSearchText(item.ref.skill.label))?.size ??
          0) > 1,
      match: item.match,
    });

    // «Buscar q en todas las skills»: sobre todo el catálogo autorizado y las
    // menciones, igual que lo resolverá `search(terms=q)`; el filtro avanzado
    // es otro criterio. Con una sola skill y sin menciones basta la opción.
    let term: CompetencyTreeSkillCatalogResponseDto['term'] = null;
    // Después de las skills: una opción por área con las personas que lo
    // mencionan en herramientas u hoja de vida, con el color de esa área.
    let mentionOptions: CompetencyTreeSkillOptionDto[] = [];
    if (query.terms.length > 0) {
      const text = rawQ.replace(/\s+/g, ' ');
      const mentioned = rankProfileMentions(
        await this.getMentions(viewer, versionId, population),
        query,
      );
      if (ranked.length >= 2 || mentioned.length > 0) {
        term = {
          text,
          skillCount: ranked.length + mentioned.length,
          peopleCount: this.termPeople(ranked, mentioned).size,
        };
      }
      mentionOptions = groupMentionsByArea(mentioned)
        .filter(
          (area) =>
            !context.specialtyCode &&
            (!context.domainCode || area.domainCode === context.domainCode),
        )
        .map((area) => ({
          ...this.toMentionAreaRef(area.domainCode, text),
          count: area.people.size,
          ambiguousLabel: false,
          // Las menciones que más personas comparten, como «por «…»».
          match: [...area.mentions]
            .sort(
              (left, right) =>
                right.mention.people.size - left.mention.people.size ||
                right.score - left.score,
            )
            .slice(0, 2)
            .map((item) => ({
              term: text,
              field: 'skill' as const,
              via: item.mention.label,
            })),
        }));
    }

    const toFacet = (map: Map<string, Set<string>>) => [...map.entries()];
    return {
      query: {
        q: rawQ || null,
        domainCode: context.domainCode,
        specialtyCode: context.specialtyCode,
        terms: describeSkillQuery(query),
        lexiconVersion: query.lexiconVersion,
        population,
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
      skills: [...filtered.map(toOption), ...mentionOptions].slice(0, limit),
      totalSkills: filtered.length + mentionOptions.length,
      contexts:
        query.terms.length > 0
          ? this.rankContexts(query, domainPeople, allSpecialtyPeople)
          : [],
      term,
    };
  }

  /** Vacía la caché de perfiles (pruebas o publicación de perfiles). */
  clearCache(): void {
    this.profilesCache.clear();
  }

  /**
   * Skills del catálogo que cumplen la consulta, por puntuación, personas,
   * etiqueta y clave. Sin términos, todas con puntuación 0.
   */
  private rankCatalog(
    entries: Iterable<CatalogEntry>,
    query: ParsedSkillQuery,
  ): RankedEntry[] {
    const ranked: RankedEntry[] = [];
    for (const entry of entries) {
      const ref = this.toSkillRef(entry);
      const result = scoreSkillDocument(
        indexSkillDocument({
          label: ref.skill.label,
          names: entry.names,
          skillCode: ref.skill.code,
          specialty: ref.specialty,
          domain: ref.domain,
        }),
        query,
      );
      if (!result) continue;
      ranked.push({ entry, ref, score: result.score, match: result.matches });
    }
    return ranked.sort(
      (left, right) =>
        right.score - left.score ||
        right.entry.people.size - left.entry.people.size ||
        compareNames(left.ref.skill.label, right.ref.skill.label) ||
        compareNames(left.ref.key, right.ref.key),
    );
  }

  /** Dominios y especialidades con personas que coinciden con la consulta. */
  private rankContexts(
    query: ParsedSkillQuery,
    domainPeople: Map<string, Set<string>>,
    specialtyPeople: Map<string, Set<string>>,
  ): CompetencyTreeContextOptionDto[] {
    const options: Array<CompetencyTreeContextOptionDto & { score: number }> =
      [];
    for (const [code, people] of domainPeople) {
      const domain = this.domainLabel(code) as CompetencyTreeLabelDto;
      const result = scoreSkillDocument(
        indexContextDocument({ field: 'domain', ...domain }),
        query,
      );
      if (!result) continue;
      options.push({
        key: code,
        kind: 'domain',
        domain,
        specialty: null,
        count: people.size,
        match: result.matches,
        score: result.score,
      });
    }
    for (const [key, people] of specialtyPeople) {
      const [domainCode, specialtyCode] = key.split('|');
      const specialty = this.specialtyLabel(
        specialtyCode,
      ) as CompetencyTreeLabelDto;
      const result = scoreSkillDocument(
        indexContextDocument({ field: 'specialty', ...specialty }),
        query,
      );
      if (!result) continue;
      options.push({
        key,
        kind: 'specialty',
        domain: this.domainLabel(domainCode) as CompetencyTreeLabelDto,
        specialty,
        count: people.size,
        match: result.matches,
        score: result.score,
      });
    }
    return options
      .sort(
        (left, right) =>
          right.score - left.score ||
          right.count - left.count ||
          compareNames(left.key, right.key),
      )
      .slice(0, CONTEXT_OPTIONS_MAX)
      .map((option) => ({
        key: option.key,
        kind: option.kind,
        domain: option.domain,
        specialty: option.specialty,
        count: option.count,
        match: option.match,
      }));
  }

  private getProfiles(
    viewer: OrgViewerContext,
    versionId: string,
    population: SkillSearchPopulation,
  ): Promise<SearchableProfile[]> {
    return this.getUniverse(viewer, versionId, population).value;
  }

  /**
   * Menciones de los perfiles del universo autorizado, en la misma entrada de
   * caché que los perfiles. Si la hoja de vida no se puede leer, la búsqueda
   * sigue con las herramientas del perfil (y lo deja en el registro).
   */
  private getMentions(
    viewer: OrgViewerContext,
    versionId: string,
    population: SkillSearchPopulation,
  ): Promise<ProfileMention[]> {
    const universe = this.getUniverse(viewer, versionId, population);
    // Docentes: una sola skill primaria, sin herramientas ni hoja de vida.
    if (population === 'docentes') {
      universe.mentions ??= Promise.resolve([]);
      return universe.mentions;
    }
    universe.mentions ??= universe.value.then(async (profiles) => {
      const allowed = new Set(profiles.map((profile) => profile.personId));
      let cvSkills: CvSkillMention[] = [];
      try {
        cvSkills = await this.engine.loadCvSkillMentions(allowed);
      } catch (error: unknown) {
        this.logger.warn(
          `Skills de hoja de vida no disponibles para el buscador: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
      // Área de cada persona para su hoja de vida: su campo principal.
      const primaryDomain = new Map<string, string>();
      const tools = profiles.flatMap((profile) => {
        const fields = this.engine.usableFields(profile);
        const primary =
          fields.find((field) => field.role === 'PRIMARY') ?? fields[0];
        if (primary) primaryDomain.set(profile.personId, primary.code);
        return fields.flatMap((field) =>
          (field.tools ?? []).map((tool) => ({
            personId: profile.personId,
            tool,
            domainCode: field.code,
          })),
        );
      });
      return buildProfileMentions(
        tools,
        cvSkills,
        allowed,
        (personId) => primaryDomain.get(personId) ?? null,
      );
    });
    return universe.mentions;
  }

  /** Menciones de una persona, con su fuente: «ChatGPT (herramienta)». */
  private personMentions(
    mentions: RankedMention[],
    personId: string,
  ): Array<{ key: string; label: string }> {
    return mentions.flatMap((item) => {
      const sources = item.mention.people.get(personId);
      if (!sources) return [];
      const from = (['tool', 'cv'] as const)
        .filter((source) => sources.has(source))
        .map((source) => MENTION_SOURCE_SHORT[source])
        .join(' y ');
      return [
        { key: item.mention.key, label: `${item.mention.label} (${from})` },
      ];
    });
  }

  /** Personas de las skills y de las menciones de un término. */
  private termPeople(
    ranked: RankedEntry[],
    mentioned: RankedMention[],
  ): Set<string> {
    const people = new Set<string>();
    for (const item of ranked) {
      for (const person of item.entry.people) people.add(person);
    }
    for (const item of mentioned) {
      for (const person of item.mention.people.keys()) people.add(person);
    }
    return people;
  }

  /**
   * Una mención con la forma de una skill para la interfaz, en el área de su
   * campo (la interfaz la pinta con ese color). La «especialidad» dice la
   * fuente. Su clave es la del criterio de menciones de esa área.
   */
  private toMentionRef(mention: ProfileMention): CompetencyTreeSkillRefDto {
    return {
      key: mention.key,
      domain: this.mentionDomainLabel(mention.domainCode),
      specialty: {
        code: MENTION_SPECIALTY_CODE,
        label: describeMentionSources(mentionSources(mention)),
      },
      skill: {
        code: mention.key.split('|').slice(2).join('|'),
        label: mention.label,
      },
    };
  }

  /**
   * El criterio elegible de menciones de un área para un texto: las personas
   * de esa área que lo mencionan en sus herramientas o su hoja de vida.
   */
  private toMentionAreaRef(
    domainCode: string,
    text: string,
  ): CompetencyTreeSkillRefDto {
    const clean = text.replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
    return {
      key: mentionAreaKey(domainCode, clean),
      domain: this.mentionDomainLabel(domainCode),
      specialty: { code: MENTION_SPECIALTY_CODE, label: 'Menciones' },
      skill: {
        code: clean,
        label: `«${clean}» en herramientas y hoja de vida`,
      },
    };
  }

  /**
   * Personas de un área que mencionan un texto, con las menciones que lo
   * cumplen; `null` si nadie de esa área lo menciona.
   */
  private resolveMentionArea(
    mentions: ProfileMention[],
    domainCode: string,
    text: string,
  ): MentionArea | null {
    const ranked = rankProfileMentions(
      mentions.filter((mention) => mention.domainCode === domainCode),
      parseSkillQuery(text),
    );
    return groupMentionsByArea(ranked)[0] ?? null;
  }

  private mentionDomainLabel(code: string): CompetencyTreeLabelDto {
    return code === MENTION_DOMAIN.code
      ? { ...MENTION_DOMAIN }
      : (this.domainLabel(code) as CompetencyTreeLabelDto);
  }

  private getUniverse(
    viewer: OrgViewerContext,
    versionId: string,
    population: SkillSearchPopulation,
  ): ProfilesCacheEntry {
    const scope = viewerHasGlobalReadAccess(viewer) ? 'all' : 'own';
    const key = `${getOrgChartVersionReadPlanCacheKey(versionId)}|${String(
      viewer.personId ?? '',
    ).trim()}|${scope}|${population}`;
    const now = Date.now();
    const cached = this.profilesCache.get(key);
    if (cached && cached.expiresAt > now) return cached;

    for (const [k, entry] of this.profilesCache) {
      if (entry.expiresAt <= now) this.profilesCache.delete(k);
    }
    if (this.profilesCache.size >= PROFILES_CACHE_MAX) {
      const oldest: string | undefined = this.profilesCache.keys().next()
        .value as string | undefined;
      if (oldest !== undefined) this.profilesCache.delete(oldest);
    }
    const load =
      population === 'docentes'
        ? this.engine.loadAuthorizedTeacherProfiles(viewer, versionId)
        : this.engine.loadAuthorizedProfiles(viewer, versionId);
    const value = load.catch((error: unknown) => {
      this.profilesCache.delete(key);
      throw error;
    });
    const entry: ProfilesCacheEntry = {
      value,
      expiresAt: now + PROFILES_TTL_MS,
    };
    this.profilesCache.set(key, entry);
    return entry;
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

  private toContextRef(identity: ContextIdentity): CompetencyTreeContextRefDto {
    return {
      key: identity.key,
      domain: this.domainLabel(identity.domainCode)!,
      specialty: this.specialtyLabel(identity.specialtyCode),
    };
  }

  private domainLabel(code: string | null): CompetencyTreeLabelDto | null {
    if (!code) return null;
    return { code, label: FIELD_BY_CODE.get(code)?.name ?? code };
  }

  private specialtyLabel(code: string | null): CompetencyTreeLabelDto | null {
    if (!code) return null;
    const teacher = teacherSpecialtyLabel(code);
    if (teacher) return teacher;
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
