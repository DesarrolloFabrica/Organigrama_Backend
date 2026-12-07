/**
 * Búsqueda textual del autocompletado de skills del árbol.
 *
 * Reglas:
 * - La consulta se parte en TÉRMINOS; todos deben cumplirse (AND), en
 *   cualquier orden. «ux/ui» es un término con dos alternativas (OR).
 * - Cada término se compara por palabras, sin tildes ni mayúsculas:
 *   palabra exacta (también singular/plural) > inicio de palabra > dentro de
 *   una palabra (solo con 4+ letras y solo con lo escrito, nunca con el léxico).
 *   Así «IA» no encuentra «social» ni «experiencia».
 * - Se busca en el nombre de la skill (todas las variantes publicadas), en su
 *   código (en inglés), en su especialidad y en su dominio, con pesos
 *   decrecientes.
 * - El léxico (`competency-tree-skill-lexicon.ts`) amplía cada término con
 *   equivalentes y relacionados, con menos peso que lo escrito.
 * - Cada coincidencia dice por qué coincidió (`SkillTermMatch`).
 *
 * No decide quién tiene una skill ni cambia identidades: solo ordena y filtra
 * las opciones del catálogo autorizado.
 */
import { normalizeSearchText } from './competency-tree-search.rules';
import {
  SKILL_LEXICON,
  SKILL_LEXICON_VERSION,
  type SkillLexiconEntry,
} from './competency-tree-skill-lexicon';

export type SkillMatchField = 'skill' | 'skillCode' | 'specialty' | 'domain';

export type SkillTermMatch = {
  /** El término tal como se interpretó de la consulta. */
  term: string;
  /** Dónde coincidió. */
  field: SkillMatchField;
  /** Forma del léxico que coincidió; `null` si coincidió lo escrito. */
  via: string | null;
};

type VariantKind = 'direct' | 'equivalent' | 'related';

export type SkillQueryVariant = {
  /** Palabras normalizadas, sin palabras vacías. */
  words: string[];
  /** Forma legible (la escrita o la del léxico). */
  form: string;
  kind: VariantKind;
};

export type SkillQueryTerm = {
  text: string;
  variants: SkillQueryVariant[];
};

export type ParsedSkillQuery = {
  normalized: string;
  terms: SkillQueryTerm[];
  lexiconVersion: string;
};

export type SkillSearchDocument = {
  /** Nombre que se muestra. */
  label: string;
  /** Todas las variantes de nombre publicadas para esa identidad. */
  names: string[];
  skillCode: string;
  specialty: { code: string; label: string };
  domain: { code: string; label: string };
};

type IndexedField = {
  field: SkillMatchField;
  weight: number;
  /** Cada texto del campo, como lista de palabras. */
  texts: string[][];
};

export type IndexedSkillDocument = {
  label: string;
  fields: IndexedField[];
};

export type SkillSearchScore = {
  score: number;
  matches: SkillTermMatch[];
};

const FIELD_WEIGHT: Record<SkillMatchField, number> = {
  skill: 1,
  skillCode: 0.8,
  specialty: 0.6,
  domain: 0.45,
};

const VARIANT_WEIGHT: Record<VariantKind, number> = {
  direct: 1,
  equivalent: 0.75,
  related: 0.6,
};

const EXACT = 100;
const PREFIX = 85;
const INFIX = 50;
const MIN_INFIX_LENGTH = 4;
/** Lo escrito coincide por inicio de palabra desde 2 letras; el léxico, desde 4 («BI» no es «bienestar»). */
const MIN_PREFIX_LENGTH: Record<VariantKind, number> = {
  direct: 2,
  equivalent: 4,
  related: 4,
};
/** Bonificación cuando el nombre empieza por toda la consulta. */
const LABEL_PREFIX_BONUS = 25;

/** Se ignoran en la consulta; en los textos del catálogo no estorban. */
const STOPWORDS = new Set([
  'a',
  'al',
  'con',
  'de',
  'del',
  'e',
  'el',
  'en',
  'la',
  'las',
  'lo',
  'los',
  'o',
  'para',
  'por',
  'u',
  'un',
  'una',
  'y',
  'and',
  'for',
  'in',
  'of',
  'on',
  'or',
  'the',
  'to',
  'with',
]);

/**
 * Palabras de un texto. Un guion une y separa a la vez: «e-learning» da
 * `elearning`, `e` y `learning`, para que coincida con cualquier escritura.
 */
function textWords(value: string): string[] {
  const words: string[] = [];
  for (const chunk of normalizeSearchText(value).split(/[^a-z0-9-]+/)) {
    const parts = chunk.split('-').filter(Boolean);
    if (parts.length === 0) continue;
    if (parts.length > 1) words.push(parts.join(''));
    words.push(...parts);
  }
  return words;
}

/** Palabras de un fragmento de la consulta: el guion solo une. */
function queryWords(value: string): string[] {
  return normalizeSearchText(value)
    .split(/[^a-z0-9-]+/)
    .map((chunk) => chunk.replace(/-/g, ''))
    .filter(Boolean);
}

function withoutStopwords(words: string[]): string[] {
  return words.filter((word) => !STOPWORDS.has(word));
}

/** Singular aproximado (es/en): «diseños» → «diseno», «redes» → «red». */
function fold(word: string): string {
  if (word.length > 4 && word.endsWith('es')) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s')) return word.slice(0, -1);
  return word;
}

function wordScore(query: string, token: string, kind: VariantKind): number {
  if (token === query || fold(token) === fold(query)) return EXACT;
  const minPrefix = MIN_PREFIX_LENGTH[kind];
  if (query.length >= minPrefix && token.startsWith(query)) return PREFIX;
  const folded = fold(query);
  if (
    folded !== query &&
    folded.length >= Math.max(3, minPrefix) &&
    token.startsWith(folded)
  ) {
    return PREFIX;
  }
  if (
    kind === 'direct' &&
    query.length >= MIN_INFIX_LENGTH &&
    token.includes(query)
  ) {
    return INFIX;
  }
  return 0;
}

/** Todas las palabras dentro de un mismo texto; vale la más débil. */
function phraseScore(
  words: string[],
  text: string[],
  kind: VariantKind,
): number {
  let weakest = Infinity;
  for (const word of words) {
    let best = 0;
    for (const token of text) {
      best = Math.max(best, wordScore(word, token, kind));
      if (best === EXACT) break;
    }
    if (best === 0) return 0;
    weakest = Math.min(weakest, best);
  }
  return weakest === Infinity ? 0 : weakest;
}

type LexiconIndex = {
  byForm: Map<string, SkillLexiconEntry[]>;
  maxWords: number;
};

function lexiconKey(form: string): string {
  return queryWords(form).join(' ');
}

function buildLexiconIndex(
  entries: readonly SkillLexiconEntry[],
): LexiconIndex {
  const byForm = new Map<string, SkillLexiconEntry[]>();
  let maxWords = 1;
  for (const entry of entries) {
    for (const form of entry.terms) {
      const key = lexiconKey(form);
      if (!key) continue;
      maxWords = Math.max(maxWords, key.split(' ').length);
      const list = byForm.get(key) ?? [];
      if (!list.includes(entry)) list.push(entry);
      byForm.set(key, list);
    }
  }
  return { byForm, maxWords };
}

const DEFAULT_INDEX = buildLexiconIndex(SKILL_LEXICON);

/** Variantes del léxico para una forma escrita (sin la propia forma). */
function lexiconVariants(
  key: string,
  index: LexiconIndex,
): SkillQueryVariant[] {
  const entries = index.byForm.get(key) ?? [];
  const variants: SkillQueryVariant[] = [];
  const add = (form: string, kind: VariantKind) => {
    const words = withoutStopwords(queryWords(form));
    if (words.length === 0 || words.join(' ') === key) return;
    variants.push({ words, form, kind });
  };
  for (const entry of entries) {
    for (const form of entry.terms) add(form, 'equivalent');
    for (const form of entry.related ?? []) add(form, 'related');
  }
  return variants;
}

/** Quita variantes repetidas, conservando la de más peso. */
function dedupeVariants(variants: SkillQueryVariant[]): SkillQueryVariant[] {
  const best = new Map<string, SkillQueryVariant>();
  for (const variant of variants) {
    const key = variant.words.join(' ');
    const current = best.get(key);
    if (
      !current ||
      VARIANT_WEIGHT[variant.kind] > VARIANT_WEIGHT[current.kind]
    ) {
      best.set(key, variant);
    }
  }
  return [...best.values()];
}

function directTerm(
  text: string,
  alternatives: string[],
  index: LexiconIndex,
  keepStopwords: boolean,
): SkillQueryTerm | null {
  const variants: SkillQueryVariant[] = [];
  for (const alternative of alternatives) {
    const all = queryWords(alternative);
    const words = keepStopwords ? all : withoutStopwords(all);
    if (words.length === 0) continue;
    variants.push({ words, form: alternative, kind: 'direct' });
    variants.push(...lexiconVariants(all.join(' '), index));
  }
  return variants.length > 0
    ? { text, variants: dedupeVariants(variants) }
    : null;
}

/**
 * Interpreta la consulta. Primero reconoce frases del léxico («experiencia
 * de usuario», «base de datos»), después palabras sueltas; «a/b» son
 * alternativas de un mismo término.
 */
export function parseSkillQuery(
  raw: string | null | undefined,
  index: LexiconIndex = DEFAULT_INDEX,
): ParsedSkillQuery {
  const normalized = normalizeSearchText(raw);
  const chunks = normalized
    .replace(/\s*\/\s*/g, '/')
    .split(' ')
    .filter(Boolean);
  const build = (keepStopwords: boolean): SkillQueryTerm[] => {
    const terms: SkillQueryTerm[] = [];
    let i = 0;
    while (i < chunks.length) {
      let consumed = 0;
      for (
        let n = Math.min(index.maxWords, chunks.length - i);
        n >= 2;
        n -= 1
      ) {
        const slice = chunks.slice(i, i + n);
        if (slice.some((chunk) => chunk.includes('/'))) continue;
        const key = queryWords(slice.join(' ')).join(' ');
        if (index.byForm.has(key)) {
          const term = directTerm(
            slice.join(' '),
            [slice.join(' ')],
            index,
            keepStopwords,
          );
          if (term) terms.push(term);
          consumed = n;
          break;
        }
      }
      if (consumed === 0) {
        const chunk = chunks[i];
        const alternatives = chunk.split('/').filter(Boolean);
        const term = directTerm(chunk, alternatives, index, keepStopwords);
        if (term) terms.push(term);
        consumed = 1;
      }
      i += consumed;
    }
    return terms;
  };
  let terms = build(false);
  // Solo palabras vacías («de»): se buscan tal cual.
  if (terms.length === 0 && chunks.length > 0) terms = build(true);
  return { normalized, terms, lexiconVersion: SKILL_LEXICON_VERSION };
}

export function indexSkillDocument(
  doc: SkillSearchDocument,
): IndexedSkillDocument {
  const names = [...new Set([doc.label, ...doc.names].filter(Boolean))];
  return {
    label: normalizeSearchText(doc.label),
    fields: [
      {
        field: 'skill',
        weight: FIELD_WEIGHT.skill,
        texts: names.map(textWords),
      },
      {
        field: 'skillCode',
        weight: FIELD_WEIGHT.skillCode,
        texts: [textWords(doc.skillCode)],
      },
      {
        field: 'specialty',
        weight: FIELD_WEIGHT.specialty,
        texts: [textWords(doc.specialty.label), textWords(doc.specialty.code)],
      },
      {
        field: 'domain',
        weight: FIELD_WEIGHT.domain,
        texts: [textWords(doc.domain.label), textWords(doc.domain.code)],
      },
    ],
  };
}

/**
 * Un dominio o una especialidad como sugerencia propia: solo cuenta su
 * nombre y su código, con peso 1. Una especialidad no coincide por el nombre
 * de su dominio («educación» sugiere el dominio, no sus cuatro especialidades).
 */
export function indexContextDocument(doc: {
  field: 'specialty' | 'domain';
  code: string;
  label: string;
}): IndexedSkillDocument {
  return {
    label: normalizeSearchText(doc.label),
    fields: [
      {
        field: doc.field,
        weight: 1,
        texts: [textWords(doc.label), textWords(doc.code)],
      },
    ],
  };
}

/**
 * Puntuación de una skill para la consulta, o `null` si algún término no se
 * cumple. Sin términos, todo coincide con puntuación 0.
 */
export function scoreSkillDocument(
  doc: IndexedSkillDocument,
  query: ParsedSkillQuery,
): SkillSearchScore | null {
  if (query.terms.length === 0) return { score: 0, matches: [] };
  let score = 0;
  const matches: SkillTermMatch[] = [];
  for (const term of query.terms) {
    let best = 0;
    let bestMatch: SkillTermMatch | null = null;
    for (const variant of term.variants) {
      const variantWeight = VARIANT_WEIGHT[variant.kind];
      for (const field of doc.fields) {
        for (const text of field.texts) {
          const raw = phraseScore(variant.words, text, variant.kind);
          if (raw === 0) continue;
          const value = raw * field.weight * variantWeight;
          if (value > best) {
            best = value;
            bestMatch = {
              term: term.text,
              field: field.field,
              via: variant.kind === 'direct' ? null : variant.form,
            };
          }
        }
      }
    }
    if (!bestMatch) return null;
    score += best;
    matches.push(bestMatch);
  }
  if (query.normalized && doc.label.startsWith(query.normalized)) {
    score += LABEL_PREFIX_BONUS;
  }
  return { score: Math.round(score * 100) / 100, matches };
}

/** Interpretación legible de la consulta (para QA y para la interfaz). */
export function describeSkillQuery(
  query: ParsedSkillQuery,
): Array<{ text: string; alternatives: string[] }> {
  return query.terms.map((term) => ({
    text: term.text,
    alternatives: term.variants
      .filter((variant) => variant.kind !== 'direct')
      .map((variant) => variant.form),
  }));
}
