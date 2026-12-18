import { Module, forwardRef } from '@nestjs/common';

import { TypeOrmModule } from '@nestjs/typeorm';

import { Role } from '../catalogs/entities/role.entity';

import { Person } from '../person/entities/person.entity';

import { OrgChartController } from './org-chart.controller';

import { OrgChartVersionController } from './org-chart-version.controller';

import { OrgChartService } from './org-chart.service';

import { OrgChartCvService } from './org-chart-cv.service';

import { OrgChartCompetenciesService } from './org-chart-competencies.service';

import { CompetencyPeopleSearchService } from './competency-people-search.service';

import { OrgChartPersonLocationService } from './locations/org-chart-person-location.service';
import { CompetencyTreeSearchService } from './competency-tree/competency-tree-search.service';

import { OrgChartVideoService } from './video/org-chart-video.service';

import { OrgChartVideoTicketService } from './video/org-chart-video-ticket.service';

import { OrgChartVideoStreamService } from './video/org-chart-video-stream.service';

import { OrgChartVideoDriveStreamClient } from './video/org-chart-video-drive-stream.client';

import { OrgChartTreeEngine } from './org-chart-tree.engine';

import { OrgChartVisibilityService } from './org-chart-visibility.service';
import { OrgChartChangeTokenService } from './org-chart-change-token.service';
import { OrgChartHierarchyExceptionService } from './org-chart-hierarchy-exception.service';
import { OrgChartHiddenBranchService } from './org-chart-hidden-branch.service';

import { OrgChartVersionService } from './org-chart-version.service';

import { OrgChartVersionReadPlanInterceptor } from './org-chart-version-read-plan.interceptor';

import { OrgChartVacancyService } from './vacancies/org-chart-vacancy.service';
import { OrgChartDirectoryExportService } from './org-chart-directory-export.service';

import { OrgChartWorkforceEventsService } from './workforce-events/org-chart-workforce-events.service';
import { OrgChartSecondInCommandService } from './org-chart-second-in-command.service';
import { EvaluationCompetenciesController } from './evaluation-competencies/evaluation-competencies.controller';
import { EvaluationCompetenciesService } from './evaluation-competencies/evaluation-competencies.service';
import { EvaluationsDbClient } from './evaluation-competencies/evaluations-db.client';

import { Vacancy } from './vacancies/entities/vacancy.entity';

import { Hierarchy } from '../catalogs/entities/hierarchy.entity';

import { Area } from '../catalogs/entities/area.entity';

import { School } from '../catalogs/entities/school.entity';

import { Program } from '../catalogs/entities/program.entity';

import { City } from '../catalogs/entities/city.entity';

import { Region } from '../catalogs/entities/region.entity';

import { Campus } from '../catalogs/entities/campus.entity';

import { ContractType } from '../catalogs/entities/contract-type.entity';

import { OrgVisualRelation } from './entities/org-visual-relation.entity';

import { OrgVisualRelationOverride } from './entities/org-visual-relation-override.entity';

import { OrgVisualRelationPositionChild } from './entities/org-visual-relation-position-child.entity';

import { OrgChartVersion } from './entities/org-chart-version.entity';

import { OrgChartPersonOverride } from './entities/org-chart-person-override.entity';

import { OrgChartPhotosModule } from './photos/org-chart-photos.module';

import { ProfileModule } from '../profile/profile.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { OrgChartDirectoryExportAuditService } from './org-chart-directory-export-audit.service';
import { OrgChartPdfExportModule } from './pdf-export/org-chart-pdf-export.module';

@Module({
  imports: [
    forwardRef(() => ProfileModule),

    // Exportador PDF (estructura y fotos; el documento lo genera el renderizador independiente).
    OrgChartPdfExportModule,

    PermissionsModule,

    TypeOrmModule.forFeature([
      Person,

      Role,

      Hierarchy,

      Area,

      School,

      Program,

      City,

      Campus,

      ContractType,

      Region,

      OrgVisualRelation,

      OrgVisualRelationOverride,

      OrgVisualRelationPositionChild,

      OrgChartVersion,

      OrgChartPersonOverride,

      Vacancy,
    ]),

    OrgChartPhotosModule,
  ],

  controllers: [
    OrgChartController,
    OrgChartVersionController,
    EvaluationCompetenciesController,
  ],

  providers: [
    OrgChartService,

    OrgChartCvService,

    OrgChartCompetenciesService,

    CompetencyPeopleSearchService,

    OrgChartPersonLocationService,
    CompetencyTreeSearchService,

    OrgChartVideoService,

    OrgChartVideoTicketService,

    OrgChartVideoStreamService,

    OrgChartVideoDriveStreamClient,

    OrgChartTreeEngine,

    OrgChartVisibilityService,

    OrgChartVersionService,

    OrgChartVacancyService,

    OrgChartWorkforceEventsService,

    OrgChartSecondInCommandService,

    EvaluationsDbClient,

    EvaluationCompetenciesService,

    OrgChartChangeTokenService,

    OrgChartHierarchyExceptionService,

    OrgChartHiddenBranchService,

    OrgChartVersionReadPlanInterceptor,

    OrgChartDirectoryExportService,

    OrgChartDirectoryExportAuditService,
  ],

  exports: [OrgChartService, OrgChartVisibilityService, OrgChartVersionService],
})
export class OrgChartModule {}
