import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { PROFESSIONAL_FIELDS } from '../mc-pipeline/catalog/professional-fields';
import {
  SPECIALTY_BY_CODE,
  resolveToKnownSpecialtyCode,
} from '../mc-pipeline/catalog/specialties-visual-education';
import { validateMc1PresentationPayload } from '../mc-pipeline/person-profile/mc1-person-profile-store';
import type { Mc1PersonCompetenciesPresentationDto } from '../mc-pipeline/person-profile/mc1-person-profile.types';
import type { Person } from '../person/entities/person.entity';
import type {
  CompetencyPeopleSearchFacetDto,
  CompetencyPeopleSearchPersonDto,
  CompetencyPeopleSearchQueryDto,
  CompetencyPeopleSearchResponseDto,
  CompetencyPeopleSearchWarningDto,
} from './dto/competency-people-search.response.dto';
import type { OrgViewerContext } from './org-viewer-context';
import { viewerHasGlobalReadAccess } from './org-viewer-context';
import { OrgChartVisibilityService } from './org-chart-visibility.service';
import { OrgChartHiddenBranchService } from './org-chart-hidden-branch.service';
import { PhotoUrlBuilder } from './photos/photo-url.builder';
import {
  TEACHER_ROLE_NAME,
  buildTeacherProfile,
  isTeacherSpecialtyCode,
  resolveTeacherPrimarySkill,
  type TeacherRow,
} from './competency-tree/competency-tree-teachers';
import {
  resolveTeacherSubjects,
  type TeacherSubjectRow,
  type TeacherSubjectSkill,
} from './competency-tree/competency-tree-teacher-subjects';

type SearchInput = {
  domain?: string | null;
  specialty?: string | null;
  skills?: string | string[] | null;
  page?: string | number | null;
  pageSize?: string | number | null;
};

type StoredProfileRow = {
  person_id: string | number;
  display_name: string;
  edu_email: string | null;
  job_title: string | null;
  payload_json: unknown;
};

/**
 * Perfil MC1 publicado y válido dentro del universo autorizado `U0`.
 * Exportado para que la búsqueda de skills en el árbol reutilice este mismo
 * motor (no hay un segundo motor de competencias).
 */
export type SearchableProfile = {
  personId: string;
  displayName: string;
  eduEmail: string | null;
  jobTitle: string | null;
  presentation: Mc1PersonCompetenciesPresentationDto;
};

export type PresentationField =
  Mc1PersonCompetenciesPresentationDto['fields'][number];
export type PresentationSpecialty = PresentationField['specialties'][number];

const FIELD_BY_CODE = new Map(
  PROFESSIONAL_FIELDS.map((field) => [field.code, field] as const),
);

const PAGE_SIZE_DEFAULT = 24;
const PAGE_SIZE_MAX = 50;

@Injectable()
export class CompetencyPeopleSearchService {
  private readonly logger = new Logger(CompetencyPeopleSearchService.name);
  private readonly spanishCollator = new Intl.Collator('es', {
    numeric: true,
    sensitivity: 'base',
  });

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly visibilityService: OrgChartVisibilityService,
    private readonly photoUrlBuilder: PhotoUrlBuilder,
    @Optional()
    private readonly hiddenBranch?: OrgChartHiddenBranchService,
  ) {}

  async search(
    viewer: OrgViewerContext,
    versionId: string,
    input: SearchInput,
  ): Promise<CompetencyPeopleSearchResponseDto> {
    const profiles = await this.loadAuthorizedProfiles(viewer, versionId);
    const { query, warnings } = this.canonicalizeQuery(input, profiles);
    const selectedCriteria = this.describeQuery(query, profiles);
    const page = this.toPositiveInteger(input.page, 1);
    const pageSize = Math.min(
      this.toPositiveInteger(input.pageSize, PAGE_SIZE_DEFAULT),
      PAGE_SIZE_MAX,
    );

    const domainFacets = query.domainCode
      ? []
      : this.buildDomainFacets(profiles);
    const specialtyFacets =
      query.domainCode && !query.specialtyCode
        ? this.buildSpecialtyFacets(profiles, query.domainCode)
        : [];

    if (!query.domainCode) {
      return {
        query,
        selectedCriteria,
        warnings,
        authorizedUniverseTotal: profiles.length,
        total: profiles.length,
        people: [],
        facets: {
          domains: domainFacets,
          specialties: [],
          skills: [],
        },
        pagination: { page: 1, pageSize, totalPages: 0 },
      };
    }

    const matches = profiles
      .map((profile) => ({
        profile,
        fields: this.findMatchingFields(profile, query),
      }))
      .filter((match) => match.fields.length > 0);

    const people = matches
      .map(({ profile, fields }) => this.toPersonResult(profile, fields, query))
      .sort((left, right) => this.comparePeople(left, right));

    const skillFacets = query.specialtyCode
      ? this.buildSkillFacets(matches, query)
      : [];
    const totalPages =
      people.length === 0 ? 0 : Math.ceil(people.length / pageSize);
    const safePage = totalPages === 0 ? 1 : Math.min(page, totalPages);
    const offset = (safePage - 1) * pageSize;

    return {
      query,
      selectedCriteria,
      warnings,
      authorizedUniverseTotal: profiles.length,
      total: people.length,
      people: people.slice(offset, offset + pageSize),
      facets: {
        domains: [],
        specialties: specialtyFacets,
        skills: skillFacets,
      },
      pagination: {
        page: safePage,
        pageSize,
        totalPages,
      },
    };
  }

  /**
   * Universo autorizado `U0(v,o)`: perfiles MC1 publicados, válidos y de
   * personas activas, restringidos a la ficha completa visible del viewer.
   * Frontera de seguridad: nada se calcula antes de construir este conjunto.
   */
  async loadAuthorizedProfiles(
    viewer: OrgViewerContext,
    versionId: string,
  ): Promise<SearchableProfile[]> {
    // Security boundary: determine the full-profile universe before reading MC1.
    const hasGlobalAccess = viewerHasGlobalReadAccess(viewer);
    const allowedIds = hasGlobalAccess
      ? []
      : await this.getAllowedPersonIds(viewer, versionId);

    const rows = await this.readAuthorizedProfiles(
      allowedIds,
      hasGlobalAccess,
      versionId,
    );
    // Coordinaciones retiradas del mapa vigente: fuera del universo de búsqueda.
    const hidden = this.hiddenBranch
      ? await this.hiddenBranch.getHiddenPersonIds(versionId)
      : null;
    const visibleRows =
      hidden && hidden.size > 0
        ? rows.filter((row) => !hidden.has(String(row.person_id ?? '').trim()))
        : rows;
    return this.toSearchableProfiles(visibleRows);
  }

  /**
   * Universo de DOCENTES del buscador de skills: personas activas cuyo cargo
   * efectivo es «DOCENTE», con el mismo alcance del viewer y las mismas
   * coordinaciones retiradas que `loadAuthorizedProfiles`. Cada una con su
   * skill primaria (`competency-tree-teachers.ts`). Solo lectura.
   */
  async loadAuthorizedTeacherProfiles(
    viewer: OrgViewerContext,
    versionId: string,
  ): Promise<SearchableProfile[]> {
    const hasGlobalAccess = viewerHasGlobalReadAccess(viewer);
    const allowedIds = hasGlobalAccess
      ? []
      : await this.getAllowedPersonIds(viewer, versionId);
    const rows = await this.dataSource.query<TeacherRow[]>(
      `
      SELECT
        p.id::text AS person_id,
        p.full_name AS display_name,
        p.edu_email,
        program.name AS program_name,
        school.name AS school_name,
        contract.work_schedule,
        contract.modality
      FROM core.person p
      LEFT JOIN organigrama.org_chart_person_override person_override
        ON person_override.version_id = $3
       AND person_override.person_id = p.id
      INNER JOIN core.role job_role
        ON job_role.id = COALESCE(person_override.role_id_override, p.role_id)
      LEFT JOIN core.program program ON program.id = p.program_id
      LEFT JOIN core.school school
        ON school.id = COALESCE(program.school_id, p.school_id)
      LEFT JOIN core.contract_type contract ON contract.id = p.contract_type_id
      WHERE p.is_active = TRUE
        AND UPPER(TRIM(job_role.name)) = $4
        AND COALESCE(p.full_name, '') NOT ILIKE 'VACANTE%'
        AND ($2::boolean = TRUE OR p.id = ANY($1::bigint[]))
      ORDER BY p.id ASC
      `,
      [allowedIds, hasGlobalAccess, versionId, TEACHER_ROLE_NAME],
    );
    const hidden = this.hiddenBranch
      ? await this.hiddenBranch.getHiddenPersonIds(versionId)
      : null;
    const visible = (rows ?? []).filter(
      (row) => !hidden?.has(String(row.person_id ?? '').trim()),
    );
    const primaryDomainByPerson = new Map(
      visible.map((row) => [
        String(row.person_id ?? '').trim(),
        resolveTeacherPrimarySkill(row.program_name, row.school_name)
          .domainCode,
      ]),
    );
    const subjects = await this.loadTeacherSubjects(primaryDomainByPerson);
    const profiles: SearchableProfile[] = [];
    for (const row of visible) {
      const profile = buildTeacherProfile(
        row,
        subjects.get(String(row.person_id ?? '').trim()),
      );
      if (profile) profiles.push(profile);
    }
    return profiles;
  }

  /**
   * Capa 2: asignaturas que dicta cada docente (aplicativo Carga Académica,
   * esquema `academic_workload`). Solo lectura. Si el esquema no existe o no
   * se puede leer (p. ej. en QA), los docentes quedan con su skill primaria.
   */
  private async loadTeacherSubjects(
    primaryDomainByPerson: ReadonlyMap<string, string>,
  ): Promise<Map<string, TeacherSubjectSkill[]>> {
    const personIds = [...primaryDomainByPerson.keys()].filter((id) =>
      /^\d+$/.test(id),
    );
    if (personIds.length === 0) return new Map();
    try {
      const rows = await this.dataSource.query<TeacherSubjectRow[]>(
        `
        SELECT DISTINCT
          teaching_load.person_id::text AS person_id,
          subject.name AS subject_name
        FROM academic_workload.academic_load teaching_load
        INNER JOIN academic_workload.subject subject
          ON subject.subject_code = teaching_load.subject_code
        WHERE teaching_load.person_id = ANY($1::bigint[])
        `,
        [personIds],
      );
      return resolveTeacherSubjects(rows ?? [], primaryDomainByPerson);
    } catch (error: unknown) {
      this.logger.warn(
        `Carga académica no disponible para el buscador de docentes: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return new Map();
    }
  }

  private async getAllowedPersonIds(
    viewer: OrgViewerContext,
    versionId: string,
  ): Promise<string[]> {
    const descendants = await this.visibilityService.getVisibleDescendantIds(
      viewer,
      versionId,
    );
    const allowed = new Set(descendants);
    const selfId = String(viewer.personId ?? '').trim();
    if (selfId) allowed.add(selfId);
    return [...allowed].filter((id) => /^\d+$/.test(id));
  }

  private async readAuthorizedProfiles(
    allowedPersonIds: string[],
    hasGlobalAccess: boolean,
    versionId: string,
  ): Promise<StoredProfileRow[]> {
    return this.dataSource.query<StoredProfileRow[]>(
      `
      SELECT
        p.id::text AS person_id,
        p.full_name AS display_name,
        p.edu_email,
        job_role.name AS job_title,
        presentation.payload_json
      FROM organigrama.mc1_person_profile_presentation presentation
      INNER JOIN core.person p
        ON p.id = presentation.person_id
       AND p.is_active = TRUE
      LEFT JOIN organigrama.org_chart_person_override person_override
        ON person_override.version_id = $3
       AND person_override.person_id = p.id
      LEFT JOIN core.role job_role
        ON job_role.id = COALESCE(person_override.role_id_override, p.role_id)
      WHERE presentation.is_active = TRUE
        AND ($2::boolean = TRUE OR p.id = ANY($1::bigint[]))
      ORDER BY p.id ASC
      `,
      [allowedPersonIds, hasGlobalAccess, versionId],
    );
  }

  /**
   * Skills extraídas de la hoja de vida de personas YA autorizadas (las de
   * `loadAuthorizedProfiles`): extracción activa y terminada, inventario
   * activo. Solo nombres; nunca la evidencia. Solo lectura, una consulta.
   */
  async loadCvSkillMentions(personIds: Iterable<string>): Promise<
    Array<{
      personId: string;
      name: string;
      originalName: string | null;
    }>
  > {
    const ids = [...new Set(personIds)].filter((id) => /^\d+$/.test(id));
    if (ids.length === 0) return [];
    const rows = await this.dataSource.query<
      Array<{
        person_id: string | number;
        name: string | null;
        original_name: string | null;
      }>
    >(
      `
      SELECT
        extraction.person_id::text AS person_id,
        skill.normalized_name AS name,
        extracted.original_name
      FROM organigrama.cv_extraction extraction
      INNER JOIN organigrama.cv_extraction_skill extracted
        ON extracted.extraction_id = extraction.id
      INNER JOIN organigrama.cv_skill skill
        ON skill.id = extracted.skill_id
       AND skill.is_active = TRUE
      WHERE extraction.is_active = TRUE
        AND extraction.status = 'SUCCEEDED'
        AND extraction.person_id = ANY($1::bigint[])
      `,
      [ids],
    );
    return (rows ?? [])
      .map((row) => ({
        personId: String(row.person_id ?? '').trim(),
        name: String(row.name ?? '').trim(),
        originalName: row.original_name ? String(row.original_name) : null,
      }))
      .filter((row) => row.personId && (row.name || row.originalName));
  }

  private toSearchableProfiles(rows: StoredProfileRow[]): SearchableProfile[] {
    const byPersonId = new Map<string, SearchableProfile>();
    for (const row of rows ?? []) {
      const personId = String(row.person_id ?? '').trim();
      if (!personId || byPersonId.has(personId)) continue;
      const validation = validateMc1PresentationPayload(row.payload_json);
      if (!validation.ok) continue;
      byPersonId.set(personId, {
        personId,
        displayName: String(row.display_name ?? '').trim() || personId,
        eduEmail: row.edu_email ? String(row.edu_email) : null,
        jobTitle: row.job_title ? String(row.job_title) : null,
        presentation: validation.presentation,
      });
    }
    return [...byPersonId.values()];
  }

  private canonicalizeQuery(
    input: SearchInput,
    profiles: SearchableProfile[],
  ): {
    query: CompetencyPeopleSearchQueryDto;
    warnings: CompetencyPeopleSearchWarningDto[];
  } {
    const warnings: CompetencyPeopleSearchWarningDto[] = [];
    const rawDomain = this.clean(input.domain);
    const rawSpecialty = this.clean(input.specialty);
    const rawSkills = this.parseSkillCodes(input.skills);

    const domainCode =
      rawDomain && FIELD_BY_CODE.has(rawDomain) ? rawDomain : null;
    if (rawDomain && !domainCode) {
      warnings.push({
        code: 'DOMAIN_INVALID',
        criterion: 'domain',
        value: rawDomain,
      });
    }

    let specialtyCode: string | null = null;
    if (rawSpecialty && !domainCode) {
      warnings.push({
        code: 'SPECIALTY_REQUIRES_DOMAIN',
        criterion: 'specialty',
        value: rawSpecialty,
      });
    } else if (rawSpecialty && domainCode) {
      const resolved = resolveToKnownSpecialtyCode(rawSpecialty);
      const specialty = resolved ? SPECIALTY_BY_CODE.get(resolved) : null;
      if (!specialty) {
        warnings.push({
          code: 'SPECIALTY_INVALID',
          criterion: 'specialty',
          value: rawSpecialty,
        });
      } else if (specialty.parentField !== domainCode) {
        warnings.push({
          code: 'SPECIALTY_OUTSIDE_DOMAIN',
          criterion: 'specialty',
          value: rawSpecialty,
        });
      } else {
        specialtyCode = specialty.code;
      }
    }

    const skillCodes: string[] = [];
    if (rawSkills.length > 0 && (!domainCode || !specialtyCode)) {
      for (const value of rawSkills) {
        warnings.push({
          code: 'SKILLS_REQUIRE_SPECIALTY',
          criterion: 'skill',
          value,
        });
      }
    } else if (domainCode && specialtyCode) {
      const contextualSkills = this.contextualSkillCodes(
        profiles,
        domainCode,
        specialtyCode,
      );
      for (const value of rawSkills) {
        if (contextualSkills.has(value)) {
          skillCodes.push(value);
        } else {
          warnings.push({
            code: 'SKILL_INVALID',
            criterion: 'skill',
            value,
          });
        }
      }
    }

    return {
      query: { domainCode, specialtyCode, skillCodes },
      warnings,
    };
  }

  contextualSkillCodes(
    profiles: SearchableProfile[],
    domainCode: string,
    specialtyCode: string,
  ): Set<string> {
    const codes = new Set<string>();
    for (const profile of profiles) {
      for (const field of this.usableFields(profile)) {
        if (field.code !== domainCode) continue;
        for (const specialty of this.usableSpecialties(field)) {
          if (specialty.code !== specialtyCode) continue;
          for (const skill of specialty.skills) codes.add(skill.code);
        }
      }
    }
    return codes;
  }

  private describeQuery(
    query: CompetencyPeopleSearchQueryDto,
    profiles: SearchableProfile[],
  ): CompetencyPeopleSearchResponseDto['selectedCriteria'] {
    const labels = new Map<string, string[]>();
    if (query.domainCode && query.specialtyCode) {
      for (const profile of profiles) {
        for (const field of this.usableFields(profile)) {
          if (field.code !== query.domainCode) continue;
          for (const specialty of this.usableSpecialties(field)) {
            if (specialty.code !== query.specialtyCode) continue;
            for (const skill of specialty.skills) {
              const values = labels.get(skill.code) ?? [];
              values.push(skill.name);
              labels.set(skill.code, values);
            }
          }
        }
      }
    }
    return {
      domain: query.domainCode
        ? {
            code: query.domainCode,
            label:
              FIELD_BY_CODE.get(query.domainCode)?.name ?? query.domainCode,
          }
        : null,
      specialty: query.specialtyCode
        ? {
            code: query.specialtyCode,
            label:
              SPECIALTY_BY_CODE.get(query.specialtyCode)?.name ??
              query.specialtyCode,
          }
        : null,
      skills: query.skillCodes.map((code) => ({
        code,
        label: this.pickStableLabel(labels.get(code) ?? [], code),
      })),
    };
  }

  private buildDomainFacets(
    profiles: SearchableProfile[],
  ): CompetencyPeopleSearchFacetDto[] {
    const counts = new Map<string, number>();
    for (const profile of profiles) {
      const codes = new Set(
        this.usableFields(profile).map((field) => field.code),
      );
      for (const code of codes) counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    return this.toFacets(
      counts,
      (code) => FIELD_BY_CODE.get(code)?.name ?? code,
    );
  }

  private buildSpecialtyFacets(
    profiles: SearchableProfile[],
    domainCode: string,
  ): CompetencyPeopleSearchFacetDto[] {
    const counts = new Map<string, number>();
    for (const profile of profiles) {
      const codes = new Set<string>();
      for (const field of this.usableFields(profile)) {
        if (field.code !== domainCode) continue;
        for (const specialty of this.usableSpecialties(field)) {
          codes.add(specialty.code);
        }
      }
      for (const code of codes) counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    return this.toFacets(
      counts,
      (code) => SPECIALTY_BY_CODE.get(code)?.name ?? code,
    );
  }

  private buildSkillFacets(
    matches: Array<{ profile: SearchableProfile; fields: PresentationField[] }>,
    query: CompetencyPeopleSearchQueryDto,
  ): CompetencyPeopleSearchFacetDto[] {
    if (!query.specialtyCode) return [];
    const selected = new Set(query.skillCodes);
    const counts = new Map<string, number>();
    const labels = new Map<string, string[]>();

    for (const match of matches) {
      const personSkills = new Map<string, string[]>();
      for (const field of match.fields) {
        for (const specialty of this.usableSpecialties(field)) {
          if (specialty.code !== query.specialtyCode) continue;
          for (const skill of specialty.skills) {
            if (selected.has(skill.code)) continue;
            const skillLabels = personSkills.get(skill.code) ?? [];
            skillLabels.push(skill.name);
            personSkills.set(skill.code, skillLabels);
          }
        }
      }
      for (const [code, personLabels] of personSkills) {
        counts.set(code, (counts.get(code) ?? 0) + 1);
        labels.set(code, [...(labels.get(code) ?? []), ...personLabels]);
      }
    }

    return this.toFacets(counts, (code) =>
      this.pickStableLabel(labels.get(code) ?? [], code),
    );
  }

  findMatchingFields(
    profile: SearchableProfile,
    query: CompetencyPeopleSearchQueryDto,
  ): PresentationField[] {
    if (!query.domainCode) return [];
    return this.usableFields(profile).filter((field) => {
      if (field.code !== query.domainCode) return false;
      if (!query.specialtyCode) return true;
      const skills = this.skillsForSpecialty(field, query.specialtyCode);
      if (skills === null) return false;
      return query.skillCodes.every((code) => skills.has(code));
    });
  }

  private toPersonResult(
    profile: SearchableProfile,
    matchingFields: PresentationField[],
    query: CompetencyPeopleSearchQueryDto,
  ): CompetencyPeopleSearchPersonDto {
    const field = [...matchingFields].sort((left, right) => {
      if (left.role === right.role) return 0;
      return left.role === 'PRIMARY' ? -1 : 1;
    })[0];
    const domain = {
      code: field.code,
      label: FIELD_BY_CODE.get(field.code)?.name ?? field.label ?? field.code,
    };
    const specialtyEntry = query.specialtyCode
      ? SPECIALTY_BY_CODE.get(query.specialtyCode)
      : null;
    const specialty =
      query.specialtyCode && specialtyEntry
        ? { code: specialtyEntry.code, label: specialtyEntry.name }
        : null;
    const skillMap = query.specialtyCode
      ? (this.skillsForSpecialty(field, query.specialtyCode) ??
        new Map<string, string[]>())
      : new Map<string, string[]>();
    const skills = query.skillCodes.map((code) => ({
      code,
      label: this.pickStableLabel(skillMap.get(code) ?? [], code),
    }));
    const role = field.role;
    const photoUrl = this.photoUrlBuilder.buildPhotoUrl({
      id: profile.personId,
      edu_email: profile.eduEmail,
    } as Person);

    return {
      personId: profile.personId,
      displayName: profile.displayName,
      photoUrl,
      jobTitle: profile.jobTitle,
      domainMatchRole: role,
      matchedDomain: domain,
      matchedSpecialty: specialty,
      matchedSkills: skills,
      explanation: {
        domain: { ...domain, role },
        specialty,
        skills,
      },
    };
  }

  private comparePeople(
    left: CompetencyPeopleSearchPersonDto,
    right: CompetencyPeopleSearchPersonDto,
  ): number {
    if (left.domainMatchRole !== right.domainMatchRole) {
      return left.domainMatchRole === 'PRIMARY' ? -1 : 1;
    }
    const byName = this.spanishCollator.compare(
      left.displayName,
      right.displayName,
    );
    if (byName !== 0) return byName;
    return this.spanishCollator.compare(left.personId, right.personId);
  }

  usableFields(profile: SearchableProfile): PresentationField[] {
    return profile.presentation.fields.filter((field) =>
      FIELD_BY_CODE.has(field.code),
    );
  }

  usableSpecialties(field: PresentationField): PresentationSpecialty[] {
    return field.specialties.filter((specialty) => {
      // «Docencia» y «Asignaturas»: especialidades de docentes, válidas en
      // cualquier campo (los perfiles MC1 nunca las traen).
      if (isTeacherSpecialtyCode(specialty.code)) {
        return FIELD_BY_CODE.has(field.code);
      }
      const catalogEntry = SPECIALTY_BY_CODE.get(specialty.code);
      return catalogEntry?.parentField === field.code;
    });
  }

  skillsForSpecialty(
    field: PresentationField,
    specialtyCode: string,
  ): Map<string, string[]> | null {
    const matching = this.usableSpecialties(field).filter(
      (specialty) => specialty.code === specialtyCode,
    );
    if (matching.length === 0) return null;
    const skills = new Map<string, string[]>();
    for (const specialty of matching) {
      for (const skill of specialty.skills) {
        const labels = skills.get(skill.code) ?? [];
        labels.push(skill.name);
        skills.set(skill.code, labels);
      }
    }
    return skills;
  }

  private toFacets(
    counts: Map<string, number>,
    labelFor: (code: string) => string,
  ): CompetencyPeopleSearchFacetDto[] {
    return [...counts]
      .filter(([, count]) => count > 0)
      .map(([code, count]) => ({ code, label: labelFor(code), count }))
      .sort((left, right) => {
        if (left.count !== right.count) return right.count - left.count;
        const byLabel = this.spanishCollator.compare(left.label, right.label);
        return byLabel || this.spanishCollator.compare(left.code, right.code);
      });
  }

  pickStableLabel(labels: string[], fallback: string): string {
    const counts = new Map<string, number>();
    for (const raw of labels) {
      const label = String(raw ?? '').trim();
      if (label) counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return (
      [...counts].sort((left, right) => {
        if (left[1] !== right[1]) return right[1] - left[1];
        return this.spanishCollator.compare(left[0], right[0]);
      })[0]?.[0] ?? fallback
    );
  }

  private parseSkillCodes(raw: SearchInput['skills']): string[] {
    const values = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
    const result: string[] = [];
    const seen = new Set<string>();
    for (const value of values) {
      for (const part of String(value).split(',')) {
        const code = part.trim();
        if (code && !seen.has(code)) {
          seen.add(code);
          result.push(code);
        }
      }
    }
    return result;
  }

  private clean(value: string | null | undefined): string | null {
    const cleaned = String(value ?? '').trim();
    return cleaned || null;
  }

  private toPositiveInteger(
    value: string | number | null | undefined,
    fallback: number,
  ): number {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
  }
}
