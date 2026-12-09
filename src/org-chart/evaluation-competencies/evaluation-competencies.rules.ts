/**
 * Reglas puras de «Competencias organizacionales» alimentadas por Evaluaciones 360.
 *
 * Fuente de verdad de las reglas de escala: Evaluaciones 360
 * (`src/evaluations/catalog/question-scale.util.ts`, rama fix/auditoria-2026-12-07):
 *  - Hasta 2026-08-29T00:00:00Z (28-ago-2026 19:00 Bogotá) el formulario ofrecía 1–5;
 *    desde ese instante, 1–6. Las respuestas viejas NO se migraron: la escala de una
 *    respuesta la decide el `submitted_at` de su instancia.
 *  - Niveles oficiales por escala: 1–5 → 4.5 / 3.8 / 3.0; 1–6 → 5.375 / 4.5 / 3.5.
 *
 * Aquí nunca se modifica un valor crudo: cada nota se lleva a su posición relativa
 * dentro de SU escala, (v − 1) / (máx − 1). Los cortes oficiales de las dos escalas
 * caen exactamente en las mismas posiciones relativas (0,875 / 0,7 / 0,5), así que el
 * nivel calculado es idéntico al que daría Evaluaciones en cada escala por separado.
 * Para mostrar, la posición relativa se expresa en 1–5: 1 + 4 × posición.
 */

export const SCALE_1_6_CUTOFF_ISO = '2026-08-29T00:00:00Z';
const SCALE_1_6_CUTOFF_MS = Date.parse(SCALE_1_6_CUTOFF_ISO);

export type EvaluationScaleMax = 5 | 6;

export type EvaluationCompetencyLevel =
  | 'EXCELENTE'
  | 'BUENO'
  | 'EN_MEJORA'
  | 'CRITICO';

/** Cortes en posición relativa (0–1), comunes a las escalas 1–5 y 1–6. */
export const LEVEL_THRESHOLDS: ReadonlyArray<{
  min: number;
  level: EvaluationCompetencyLevel;
}> = [
  { min: 0.875, level: 'EXCELENTE' },
  { min: 0.7, level: 'BUENO' },
  { min: 0.5, level: 'EN_MEJORA' },
  { min: 0, level: 'CRITICO' },
];

export const LEVEL_LABEL: Record<EvaluationCompetencyLevel, string> = {
  EXCELENTE: 'Excelente',
  BUENO: 'Bueno',
  EN_MEJORA: 'En mejora',
  CRITICO: 'Crítico',
};

/**
 * Quién calificó, respecto de la persona evaluada.
 *  - BOSS: su jefe (o la jefatura que la evalúa).
 *  - TEAM: personas a su cargo (evaluación ascendente).
 *  - SELF: autoevaluación.
 */
export type EvaluationPerspective = 'BOSS' | 'TEAM' | 'SELF';

export const PERSPECTIVE_LABEL: Record<EvaluationPerspective, string> = {
  BOSS: 'Según su jefe',
  TEAM: 'Según su equipo',
  SELF: 'Autoevaluación',
};

export const PERSPECTIVE_ORDER: readonly EvaluationPerspective[] = [
  'BOSS',
  'TEAM',
  'SELF',
];

/**
 * Plantillas en las que el subordinado califica a su jefe.
 * EVAL_COORDINADOR_JEFATURA: según `docs/operative-evaluations.md` de Evaluaciones,
 * «las evaluaciones Coordinador-Jefatura son siempre hacia arriba» (el equipo de
 * un área califica a su titular; asignaciones `isPrimary=false`).
 */
export const UPWARD_TEMPLATE_CODES: ReadonlySet<string> = new Set([
  'EVAL_COORDINADOR_JEFATURA',
  'DOCENTE_TO_LIDER',
  'DOCENTE_TO_COORDINADOR',
  'LIDER_TO_COORDINADOR',
  'LITE_TO_COORD',
  'COORDINADOR_TO_DIRECTOR',
]);

/**
 * Tipos de competencia que NO se muestran: dependen del cargo («Conocimiento del
 * cargo», «Rol docente», «Gestión de la investigación»), no son habilidades
 * organizacionales comparables entre personas.
 */
export const EXCLUDED_COMPETENCY_TYPES: ReadonlySet<string> = new Set([
  'TECNICA',
]);

export function scaleMaxForSubmittedAt(
  submittedAt: Date | string,
): EvaluationScaleMax {
  const ms =
    submittedAt instanceof Date
      ? submittedAt.getTime()
      : Date.parse(String(submittedAt));
  if (!Number.isFinite(ms)) return 6;
  return ms < SCALE_1_6_CUTOFF_MS ? 5 : 6;
}

export function classifyPerspective(input: {
  templateCode: string;
  isSelf: boolean;
}): EvaluationPerspective {
  const code = String(input.templateCode ?? '')
    .trim()
    .toUpperCase();
  if (input.isSelf || code.includes('AUTOEVAL')) return 'SELF';
  if (UPWARD_TEMPLATE_CODES.has(code)) return 'TEAM';
  return 'BOSS';
}

/** Posición relativa (0–1) de un promedio dentro de su escala. */
export function relativePosition(
  average: number,
  scaleMax: EvaluationScaleMax,
): number {
  const p = (average - 1) / (scaleMax - 1);
  return Math.min(1, Math.max(0, p));
}

export function levelForPosition(position: number): EvaluationCompetencyLevel {
  for (const t of LEVEL_THRESHOLDS) {
    if (position >= t.min - 1e-9) return t.level;
  }
  return 'CRITICO';
}

/** Posición relativa expresada en la escala de presentación 1–5 (2 decimales). */
export function positionToScore1to5(position: number): number {
  return Math.round((1 + 4 * position) * 100) / 100;
}

/** Clave estable de categoría: sin tildes, mayúsculas y espacios simples. */
export function competencyKey(name: string): string {
  return String(name ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

/** Una fila = promedio de una categoría dentro de una evaluación enviada. */
export type InstanceCategoryRow = {
  instanceId: string;
  evaluatorId: string;
  isSelf: boolean;
  templateCode: string;
  submittedAt: Date | string;
  categoryName: string;
  competencyType: string | null;
  categoryAverage: number;
};

export type EvaluationCompetencyItem = {
  key: string;
  name: string;
  competencyType: string | null;
  level: EvaluationCompetencyLevel;
  levelLabel: string;
  /** Nota en escala 1–5 (posición relativa promedio). */
  score: number;
  evaluations: number;
  evaluators: number;
  lastSubmittedAt: string;
  /** Escalas de origen presentes (5 = antes del 29-ago-2026, 6 = después). */
  sourceScales: EvaluationScaleMax[];
};

export type EvaluationPerspectiveGroup = {
  perspective: EvaluationPerspective;
  label: string;
  /** Las mejores competencias del grupo, de mayor a menor nota (máx. TOP_COMPETENCIES). */
  competencies: EvaluationCompetencyItem[];
  /** Cuántas competencias tiene el grupo antes del recorte. */
  totalCompetencies: number;
};

/** Cuántas competencias se muestran por grupo (las de mejor nota). */
export const TOP_COMPETENCIES = 5;

/**
 * Agrega las filas por (perspectiva, competencia). Cada evaluación pesa lo mismo:
 * primero su promedio de la categoría, luego el promedio entre evaluaciones.
 * Devuelve, por perspectiva, las `limit` mejores de mayor a menor nota
 * (empate: más evaluaciones primero; luego nombre).
 */
export function aggregateCompetencies(
  rows: readonly InstanceCategoryRow[],
  limit: number = TOP_COMPETENCIES,
): EvaluationPerspectiveGroup[] {
  type Acc = {
    name: string;
    competencyType: string | null;
    positions: number[];
    instances: Set<string>;
    evaluators: Set<string>;
    scales: Set<EvaluationScaleMax>;
    last: number;
  };
  const byPerspective = new Map<EvaluationPerspective, Map<string, Acc>>();

  for (const row of rows) {
    const type = row.competencyType
      ? String(row.competencyType).trim().toUpperCase()
      : null;
    if (type && EXCLUDED_COMPETENCY_TYPES.has(type)) continue;
    const average = Number(row.categoryAverage);
    if (!Number.isFinite(average)) continue;
    const key = competencyKey(row.categoryName);
    if (!key) continue;

    const perspective = classifyPerspective(row);
    const scaleMax = scaleMaxForSubmittedAt(row.submittedAt);
    const submittedMs =
      row.submittedAt instanceof Date
        ? row.submittedAt.getTime()
        : Date.parse(String(row.submittedAt));

    let group = byPerspective.get(perspective);
    if (!group) {
      group = new Map();
      byPerspective.set(perspective, group);
    }
    let acc = group.get(key);
    if (!acc) {
      acc = {
        name: String(row.categoryName).trim(),
        competencyType: type,
        positions: [],
        instances: new Set(),
        evaluators: new Set(),
        scales: new Set(),
        last: 0,
      };
      group.set(key, acc);
    }
    if (acc.instances.has(row.instanceId)) continue;
    acc.instances.add(row.instanceId);
    acc.evaluators.add(row.evaluatorId);
    acc.positions.push(relativePosition(average, scaleMax));
    acc.scales.add(scaleMax);
    if (Number.isFinite(submittedMs) && submittedMs > acc.last) {
      acc.last = submittedMs;
    }
  }

  const collator = new Intl.Collator('es', { sensitivity: 'base' });
  return PERSPECTIVE_ORDER.filter((p) => byPerspective.has(p)).map(
    (perspective) => {
      const competencies = [...byPerspective.get(perspective)!.entries()]
        .map(([key, acc]): EvaluationCompetencyItem => {
          const position =
            acc.positions.reduce((s, v) => s + v, 0) / acc.positions.length;
          const level = levelForPosition(position);
          return {
            key,
            name: acc.name,
            competencyType: acc.competencyType,
            level,
            levelLabel: LEVEL_LABEL[level],
            score: positionToScore1to5(position),
            evaluations: acc.instances.size,
            evaluators: acc.evaluators.size,
            lastSubmittedAt: new Date(acc.last).toISOString(),
            sourceScales: [...acc.scales].sort(),
          };
        })
        .sort(
          (a, b) =>
            b.score - a.score ||
            b.evaluations - a.evaluations ||
            collator.compare(a.name, b.name),
        );
      return {
        perspective,
        label: PERSPECTIVE_LABEL[perspective],
        competencies: competencies.slice(0, Math.max(0, limit)),
        totalCompetencies: competencies.length,
      };
    },
  );
}

/**
 * Nivel de detalle que recibe quien consulta:
 * - FULL: nota, nivel y conteos (personas con ORG_PERFORMANCE_READ).
 * - NAMES_ONLY: solo el nombre de las mejores competencias, en el mismo orden
 *   (coordinadores sobre su equipo). Nota y nivel no salen del servidor.
 */
export type EvaluationCompetenciesDetail = 'FULL' | 'NAMES_ONLY';

export type EvaluationCompetencyNameItem = {
  key: string;
  name: string;
};

export type EvaluationPerspectiveNamesGroup = {
  perspective: EvaluationPerspective;
  label: string;
  competencies: EvaluationCompetencyNameItem[];
};

/** Quita nota, nivel, conteos y fechas: deja solo los nombres, en el mismo orden. */
export function toNamesOnly(
  groups: readonly EvaluationPerspectiveGroup[],
): EvaluationPerspectiveNamesGroup[] {
  return groups.map((group) => ({
    perspective: group.perspective,
    label: group.label,
    competencies: group.competencies.map((c) => ({ key: c.key, name: c.name })),
  }));
}
