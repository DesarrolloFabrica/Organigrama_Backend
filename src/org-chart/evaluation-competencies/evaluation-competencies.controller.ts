import { Controller, Get, Param, Req } from '@nestjs/common';
import type { Request } from 'express';
import { buildOrgViewerContext } from '../org-chart-viewer.util';
import { requireOrgChartIdParam } from '../org-chart-id-param.util';
import { OrgChartVersionService } from '../org-chart-version.service';
import { EvaluationCompetenciesService } from './evaluation-competencies.service';
import type {
  EvaluationCompetenciesAccessDto,
  PersonEvaluationCompetenciesResponseDto,
} from './evaluation-competencies.types';

@Controller('org-chart')
export class EvaluationCompetenciesController {
  constructor(
    private readonly service: EvaluationCompetenciesService,
    private readonly versionService: OrgChartVersionService,
  ) {}

  /**
   * Qué puede ver la sesión: FULL (ORG_PERFORMANCE_READ), TEAM_NAMES_ONLY
   * (coordinador de nivel 2 o 3, solo su equipo y solo nombres) o NONE.
   * El frontend lo consulta una vez para decidir si muestra la sección.
   */
  @Get('evaluation-competencies/access')
  async getAccess(
    @Req() req: Request,
  ): Promise<EvaluationCompetenciesAccessDto> {
    return this.service.getAccess(buildOrgViewerContext(req));
  }

  /**
   * Competencias organizacionales de una persona según Evaluaciones 360
   * (últimos 6 meses). El equipo de un coordinador se calcula siempre con la
   * versión vigente del organigrama, no con la que se esté viendo.
   */
  @Get('person/:personId/evaluation-competencies')
  async getPersonEvaluationCompetencies(
    @Param('personId') personId: string,
    @Req() req: Request,
  ): Promise<PersonEvaluationCompetenciesResponseDto> {
    const id = requireOrgChartIdParam(personId, 'personId');
    const viewer = buildOrgViewerContext(req);
    const versionId = await this.versionService.resolveVersionForRequest(
      viewer,
      {},
    );
    return this.service.getForPerson(viewer, id, versionId);
  }
}
