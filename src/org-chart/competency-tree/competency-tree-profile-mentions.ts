/**
 * Menciones del perfil para el buscador de skills (10-dic-2026).
 *
 * Además de las skills consolidadas del perfil MC1 (el catálogo), un término
 * libre («IA», «Excel») busca en lo que el perfil y la hoja de vida dicen y la
 * consolidación no conservó como skill:
 *
 * - `tool`: las herramientas del perfil MC1 (`fields[].tools`) de los campos
 *   que el explorador usa (`usableFields`).
 * - `cv`: las skills extraídas de la hoja de vida (extracción activa y
 *   terminada): su nombre normalizado y el original, tal como lo escribió la
 *   persona.
 *
 * Reglas:
 * - Solo cuentan para los TÉRMINOS (`terms=`, «Todas las skills con «X»»). No
 *   son opciones del autocompletado ni identidades del catálogo: no se pueden
 *   elegir como skill exacta ni cambian el explorador.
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

export type ProfileMention = {
  /** `mencion|<texto normalizado>`; nunca es una clave de skill del catálogo. */
  key: string;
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

export const MENTION_KEY_PREFIX = 'mencion|';
/** Dominio sintético de las menciones en las respuestas (no es de MC1). */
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
  key: string;
  labels: string[];
  names: Set<string>;
  people: Map<string, Set<ProfileMentionSource>>;
};

function mentionText(value: string | null | undefined): string | null {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length >= MIN_MENTION_LENGTH && text.length <= MAX_MENTION_LENGTH
    ? text
    : null;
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
 * Menciones de las personas del universo, unificadas por texto normalizado:
 * «Moodle» como herramienta y como skill de la hoja de vida es una mención.
 */
export function buildProfileMentions(
  tools: Iterable<{ personId: string; tool: string }>,
  cvSkills: Iterable<CvSkillMention>,
  allowedPersonIds: ReadonlySet<string>,
): ProfileMention[] {
  const drafts = new Map<string, Draft>();
  const add = (
    personId: string,
    source: ProfileMentionSource,
    label: string | null,
    alias: string | null,
  ) => {
    if (!label || !allowedPersonIds.has(personId)) return;
    const key = `${MENTION_KEY_PREFIX}${normalizeSearchText(label)}`;
    const draft = drafts.get(key) ?? {
      key,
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
    drafts.set(key, draft);
  };

  for (const { personId, tool } of tools) {
    const text = mentionText(tool);
    add(personId, 'tool', text, null);
  }
  for (const skill of cvSkills) {
    const name = mentionText(skill.name) ?? mentionText(skill.originalName);
    add(skill.personId, 'cv', name, mentionText(skill.originalName));
  }

  return [...drafts.values()].map((draft) => {
    const label = stableLabel(draft.labels);
    return {
      key: draft.key,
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
 * Sin términos no hay menciones: solo cuentan para un término escrito.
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
