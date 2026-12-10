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
 * - Mientras se escribe, el final de la consulta que empieza una frase del
 *   léxico («inteligencia», «inteligencia art») ya busca sus equivalentes
 *   («IA»), con menos peso que la frase completa.
 * - Una consulta de 3 o más palabras busca también sus siglas, solo como
 *   palabra exacta («proyecto educativo institucional» → «PEI»). Al revés
 *   (de siglas a frase) no: con el catálogo real solo traía ruido.
 * - Cada coincidencia dice por qué coincidió (`SkillTermMatch`).
 * - Las menciones del perfil (herramientas y hoja de vida,
 *   `competency-tree-profile-mentions.ts`) usan este mismo comparador, pero
 *   solo por palabras completas (`indexMentionDocument`).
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

/**
 * - `direct`: lo escrito.
 * - `equivalent` / `related`: formas del léxico para lo escrito.
 * - `completion` / `completionRelated`: formas del léxico para la frase que
 *   lo escrito está empezando.
 * - `acronym`: siglas de una consulta de 3 o más palabras (solo exacta).
 */
type VariantKind =
  | 'direct'
  | 'equivalent'
  | 'related'
  | 'completion'
  | 'completionRelated'
  | 'acronym';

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

/**
 * Frase del léxico que se está escribiendo al final de la consulta: `head` son
 * los términos anteriores, interpretados como siempre, y `term` las formas de
 * la frase completada («inteligencia art» → «inteligencia artificial», «IA»…).
 */
export type SkillQueryCompletion = {
  head: SkillQueryTerm[];
  term: SkillQueryTerm;
};

export type ParsedSkillQuery = {
  normalized: string;
  terms: SkillQueryTerm[];
  /**
   * Alternativas que solo agregan coincidencias: una skill coincide si cumple
   * `terms`, O `completion` (`head` + `term`), O dice las siglas `acronym` de
   * la consulta (3+ palabras, solo palabra exacta).
   */
  completion: SkillQueryCompletion | null;
  acronym: SkillQueryVariant | null;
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
  /**
   * Solo palabras completas (también singular/plural), sin inicio ni interior
   * de palabra. Para las menciones del perfil: «excel» no es «excelente».
   */
  wholeWords?: boolean;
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
  completion: 0.7,
  completionRelated: 0.55,
  acronym: 0.6,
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
  completion: 4,
  completionRelated: 4,
  // Las siglas solo valen como palabra exacta.
  acronym: Number.POSITIVE_INFINITY,
};
/** Bonificación cuando el nombre empieza por toda la consulta. */
const LABEL_PREFIX_BONUS = 25;
/** Frases del léxico que se completan a la vez como máximo. */
const MAX_COMPLETIONS = 5;
/** Letras mínimas de una palabra a medias para completar una frase («intelig»). */
const MIN_PARTIAL_WORD = 5;
/** Letras de las siglas derivadas de la consulta. */
const ACRONYM_MIN_LETTERS = 3;
const ACRONYM_MAX_LETTERS = 6;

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

/**
 * Palabras terminadas en «s» que no son plural de otra: «Canvas» (la
 * plataforma LMS) no es «Canva» (la herramienta de diseño).
 */
const NOT_PLURAL = new Set(['canvas']);

/** Singular aproximado (es/en): «diseños» → «diseno», «redes» → «red». */
function fold(word: string): string {
  if (NOT_PLURAL.has(word)) return word;
  if (word.length > 4 && word.endsWith('es')) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s')) return word.slice(0, -1);
  return word;
}

function wordScore(
  query: string,
  token: string,
  kind: VariantKind,
  wholeWords = false,
): number {
  if (token === query || fold(token) === fold(query)) return EXACT;
  if (wholeWords) return 0;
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
  wholeWords = false,
): number {
  let weakest = Infinity;
  for (const word of words) {
    let best = 0;
    for (const token of text) {
      best = Math.max(best, wordScore(word, token, kind, wholeWords));
      if (best === EXACT) break;
    }
    if (best === 0) return 0;
    weakest = Math.min(weakest, best);
  }
  return weakest === Infinity ? 0 : weakest;
}

/** Frase del léxico de 2 o más palabras, para completarla mientras se escribe. */
type LexiconPhrase = {
  key: string;
  words: string[];
  /** Forma legible, como está escrita en el léxico. */
  form: string;
};

type LexiconIndex = {
  byForm: Map<string, SkillLexiconEntry[]>;
  maxWords: number;
  phrases: LexiconPhrase[];
  /** Formas de una sola palabra («desarrollo», «interfaz»). */
  singleWords: string[];
};

function lexiconKey(form: string): string {
  return queryWords(form).join(' ');
}

function buildLexiconIndex(
  entries: readonly SkillLexiconEntry[],
): LexiconIndex {
  const byForm = new Map<string, SkillLexiconEntry[]>();
  const phrases = new Map<string, LexiconPhrase>();
  let maxWords = 1;
  for (const entry of entries) {
    for (const form of entry.terms) {
      const key = lexiconKey(form);
      if (!key) continue;
      const words = key.split(' ');
      maxWords = Math.max(maxWords, words.length);
      const list = byForm.get(key) ?? [];
      if (!list.includes(entry)) list.push(entry);
      byForm.set(key, list);
      if (words.length >= 2 && !phrases.has(key)) {
        phrases.set(key, { key, words, form });
      }
    }
  }
  return {
    byForm,
    maxWords,
    phrases: [...phrases.values()],
    singleWords: [...byForm.keys()].filter((key) => !key.includes(' ')),
  };
}

/**
 * Frases del léxico que `tail` está empezando a escribir: las palabras
 * anteriores coinciden enteras y la última es el inicio de la siguiente
 * («inteligencia a», «inteligencia art» → «inteligencia artificial»).
 * - Una sola palabra: la primera de la frase completa («inteligencia») o su
 *   inicio desde 5 letras («intelig»), salvo que pueda ser el inicio de una
 *   forma de una palabra del léxico («desar» → «desarrollo»).
 * - Tras palabras completas, la última vale desde 1 letra.
 * No se completa lo que ya es una forma del léxico («desarrollo», «interfaz»):
 * conserva la calibración de esa forma.
 */
function completedPhrases(
  tail: string[],
  index: LexiconIndex,
): LexiconPhrase[] {
  if (tail.length === 0 || index.byForm.has(tail.join(' '))) return [];
  const last = tail[tail.length - 1];
  const head = tail.slice(0, -1);
  const partialAllowed =
    last.length >= MIN_PARTIAL_WORD &&
    !index.singleWords.some((word) => word.startsWith(last));
  const found: LexiconPhrase[] = [];
  for (const phrase of index.phrases) {
    if (phrase.words.length < tail.length) continue;
    if (!head.every((word, i) => phrase.words[i] === word)) continue;
    const next = phrase.words[tail.length - 1];
    const matches =
      tail.length === 1
        ? (last.length >= 3 && last === next) ||
          (partialAllowed && next.startsWith(last))
        : next.startsWith(last);
    if (!matches || phrase.key === tail.join(' ')) continue;
    found.push(phrase);
    if (found.length >= MAX_COMPLETIONS) break;
  }
  return found;
}

/** Siglas de una consulta de 3 o más palabras con contenido. */
function queryAcronym(normalized: string): SkillQueryVariant | null {
  const words = withoutStopwords(queryWords(normalized));
  if (
    words.length < ACRONYM_MIN_LETTERS ||
    words.length > ACRONYM_MAX_LETTERS ||
    !words.every((word) => /^[a-z]/.test(word))
  ) {
    return null;
  }
  const letters = words.map((word) => word[0]).join('');
  return { words: [letters], form: letters.toUpperCase(), kind: 'acronym' };
}

const DEFAULT_INDEX = buildLexiconIndex(SKILL_LEXICON);

/** Variantes del léxico para una forma escrita (sin la propia forma). */
function lexiconVariants(
  key: string,
  index: LexiconIndex,
  kinds: { terms: VariantKind; related: VariantKind } = {
    terms: 'equivalent',
    related: 'related',
  },
): SkillQueryVariant[] {
  const entries = index.byForm.get(key) ?? [];
  const variants: SkillQueryVariant[] = [];
  const add = (form: string, kind: VariantKind) => {
    const words = withoutStopwords(queryWords(form));
    if (words.length === 0 || words.join(' ') === key) return;
    variants.push({ words, form, kind });
  };
  for (const entry of entries) {
    for (const form of entry.terms) add(form, kinds.terms);
    for (const form of entry.related ?? []) add(form, kinds.related);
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
 * Las frases del léxico que empieza el final de la consulta, como un término:
 * la frase misma, sus equivalentes y sus relacionados (todo con menos peso).
 */
function completionTerm(
  text: string,
  phrases: LexiconPhrase[],
  index: LexiconIndex,
): SkillQueryTerm | null {
  const variants: SkillQueryVariant[] = [];
  for (const phrase of phrases) {
    const words = withoutStopwords(phrase.words);
    if (words.length > 0) {
      variants.push({ words, form: phrase.form, kind: 'completion' });
    }
    variants.push(
      ...lexiconVariants(phrase.key, index, {
        terms: 'completion',
        related: 'completionRelated',
      }),
    );
  }
  return variants.length > 0
    ? { text, variants: dedupeVariants(variants) }
    : null;
}

/**
 * Busca, de izquierda a derecha, el final más largo de la consulta que empieza
 * una frase del léxico. Lo anterior se interpreta como siempre (`head`).
 */
function parseCompletion(
  chunks: string[],
  build: (chunks: string[], keepStopwords: boolean) => SkillQueryTerm[],
  index: LexiconIndex,
): SkillQueryCompletion | null {
  for (let i = 0; i < chunks.length; i += 1) {
    const tail = chunks.slice(i);
    if (tail.some((chunk) => chunk.includes('/'))) continue;
    const phrases = completedPhrases(queryWords(tail.join(' ')), index);
    if (phrases.length === 0) continue;
    const term = completionTerm(tail.join(' '), phrases, index);
    if (!term) return null;
    return { head: build(chunks.slice(0, i), false), term };
  }
  return null;
}

/**
 * Interpreta la consulta. Primero reconoce frases del léxico («experiencia
 * de usuario», «base de datos»), después palabras sueltas; «a/b» son
 * alternativas de un mismo término.
 *
 * Además calcula dos alternativas que solo AGREGAN coincidencias (la
 * interpretación anterior no cambia):
 * - `completion`: el final de la consulta empieza una frase del léxico
 *   («inteligencia art» → «inteligencia artificial» → «IA»);
 * - `acronym`: las siglas de una consulta de 3 o más palabras.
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
  const build = (parts: string[], keepStopwords: boolean): SkillQueryTerm[] => {
    const terms: SkillQueryTerm[] = [];
    let i = 0;
    while (i < parts.length) {
      let consumed = 0;
      for (let n = Math.min(index.maxWords, parts.length - i); n >= 2; n -= 1) {
        const slice = parts.slice(i, i + n);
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
        const chunk = parts[i];
        const alternatives = chunk.split('/').filter(Boolean);
        const term = directTerm(chunk, alternatives, index, keepStopwords);
        if (term) terms.push(term);
        consumed = 1;
      }
      i += consumed;
    }
    return terms;
  };
  let terms = build(chunks, false);
  // Solo palabras vacías («de»): se buscan tal cual.
  if (terms.length === 0 && chunks.length > 0) terms = build(chunks, true);
  return {
    normalized,
    terms,
    completion: parseCompletion(chunks, build, index),
    acronym: normalized.includes('/') ? null : queryAcronym(normalized),
    lexiconVersion: SKILL_LEXICON_VERSION,
  };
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
 * Una mención del perfil (herramienta MC1 o skill de la hoja de vida): solo
 * cuentan sus nombres, con peso 1, y solo por palabras completas. Las
 * menciones son texto libre y muchas más que las skills del catálogo: el
 * inicio de palabra traería ruido («excel» → «excelente servicio»).
 */
export function indexMentionDocument(doc: {
  label: string;
  names: string[];
}): IndexedSkillDocument {
  const names = [...new Set([doc.label, ...doc.names].filter(Boolean))];
  return {
    label: normalizeSearchText(doc.label),
    fields: [{ field: 'skill', weight: 1, texts: names.map(textWords) }],
    wholeWords: true,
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
 * Puntuación de una skill para la consulta, o `null` si no coincide. Sin
 * términos, todo coincide con puntuación 0.
 *
 * Lo que cumple todos los términos puntúa como siempre. Solo si no los cumple
 * se prueban las alternativas: la frase que se está escribiendo
 * (`completion`) y después las siglas (`acronym`).
 */
export function scoreSkillDocument(
  doc: IndexedSkillDocument,
  query: ParsedSkillQuery,
): SkillSearchScore | null {
  if (query.terms.length === 0) return { score: 0, matches: [] };
  const direct = scoreTerms(doc, query.terms);
  if (direct) {
    const bonus =
      query.normalized && doc.label.startsWith(query.normalized)
        ? LABEL_PREFIX_BONUS
        : 0;
    return rounded(direct.score + bonus, direct.matches);
  }
  if (query.completion) {
    const completed = scoreTerms(doc, [
      ...query.completion.head,
      query.completion.term,
    ]);
    if (completed) return rounded(completed.score, completed.matches);
  }
  if (query.acronym) {
    const best = bestVariantMatch(doc, query.normalized, [query.acronym]);
    if (best) return rounded(best.value, [best.match]);
  }
  return null;
}

/** Todos los términos (AND); `null` si alguno no se cumple. */
function scoreTerms(
  doc: IndexedSkillDocument,
  terms: SkillQueryTerm[],
): SkillSearchScore | null {
  let score = 0;
  const matches: SkillTermMatch[] = [];
  for (const term of terms) {
    const best = bestVariantMatch(doc, term.text, term.variants);
    if (!best) return null;
    score += best.value;
    matches.push(best.match);
  }
  return { score, matches };
}

function rounded(score: number, matches: SkillTermMatch[]): SkillSearchScore {
  return { score: Math.round(score * 100) / 100, matches };
}

function bestVariantMatch(
  doc: IndexedSkillDocument,
  termText: string,
  variants: SkillQueryVariant[],
): { value: number; match: SkillTermMatch } | null {
  let best: { value: number; match: SkillTermMatch } | null = null;
  for (const variant of variants) {
    const variantWeight = VARIANT_WEIGHT[variant.kind];
    for (const field of doc.fields) {
      for (const text of field.texts) {
        const raw = phraseScore(
          variant.words,
          text,
          variant.kind,
          doc.wholeWords,
        );
        if (raw === 0) continue;
        const value = raw * field.weight * variantWeight;
        if (!best || value > best.value) {
          best = {
            value,
            match: {
              term: termText,
              field: field.field,
              via: variant.kind === 'direct' ? null : variant.form,
            },
          };
        }
      }
    }
  }
  return best;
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
