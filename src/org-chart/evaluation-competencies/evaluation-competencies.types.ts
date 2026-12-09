import type { EvaluationPerspectiveGroup } from './evaluation-competencies.rules';

/**
 * - OK: hay competencias en el periodo.
 * - NO_EVALUATIONS: la persona no tiene evaluaciones enviadas en el periodo
 *   (o no existe en Evaluaciones). Significa «sin evaluar», nunca «bajo».
 * - NO_EMAIL: la persona no tiene correo institucional en el Organigrama.
 * - NOT_CONFIGURED: el backend no tiene conexión a Evaluaciones.
 * - UNAVAILABLE: Evaluaciones no respondió.
 */
export type EvaluationCompetenciesStatus =
  | 'OK'
  | 'NO_EVALUATIONS'
  | 'NO_EMAIL'
  | 'NOT_CONFIGURED'
  | 'UNAVAILABLE';

export type PersonEvaluationCompetenciesResponseDto = {
  source: 'EVALUACIONES_360';
  status: EvaluationCompetenciesStatus;
  period: { months: number; from: string; to: string };
  perspectives: EvaluationPerspectiveGroup[];
};
