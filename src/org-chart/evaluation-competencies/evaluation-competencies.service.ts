import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { normalizeInstitutionalEmail } from '../../auth/auth-email.util';
import { ORG_PERMISSION } from '../../permissions/entities/person-permission.entity';
import type { OrgViewerContext } from '../org-viewer-context';
import { EvaluationsDbClient } from './evaluations-db.client';
import { OrgChartVisibilityService } from '../org-chart-visibility.service';
import {
  aggregateCompetencies,
  toNamesOnly,
  type InstanceCategoryRow,
} from './evaluation-competencies.rules';
import type {
  EvaluationCompetenciesAccessDto,
  PersonEvaluationCompetenciesFullDto,
  PersonEvaluationCompetenciesResponseDto,
} from './evaluation-competencies.types';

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

/**
 * Niveles jerárquicos de Core (`core.hierarchy`) que cuentan como coordinador:
 * 2 = coordinadores de cabeza de área, 3 = coordinadores de escuelas.
 * Decisión del 9-dic-2026: ven las competencias de su equipo, solo nombres.
 */
export const COORDINATOR_HIERARCHY_IDS: ReadonlySet<string> = new Set([
  '2',
  '3',
]);

const FORBIDDEN_MESSAGE = 'No tienes permiso para ver esta información.';

@Injectable()
export class EvaluationCompetenciesService {
  private readonly log = new Logger(EvaluationCompetenciesService.name);
  private readonly cache = new Map<
    string,
    { at: number; value: PersonEvaluationCompetenciesFullDto }
  >();
  private readonly coordinatorCache = new Map<
    string,
    { at: number; value: boolean }
  >();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly evaluationsDb: EvaluationsDbClient,
    private readonly visibility: OrgChartVisibilityService,
  ) {}

  static canViewFull(viewer: OrgViewerContext): boolean {
    return (viewer.permissions ?? []).includes(ORG_PERMISSION.PERFORMANCE_READ);
  }

  /** Qué puede ver el usuario de la sesión (sin mirar a ninguna persona). */
  async getAccess(
    viewer: OrgViewerContext,
    now: Date = new Date(),
  ): Promise<EvaluationCompetenciesAccessDto> {
    if (EvaluationCompetenciesService.canViewFull(viewer)) {
      return { mode: 'FULL' };
    }
    return {
      mode: (await this.isCoordinator(viewer, now))
        ? 'TEAM_NAMES_ONLY'
        : 'NONE',
    };
  }

  /**
   * Competencias de una persona según quién consulta:
   * - ORG_PERFORMANCE_READ → cualquier persona, con nota y nivel (FULL).
   * - Coordinador (nivel 2 o 3) → solo personas de su equipo según la versión
   *   vigente del organigrama, y solo los nombres (NAMES_ONLY).
   * - Cualquier otro caso → 403, antes de consultar Evaluaciones.
   */
  async getForPerson(
    viewer: OrgViewerContext,
    personId: string,
    versionId: string,
    now: Date = new Date(),
  ): Promise<PersonEvaluationCompetenciesResponseDto> {
    const { mode } = await this.getAccess(viewer, now);
    if (mode === 'NONE') throw new ForbiddenException(FORBIDDEN_MESSAGE);

    if (mode === 'TEAM_NAMES_ONLY') {
      const viewerId = String(viewer.personId ?? '').trim();
      const target = String(personId).trim();
      const team = await this.visibility.getVisibleDescendantIds(
        viewer,
        versionId,
      );
      if (!target || target === viewerId || !team.has(target)) {
        throw new ForbiddenException(FORBIDDEN_MESSAGE);
      }
    }

    const full = await this.getFull(personId, now);
    if (mode === 'FULL') return full;
    return {
      source: full.source,
      status: full.status,
      period: full.period,
      detail: 'NAMES_ONLY',
      perspectives: toNamesOnly(full.perspectives),
    };
  }

  private async isCoordinator(
    viewer: OrgViewerContext,
    now: Date,
  ): Promise<boolean> {
    const viewerId = String(viewer.personId ?? '').trim();
    if (!viewerId) return false;
    const cached = this.coordinatorCache.get(viewerId);
    if (cached && now.getTime() - cached.at < CACHE_TTL_MS) {
      return cached.value;
    }
    const rows = await this.dataSource.query<{ hierarchy_id: string | null }[]>(
      'SELECT hierarchy_id::text AS hierarchy_id FROM core.person WHERE id = $1 AND is_active = true',
      [viewerId],
    );
    const hierarchy = rows[0]?.hierarchy_id;
    const value =
      hierarchy != null && COORDINATOR_HIERARCHY_IDS.has(String(hierarchy));
    if (this.coordinatorCache.size >= CACHE_MAX) this.coordinatorCache.clear();
    this.coordinatorCache.set(viewerId, { at: now.getTime(), value });
    return value;
  }

  private async getFull(
    personId: string,
    now: Date,
  ): Promise<PersonEvaluationCompetenciesFullDto> {
    const from = new Date(now);
    from.setMonth(from.getMonth() - EVALUATION_COMPETENCIES_PERIOD_MONTHS);
    const base = {
      source: 'EVALUACIONES_360' as const,
      detail: 'FULL' as const,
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
    value: PersonEvaluationCompetenciesFullDto,
  ): PersonEvaluationCompetenciesFullDto {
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
