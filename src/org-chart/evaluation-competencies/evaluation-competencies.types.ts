import type {
  EvaluationPerspectiveGroup,
  EvaluationPerspectiveNamesGroup,
} from './evaluation-competencies.rules';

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

type ResponseBase = {
  source: 'EVALUACIONES_360';
  status: EvaluationCompetenciesStatus;
  period: { months: number; from: string; to: string };
};

/** Con ORG_PERFORMANCE_READ: nota, nivel y conteos. */
export type PersonEvaluationCompetenciesFullDto = ResponseBase & {
  detail: 'FULL';
  perspectives: EvaluationPerspectiveGroup[];
};

/** Coordinador (niveles 2 y 3) sobre su equipo: solo nombres. */
export type PersonEvaluationCompetenciesNamesDto = ResponseBase & {
  detail: 'NAMES_ONLY';
  perspectives: EvaluationPerspectiveNamesGroup[];
};

export type PersonEvaluationCompetenciesResponseDto =
  | PersonEvaluationCompetenciesFullDto
  | PersonEvaluationCompetenciesNamesDto;

/**
 * Qué puede ver el usuario de la sesión:
 * - FULL: cualquier persona, con nota y nivel.
 * - TEAM_NAMES_ONLY: solo su equipo (descendientes), solo nombres.
 * - NONE: nada (el frontend no muestra la sección ni consulta).
 */
export type EvaluationCompetenciesAccessDto = {
  mode: 'FULL' | 'TEAM_NAMES_ONLY' | 'NONE';
};
