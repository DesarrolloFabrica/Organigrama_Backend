/**
 * Menciones del perfil para el buscador de skills (10-dic-2026).
 *
 * Además de las skills consolidadas del perfil MC1 (el catálogo), lo que se
 * escribe («IA», «Excel») busca en lo que el perfil y la hoja de vida dicen y
 * la consolidación no conservó como skill:
 *
 * - `tool`: las herramientas del perfil MC1 (`fields[].tools`) de los campos
 *   que el explorador usa (`usableFields`). Su área es la de ese campo.
 * - `cv`: las skills extraídas de la hoja de vida (extracción activa y
 *   terminada): su nombre normalizado y el original. Su área es el campo
 *   principal del perfil de la persona.
 *
 * Reglas:
 * - Una mención es un texto EN UN ÁREA: «Inteligencia Artificial» de los
 *   perfiles de software y la de los de diseño son dos menciones, cada una con
 *   el color de su área.
 * - Criterio elegible por área (`DOMINIO|MENCION|texto`): las personas de esa
 *   área que mencionan lo escrito. Se resuelve en cada consulta, como un
 *   término; no es una identidad del catálogo MC1 ni cambia el explorador.
 * - Coinciden solo por palabras completas (`indexMentionDocument`), con el
 *   mismo léxico que las skills.
 * - Personas: solo las del universo autorizado (`U0`) que ya cargó el motor.
 * - El texto de evidencia de la hoja de vida NO se usa: es un fragmento
 *   literal, más ruidoso y más delicado de exponer.
 */
import { normalizeSearchText } from './competency-tree-search.rules';
import {
  indexMentionDocument,
  scoreSkillDocument,
  type IndexedSkillDocument,
  type ParsedSkillQuery,
  type SkillQueryTerm,
  type SkillTermMatch,
} from './competency-tree-skill-search';

export type ProfileMentionSource = 'tool' | 'cv';

/** Una skill de la hoja de vida de una persona, como la lee el motor. */
export type CvSkillMention = {
  personId: string;
  /** Nombre normalizado del inventario (`cv_skill.normalized_name`). */
  name: string;
  /** Nombre tal como se extrajo de la hoja de vida. */
  originalName: string | null;
};

/** Una herramienta del perfil MC1, con el campo (área) en que aparece. */
export type ToolMention = {
  personId: string;
  tool: string;
  domainCode: string;
};

export type ProfileMention = {
  /** `DOMINIO|MENCION|texto`: el criterio de esa área para ese texto. */
  key: string;
  domainCode: string;
  label: string;
  doc: IndexedSkillDocument;
  /** Persona → fuentes en que la menciona. */
  people: Map<string, Set<ProfileMentionSource>>;
};

export type RankedMention = {
  mention: ProfileMention;
  score: number;
  match: SkillTermMatch[];
};

/** Menciones de un área que cumplen una consulta: una opción elegible. */
export type MentionArea = {
  domainCode: string;
  mentions: RankedMention[];
  people: Set<string>;
  score: number;
};

/** Segmento central de la clave de un criterio de menciones. */
export const MENTION_SPECIALTY_CODE = 'MENCION';
/** Área de quien no tiene campo utilizable en su perfil (no es de MC1). */
export const MENTION_DOMAIN = {
  code: 'MENCIONES_PERFIL',
  label: 'Perfil y hoja de vida',
} as const;

const MIN_MENTION_LENGTH = 2;
const MAX_MENTION_LENGTH = 120;

const SOURCE_LABEL: Record<ProfileMentionSource, string> = {
  tool: 'Herramienta del perfil',
  cv: 'Hoja de vida',
};

const collator = new Intl.Collator('es', { sensitivity: 'base' });

type Draft = {
  domainCode: string;
  normalized: string;
  labels: string[];
  names: Set<string>;
  people: Map<string, Set<ProfileMentionSource>>;
};

function mentionText(value: string | null | undefined): string | null {
  const text = String(value ?? '')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length >= MIN_MENTION_LENGTH && text.length <= MAX_MENTION_LENGTH
    ? text
    : null;
}

/** Clave del criterio de menciones de un área para un texto. */
export function mentionAreaKey(domainCode: string, text: string): string {
  return `${domainCode}|${MENTION_SPECIALTY_CODE}|${mentionText(text) ?? ''}`;
}

/** `{ domainCode, text }` si la clave es de menciones; si no, `null`. */
export function parseMentionKey(
  key: string,
): { domainCode: string; text: string } | null {
  const parts = String(key ?? '').split('|');
  if (parts.length < 3 || parts[1] !== MENTION_SPECIALTY_CODE) return null;
  const domainCode = parts[0].trim();
  const text = mentionText(parts.slice(2).join(' '));
  if (!/^[A-Z][A-Z0-9_]*$/.test(domainCode) || !text) return null;
  return { domainCode, text };
}

/** El nombre más repetido; a igualdad, el primero en orden alfabético. */
function stableLabel(labels: string[]): string {
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  return [...counts].sort(
    (left, right) => right[1] - left[1] || collator.compare(left[0], right[0]),
  )[0][0];
}

/**
 * Menciones de las personas del universo, unificadas por área y texto
 * normalizado: «Moodle» como herramienta y como skill de la hoja de vida, en
 * la misma área, es una mención.
 *
 * `cvDomainOf` da el área de las skills de la hoja de vida de una persona.
 */
export function buildProfileMentions(
  tools: Iterable<ToolMention>,
  cvSkills: Iterable<CvSkillMention>,
  allowedPersonIds: ReadonlySet<string>,
  cvDomainOf: (personId: string) => string | null = () => null,
): ProfileMention[] {
  const drafts = new Map<string, Draft>();
  const add = (
    personId: string,
    domainCode: string | null,
    source: ProfileMentionSource,
    label: string | null,
    alias: string | null,
  ) => {
    if (!label || !allowedPersonIds.has(personId)) return;
    const area = domainCode || MENTION_DOMAIN.code;
    const normalized = normalizeSearchText(label);
    const id = `${area}|${normalized}`;
    const draft = drafts.get(id) ?? {
      domainCode: area,
      normalized,
      labels: [],
      names: new Set<string>(),
      people: new Map<string, Set<ProfileMentionSource>>(),
    };
    draft.labels.push(label);
    draft.names.add(label);
    if (alias) draft.names.add(alias);
    const sources = draft.people.get(personId) ?? new Set();
    sources.add(source);
    draft.people.set(personId, sources);
    drafts.set(id, draft);
  };

  for (const { personId, tool, domainCode } of tools) {
    add(personId, domainCode, 'tool', mentionText(tool), null);
  }
  for (const skill of cvSkills) {
    const name = mentionText(skill.name) ?? mentionText(skill.originalName);
    add(
      skill.personId,
      cvDomainOf(skill.personId),
      'cv',
      name,
      mentionText(skill.originalName),
    );
  }

  return [...drafts.values()].map((draft) => {
    const label = stableLabel(draft.labels);
    return {
      key: mentionAreaKey(draft.domainCode, draft.normalized),
      domainCode: draft.domainCode,
      label,
      doc: indexMentionDocument({ label, names: [...draft.names] }),
      people: draft.people,
    };
  });
}

/**
 * Formas del léxico (no lo escrito) demasiado generales para texto libre: en
 * una hoja de vida «software» casi siempre es usar un programa («software
 * contable», «software de edición de video»), no programar. En el catálogo
 * se conservan.
 */
const GENERIC_MENTION_FORMS = new Set(['software']);

function withoutGenericForms(term: SkillQueryTerm): SkillQueryTerm {
  return {
    ...term,
    variants: term.variants.filter(
      (variant) =>
        variant.kind === 'direct' ||
        !GENERIC_MENTION_FORMS.has(variant.words.join(' ')),
    ),
  };
}

/** La consulta para las menciones: la misma, sin las formas generales. */
function mentionQuery(query: ParsedSkillQuery): ParsedSkillQuery {
  return {
    ...query,
    terms: query.terms.map(withoutGenericForms),
    completion: query.completion
      ? {
          head: query.completion.head.map(withoutGenericForms),
          term: withoutGenericForms(query.completion.term),
        }
      : null,
  };
}

/**
 * Menciones que cumplen la consulta, por puntuación, personas y etiqueta.
 * Sin términos no hay menciones: solo cuentan para un texto escrito.
 */
export function rankProfileMentions(
  mentions: Iterable<ProfileMention>,
  parsed: ParsedSkillQuery,
): RankedMention[] {
  if (parsed.terms.length === 0) return [];
  const query = mentionQuery(parsed);
  const ranked: RankedMention[] = [];
  for (const mention of mentions) {
    const result = scoreSkillDocument(mention.doc, query);
    if (!result) continue;
    ranked.push({ mention, score: result.score, match: result.matches });
  }
  return ranked.sort(
    (left, right) =>
      right.score - left.score ||
      right.mention.people.size - left.mention.people.size ||
      collator.compare(left.mention.label, right.mention.label) ||
      collator.compare(left.mention.key, right.mention.key),
  );
}

/**
 * Menciones agrupadas por área: una opción por área, con sus personas y la
 * mejor puntuación. Orden: personas, puntuación y código de área.
 */
export function groupMentionsByArea(ranked: RankedMention[]): MentionArea[] {
  const areas = new Map<string, MentionArea>();
  for (const item of ranked) {
    const code = item.mention.domainCode;
    const area = areas.get(code) ?? {
      domainCode: code,
      mentions: [],
      people: new Set<string>(),
      score: 0,
    };
    area.mentions.push(item);
    for (const person of item.mention.people.keys()) area.people.add(person);
    area.score = Math.max(area.score, item.score);
    areas.set(code, area);
  }
  return [...areas.values()].sort(
    (left, right) =>
      right.people.size - left.people.size ||
      right.score - left.score ||
      collator.compare(left.domainCode, right.domainCode),
  );
}

/** «Herramienta del perfil», «Hoja de vida» o ambas. */
export function describeMentionSources(
  sources: Iterable<ProfileMentionSource>,
): string {
  const set = new Set(sources);
  return (['tool', 'cv'] as const)
    .filter((source) => set.has(source))
    .map((source) => SOURCE_LABEL[source])
    .join(' y ');
}

/** Todas las fuentes de una mención, entre todas sus personas. */
export function mentionSources(
  mention: ProfileMention,
): Set<ProfileMentionSource> {
  const all = new Set<ProfileMentionSource>();
  for (const sources of mention.people.values()) {
    for (const source of sources) all.add(source);
  }
  return all;
}
