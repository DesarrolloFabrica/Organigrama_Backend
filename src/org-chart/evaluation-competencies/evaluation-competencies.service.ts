import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { normalizeInstitutionalEmail } from '../../auth/auth-email.util';
import { ORG_PERMISSION } from '../../permissions/entities/person-permission.entity';
import type { OrgViewerContext } from '../org-viewer-context';
import { EvaluationsDbClient } from './evaluations-db.client';
import {
  aggregateCompetencies,
  type InstanceCategoryRow,
} from './evaluation-competencies.rules';
import type { PersonEvaluationCompetenciesResponseDto } from './evaluation-competencies.types';

export const EVALUATION_COMPETENCIES_PERIOD_MONTHS = 6;
const CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX = 200;

/**
 * Valor numérico de `evaluation_answers.value_json` (jsonb). Replica la fuente
 * única de Evaluaciones (`common/sql/numeric-answer.sql.ts`): número, texto
 * numérico u objeto {value|score|selected|answer}; cualquier otra forma → NULL.
 */
const NUMERIC_TEXT_REGEX = String.raw`'^\-?[0-9]+\.?[0-9]*$'`;
const NUMERIC_ANSWER_SQL = (() => {
  const json = 'a.value_json';
  const asText = `(${json} #>> '{}')`;
  const objectBranches = ['value', 'score', 'selected', 'answer']
    .map(
      (k) =>
        `WHEN jsonb_typeof(${json}) = 'object' AND (${json}->>'${k}') ~ ${NUMERIC_TEXT_REGEX} THEN (${json}->>'${k}')::float`,
    )
    .join(' ');
  return (
    `(CASE WHEN jsonb_typeof(${json}) = 'number' THEN ${asText}::float ` +
    `${objectBranches} ` +
    `WHEN jsonb_typeof(${json}) = 'string' AND ${asText} ~ ${NUMERIC_TEXT_REGEX} THEN ${asText}::float ` +
    `ELSE NULL END)`
  );
})();

/** Normaliza el correo en SQL igual que `normalizeInstitutionalEmail`. */
const NORMALIZED_EMAIL_SQL = `(replace(split_part(lower(trim(u.email)), '@', 1), '.', '_') || '@' || split_part(lower(trim(u.email)), '@', 2))`;

export const EVALUATION_CATEGORY_ROWS_SQL = `
  SELECT
    i.id::text                                   AS "instanceId",
    i.evaluator_user_id::text                    AS "evaluatorId",
    (i.evaluator_user_id = i.evaluatee_user_id)  AS "isSelf",
    t.code                                       AS "templateCode",
    i.submitted_at                               AS "submittedAt",
    c.name                                       AS "categoryName",
    c.competency_type                            AS "competencyType",
    AVG(${NUMERIC_ANSWER_SQL})::float            AS "categoryAverage"
  FROM users u
  JOIN evaluation_instances  i ON i.evaluatee_user_id = u.id
  JOIN evaluation_templates  t ON t.id = i.template_id
  JOIN evaluation_answers    a ON a.instance_id = i.id
  JOIN evaluation_questions  q ON q.id = a.question_id
  JOIN evaluation_categories c ON c.id = q.category_id
  WHERE ${NORMALIZED_EMAIL_SQL} = $1
    AND i.status = 'SUBMITTED'
    AND i.submitted_at IS NOT NULL
    AND i.submitted_at >= $2
    AND i.cancelled_at IS NULL
    AND q.question_type <> 'TEXT'
    AND q.is_category_observation = false
  GROUP BY i.id, i.evaluator_user_id, i.evaluatee_user_id, t.code,
           i.submitted_at, c.id, c.name, c.competency_type
  HAVING COUNT(${NUMERIC_ANSWER_SQL}) > 0
`;

@Injectable()
export class EvaluationCompetenciesService {
  private readonly log = new Logger(EvaluationCompetenciesService.name);
  private readonly cache = new Map<
    string,
    { at: number; value: PersonEvaluationCompetenciesResponseDto }
  >();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly evaluationsDb: EvaluationsDbClient,
  ) {}

  static canView(viewer: OrgViewerContext): boolean {
    return (viewer.permissions ?? []).includes(ORG_PERMISSION.PERFORMANCE_READ);
  }

  async getForPerson(
    viewer: OrgViewerContext,
    personId: string,
    now: Date = new Date(),
  ): Promise<PersonEvaluationCompetenciesResponseDto> {
    if (!EvaluationCompetenciesService.canView(viewer)) {
      throw new ForbiddenException(
        'No tienes permiso para ver esta información.',
      );
    }
    const from = new Date(now);
    from.setMonth(from.getMonth() - EVALUATION_COMPETENCIES_PERIOD_MONTHS);
    const base = {
      source: 'EVALUACIONES_360' as const,
      period: {
        months: EVALUATION_COMPETENCIES_PERIOD_MONTHS,
        from: from.toISOString(),
        to: now.toISOString(),
      },
    };

    if (!this.evaluationsDb.isConfigured()) {
      return { ...base, status: 'NOT_CONFIGURED', perspectives: [] };
    }

    const cached = this.cache.get(personId);
    if (cached && now.getTime() - cached.at < CACHE_TTL_MS) return cached.value;

    const person = await this.dataSource.query<{ edu_email: string | null }[]>(
      'SELECT edu_email FROM core.person WHERE id = $1',
      [personId],
    );
    const email = person[0]?.edu_email
      ? normalizeInstitutionalEmail(person[0].edu_email)
      : null;
    if (!email) {
      return this.remember(personId, now, {
        ...base,
        status: 'NO_EMAIL',
        perspectives: [],
      });
    }

    let rows: InstanceCategoryRow[];
    try {
      rows = await this.evaluationsDb.query<InstanceCategoryRow>(
        EVALUATION_CATEGORY_ROWS_SQL,
        [email, from.toISOString()],
      );
    } catch (error) {
      this.log.warn(
        `Evaluaciones no disponible: ${(error as Error).message ?? error}`,
      );
      return { ...base, status: 'UNAVAILABLE', perspectives: [] };
    }

    const perspectives = aggregateCompetencies(rows);
    return this.remember(personId, now, {
      ...base,
      status: perspectives.length > 0 ? 'OK' : 'NO_EVALUATIONS',
      perspectives,
    });
  }

  private remember(
    personId: string,
    now: Date,
    value: PersonEvaluationCompetenciesResponseDto,
  ): PersonEvaluationCompetenciesResponseDto {
    if (this.cache.size >= CACHE_MAX) {
      for (const oldest of this.cache.keys()) {
        this.cache.delete(oldest);
        break;
      }
    }
    this.cache.set(personId, { at: now.getTime(), value });
    return value;
  }
}
