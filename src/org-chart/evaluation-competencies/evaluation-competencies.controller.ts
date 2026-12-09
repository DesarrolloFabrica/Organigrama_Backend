import { Controller, Get, Param, Req } from '@nestjs/common';
import type { Request } from 'express';
import { buildOrgViewerContext } from '../org-chart-viewer.util';
import { requireOrgChartIdParam } from '../org-chart-id-param.util';
import { EvaluationCompetenciesService } from './evaluation-competencies.service';
import type { PersonEvaluationCompetenciesResponseDto } from './evaluation-competencies.types';

@Controller('org-chart')
export class EvaluationCompetenciesController {
  constructor(private readonly service: EvaluationCompetenciesService) {}

  /**
   * Competencias organizacionales de una persona según Evaluaciones 360
   * (últimos 6 meses). Solo con ORG_PERFORMANCE_READ; sin él → 403.
   */
  @Get('person/:personId/evaluation-competencies')
  async getPersonEvaluationCompetencies(
    @Param('personId') personId: string,
    @Req() req: Request,
  ): Promise<PersonEvaluationCompetenciesResponseDto> {
    const id = requireOrgChartIdParam(personId, 'personId');
    return this.service.getForPerson(buildOrgViewerContext(req), id);
  }
}
