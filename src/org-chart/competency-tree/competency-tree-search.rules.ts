/**
 * Reglas puras de la búsqueda de skills en el árbol (fase 2).
 *
 * No hay aquí ningún matching de competencias: eso lo hace
 * `CompetencyPeopleSearchService.findMatchingFields`. Este módulo solo:
 * - lee y escribe la identidad exacta de una skill `(dominio, especialidad, skill)`;
 * - agrupa las skills por su contexto dominio/especialidad;
 * - filtra por nombre;
 * - cuenta por rama y por coordinación sobre las ubicaciones de la fase 1;
 * - ordena la lista por coordinación.
 */
import { PROFESSIONAL_FIELDS } from '../../mc-pipeline/catalog/professional-fields';
import {
  SPECIALTY_BY_CODE,
  resolveToKnownSpecialtyCode,
} from '../../mc-pipeline/catalog/specialties-visual-education';
import type { CompetencyPeopleSearchQueryDto } from '../dto/competency-people-search.response.dto';
import type {
  CompetencyTreeCoordinationCountDto,
  CompetencyTreeCoordinationRefDto,
  CompetencyTreeWarningDto,
} from '../dto/competency-tree-search.response.dto';
import type { PersonLocationDto } from '../dto/person-locations.response.dto';
import { locationNodeKey } from '../locations/org-chart-person-location.graph';
import { isTeacherSpecialtyCode } from './competency-tree-teachers';

export const SKILL_KEY_SEPARATOR = '|';
/** Tope de skills simultáneas (AND); más allá se ignoran con aviso. */
export const MAX_TREE_SKILLS = 12;
export const TREE_PAGE_SIZE_DEFAULT = 50;
/** Igual que el explorador: como máximo 50 personas por página. */
export const TREE_PAGE_SIZE_MAX = 50;
export const SKILL_OPTIONS_DEFAULT = 20;
export const SKILL_OPTIONS_MAX = 50;
const MAX_KEY_LENGTH = 300;
const MAX_NAME_QUERY_LENGTH = 120;

export const FIELD_BY_CODE = new Map(
  PROFESSIONAL_FIELDS.map((field) => [field.code, field] as const),
);

export type SkillIdentity = {
  domainCode: string;
  specialtyCode: string;
  skillCode: string;
};

export function buildSkillKey(identity: SkillIdentity): string {
  return [identity.domainCode, identity.specialtyCode, identity.skillCode].join(
    SKILL_KEY_SEPARATOR,
  );
}

/**
 * `DOMINIO|ESPECIALIDAD|skill`. El código de skill puede contener el
 * separador: todo lo que sigue a la segunda barra es la skill.
 */
export function parseSkillKey(raw: string): SkillIdentity | null {
  const value = String(raw ?? '').trim();
  if (!value || value.length > MAX_KEY_LENGTH) return null;
  const first = value.indexOf(SKILL_KEY_SEPARATOR);
  const second = value.indexOf(SKILL_KEY_SEPARATOR, first + 1);
  if (first <= 0 || second <= first + 1) return null;
  const domainCode = value.slice(0, first).trim();
  const specialtyCode = value.slice(first + 1, second).trim();
  const skillCode = value.slice(second + 1).trim();
  if (!domainCode || !specialtyCode || !skillCode) return null;
  return { domainCode, specialtyCode, skillCode };
}

/** Acepta `skills` repetido o separado por comas; deduplica en orden. */
export function readSkillKeyValues(
  raw: string | string[] | null | undefined,
): string[] {
  const values = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    for (const part of String(value).split(',')) {
      const key = part.trim();
      if (key && !seen.has(key)) {
        seen.add(key);
        result.push(key);
      }
    }
  }
  return result;
}

/**
 * Canonicaliza el filtro avanzado dominio/especialidad con las mismas reglas
 * que el explorador: la especialidad exige dominio y debe pertenecer a él.
 */
export function canonicalizeContextFilter(
  rawDomain: string | null | undefined,
  rawSpecialty: string | null | undefined,
): {
  domainCode: string | null;
  specialtyCode: string | null;
  warnings: CompetencyTreeWarningDto[];
} {
  const warnings: CompetencyTreeWarningDto[] = [];
  const domainRaw = String(rawDomain ?? '').trim() || null;
  const specialtyRaw = String(rawSpecialty ?? '').trim() || null;
  const domainCode =
    domainRaw && FIELD_BY_CODE.has(domainRaw) ? domainRaw : null;
  if (domainRaw && !domainCode) {
    warnings.push({ code: 'DOMAIN_INVALID', value: domainRaw });
  }
  let specialtyCode: string | null = null;
  if (specialtyRaw && !domainCode) {
    warnings.push({ code: 'SPECIALTY_REQUIRES_DOMAIN', value: specialtyRaw });
  } else if (specialtyRaw && domainCode) {
    const resolved = resolveToKnownSpecialtyCode(specialtyRaw);
    const specialty = resolved ? SPECIALTY_BY_CODE.get(resolved) : null;
    if (!specialty) {
      warnings.push({ code: 'SPECIALTY_INVALID', value: specialtyRaw });
    } else if (specialty.parentField !== domainCode) {
      warnings.push({ code: 'SPECIALTY_OUTSIDE_DOMAIN', value: specialtyRaw });
    } else {
      specialtyCode = specialty.code;
    }
  }
  return { domainCode, specialtyCode, warnings };
}

/** Tope de criterios simultáneos (skills + contextos + términos), con AND. */
export const MAX_TREE_CRITERIA = 12;
export const MAX_TERM_LENGTH = 120;
/** Skills de un término que se describen en la respuesta (el resto se cuenta). */
export const TERM_SKILLS_LISTED = 30;

export type ContextIdentity = {
  key: string;
  domainCode: string;
  specialtyCode: string | null;
};

/**
 * Criterio de contexto: `DOMINIO` o `DOMINIO|ESPECIALIDAD`, con las mismas
 * reglas de catálogo que el filtro avanzado. `null` si no es válido.
 */
export function parseContextKey(raw: string): ContextIdentity | null {
  const value = String(raw ?? '').trim();
  if (!value || value.length > MAX_KEY_LENGTH) return null;
  const [domainCode, specialtyCode, ...rest] = value
    .split(SKILL_KEY_SEPARATOR)
    .map((part) => part.trim());
  if (rest.length > 0 || !domainCode || !FIELD_BY_CODE.has(domainCode)) {
    return null;
  }
  if (specialtyCode === undefined) {
    return { key: domainCode, domainCode, specialtyCode: null };
  }
  const specialty = SPECIALTY_BY_CODE.get(specialtyCode);
  const teaching = isTeacherSpecialtyCode(specialtyCode);
  if (!teaching && (!specialty || specialty.parentField !== domainCode)) {
    return null;
  }
  return {
    key: `${domainCode}${SKILL_KEY_SEPARATOR}${specialtyCode}`,
    domainCode,
    specialtyCode,
  };
}

/**
 * Términos libres (`terms=` repetido; sin partir por comas, porque el texto
 * puede tenerlas). Deduplica sin distinguir tildes ni mayúsculas.
 */
export function readTermValues(
  raw: string | string[] | null | undefined,
): string[] {
  const values = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const text = String(value ?? '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, MAX_TERM_LENGTH);
    const key = normalizeSearchText(text);
    if (key.length < 2 || seen.has(key)) continue;
    seen.add(key);
    result.push(text);
  }
  return result;
}

/** La especialidad de una clave debe existir en el catálogo y bajo su dominio. */
export function catalogAcceptsContext(identity: SkillIdentity): boolean {
  if (!FIELD_BY_CODE.has(identity.domainCode)) return false;
  // «Docencia» y «Asignaturas» (skills de docentes) valen en cualquier campo.
  if (isTeacherSpecialtyCode(identity.specialtyCode)) return true;
  const specialty = SPECIALTY_BY_CODE.get(identity.specialtyCode);
  return specialty?.parentField === identity.domainCode;
}

/**
 * Agrupa por contexto exacto `dominio/especialidad`. Cada grupo es una
 * consulta del explorador (`D + S + {K…}`): sus skills deben estar en una
 * misma ocurrencia de ese contexto. Grupos distintos se combinan con AND.
 */
export function groupSkillsByContext(
  skills: SkillIdentity[],
): CompetencyPeopleSearchQueryDto[] {
  const groups = new Map<string, CompetencyPeopleSearchQueryDto>();
  for (const skill of skills) {
    const contextKey = `${skill.domainCode}${SKILL_KEY_SEPARATOR}${skill.specialtyCode}`;
    const group = groups.get(contextKey) ?? {
      domainCode: skill.domainCode,
      specialtyCode: skill.specialtyCode,
      skillCodes: [],
    };
    if (!group.skillCodes.includes(skill.skillCode)) {
      group.skillCodes.push(skill.skillCode);
    }
    groups.set(contextKey, group);
  }
  return [...groups.values()];
}

/** Minúsculas, sin tildes y con espacios simples. */
export function normalizeSearchText(value: string | null | undefined): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanNameQuery(raw: string | null | undefined): string | null {
  const value = String(raw ?? '')
    .trim()
    .slice(0, MAX_NAME_QUERY_LENGTH);
  return value.length >= 2 ? value : null;
}

/** Todas las palabras de la consulta aparecen en el nombre. */
export function nameMatches(
  displayName: string,
  query: string | null,
): boolean {
  if (!query) return true;
  const name = normalizeSearchText(displayName);
  return normalizeSearchText(query)
    .split(' ')
    .filter(Boolean)
    .every((token) => name.includes(token));
}

export function toCoordinationRef(
  location: PersonLocationDto | null,
): CompetencyTreeCoordinationRefDto {
  if (!location) {
    return {
      kind: 'unlocated',
      areaName: null,
      headPersonId: null,
      headName: null,
    };
  }
  const coordination = location.coordination;
  if (!coordination) {
    return { kind: 'none', areaName: null, headPersonId: null, headName: null };
  }
  return {
    kind: coordination.kind,
    areaName: coordination.areaName,
    headPersonId: coordination.headPersonId,
    headName:
      location.path.find((step) => step.personId === coordination.headPersonId)
        ?.name || null,
  };
}

export function coordinationRefKey(
  ref: CompetencyTreeCoordinationRefDto,
): string {
  return [ref.kind, ref.areaName ?? '', ref.headPersonId ?? ''].join('#');
}

const GROUP_RANK: Record<CompetencyTreeCoordinationRefDto['kind'], number> = {
  direction: 0,
  coordination: 1,
  none: 2,
  unlocated: 3,
};

const collator = new Intl.Collator('es', {
  numeric: true,
  sensitivity: 'base',
});

export function compareCoordinationRefs(
  left: CompetencyTreeCoordinationRefDto,
  right: CompetencyTreeCoordinationRefDto,
): number {
  if (left.kind !== right.kind) {
    return GROUP_RANK[left.kind] - GROUP_RANK[right.kind];
  }
  const byArea = collator.compare(left.areaName ?? '', right.areaName ?? '');
  if (byArea !== 0) return byArea;
  return collator.compare(left.headPersonId ?? '', right.headPersonId ?? '');
}

export type LocatedMatch = {
  personId: string;
  locations: PersonLocationDto[];
};

/**
 * nodeKey → personas DISTINTAS con coincidencia por debajo del nodo. Una
 * persona con dos posiciones bajo el mismo nodo cuenta una vez; con
 * posiciones en dos ramas cuenta en ambas. El nodo propio no cuenta (ni la
 * propia persona cuando reaparece por encima de sí misma).
 */
export function computeBranchCounts(
  matches: LocatedMatch[],
): Record<string, number> {
  const peopleByNode = new Map<string, Set<string>>();
  for (const match of matches) {
    for (const location of match.locations) {
      const ancestors = location.path.slice(0, -1);
      for (const step of ancestors) {
        if (step.personId === match.personId) continue;
        const key = locationNodeKey(step);
        const people = peopleByNode.get(key) ?? new Set<string>();
        people.add(match.personId);
        peopleByNode.set(key, people);
      }
    }
  }
  const result: Record<string, number> = {};
  for (const [key, people] of peopleByNode) result[key] = people.size;
  return result;
}

/** Personas distintas por coordinación (las no ubicadas forman su grupo). */
export function computeCoordinationCounts(
  matches: LocatedMatch[],
): CompetencyTreeCoordinationCountDto[] {
  const byKey = new Map<
    string,
    { ref: CompetencyTreeCoordinationRefDto; people: Set<string> }
  >();
  for (const match of matches) {
    const refs =
      match.locations.length === 0
        ? [toCoordinationRef(null)]
        : match.locations.map((location) => toCoordinationRef(location));
    for (const ref of refs) {
      const key = coordinationRefKey(ref);
      const entry = byKey.get(key) ?? { ref, people: new Set<string>() };
      entry.people.add(match.personId);
      byKey.set(key, entry);
    }
  }
  return [...byKey.values()]
    .map(({ ref, people }) => ({ ...ref, count: people.size }))
    .sort((left, right) => compareCoordinationRefs(left, right));
}

export function toPositiveInteger(
  value: string | number | null | undefined,
  fallback: number,
): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function compareNames(left: string, right: string): number {
  return collator.compare(left, right);
}
