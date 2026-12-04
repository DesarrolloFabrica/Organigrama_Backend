/**
 * Prueba HTTP de `GET /api/org-chart/person/:personId/locations` con la cadena
 * real: JwtAuthGuard global → OrgChartVersionReadPlanInterceptor →
 * OrgChartController. El servicio de ubicaciones y el de versiones son dobles.
 * Datos sintéticos.
 */
import { INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AuthService } from '../../auth/auth.service';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { OrgChartController } from '../org-chart.controller';
import { OrgChartVersionService } from '../org-chart-version.service';
import { OrgChartService } from '../org-chart.service';
import { OrgChartCvService } from '../org-chart-cv.service';
import { OrgChartVacancyService } from '../vacancies/org-chart-vacancy.service';
import { OrgChartWorkforceEventsService } from '../workforce-events/org-chart-workforce-events.service';
import { OrgChartCompetenciesService } from '../org-chart-competencies.service';
import { CompetencyPeopleSearchService } from '../competency-people-search.service';
import { OrgChartVideoService } from '../video/org-chart-video.service';
import { OrgChartVideoStreamService } from '../video/org-chart-video-stream.service';
import { OrgChartChangeTokenService } from '../org-chart-change-token.service';
import { OrgChartDirectoryExportService } from '../org-chart-directory-export.service';
import { OrgChartVersionReadPlanInterceptor } from '../org-chart-version-read-plan.interceptor';
import { getOrgChartVersionReadPlanCacheKey } from '../org-chart-version-read-plan';
import { OrgChartPersonLocationService } from './org-chart-person-location.service';
import { CompetencyTreeSearchService } from '../competency-tree/competency-tree-search.service';

const LOCATED = {
  personId: '5',
  status: 'LOCATED',
  rootPersonId: '1144',
  truncated: false,
  locations: [
    {
      nodeKey: '5::30',
      relationId: '30',
      parentPersonId: '3',
      depth: 2,
      path: [
        { personId: '1144', relationId: null, name: 'Raíz' },
        { personId: '3', relationId: '11', name: 'Cabeza' },
        { personId: '5', relationId: '30', name: 'Persona' },
      ],
      coordination: {
        kind: 'coordination',
        areaName: 'FABRICA',
        headPersonId: '3',
      },
    },
  ],
};

describe('GET /api/org-chart/person/:personId/locations (HTTP)', () => {
  let app: INestApplication<App>;
  let jwt: JwtService;
  let locationService: { locatePerson: jest.Mock };
  let personDetail: jest.Mock;
  let versionService: {
    resolveReadPlan: jest.Mock;
    resolveVersionForRequest: jest.Mock;
  };
  let planKeySeenByService: string | null;

  const token = () =>
    jwt.sign({
      personId: '500',
      googleSubject: 'sub-sintetico',
      googleEmail: 'usuario.sintetico@example.test',
      eduEmail: 'usuario.sintetico@example.test',
      permissions: [],
    });
  const get = (url: string, bearer?: string) => {
    const req = request(app.getHttpServer()).get(url);
    return bearer ? req.set('Authorization', `Bearer ${bearer}`) : req;
  };

  beforeAll(async () => {
    locationService = { locatePerson: jest.fn() };
    personDetail = jest.fn();
    versionService = {
      resolveReadPlan: jest.fn(),
      resolveVersionForRequest: jest.fn(),
    };
    const unused = {};
    const moduleRef = await Test.createTestingModule({
      imports: [JwtModule.register({ secret: 'jwt-solo-pruebas-ubicaciones' })],
      controllers: [OrgChartController],
      providers: [
        {
          provide: AuthService,
          useFactory: (jwtService: JwtService) =>
            new AuthService(
              undefined as never,
              undefined as never,
              jwtService,
              undefined as never,
              undefined as never,
              undefined as never,
            ),
          inject: [JwtService],
        },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        OrgChartVersionReadPlanInterceptor,
        { provide: OrgChartVersionService, useValue: versionService },
        { provide: OrgChartPersonLocationService, useValue: locationService },
        { provide: CompetencyTreeSearchService, useValue: unused },
        {
          provide: OrgChartService,
          useValue: { getPersonDetail: personDetail },
        },
        { provide: OrgChartVacancyService, useValue: unused },
        { provide: OrgChartCvService, useValue: unused },
        { provide: OrgChartWorkforceEventsService, useValue: unused },
        { provide: OrgChartCompetenciesService, useValue: unused },
        { provide: CompetencyPeopleSearchService, useValue: unused },
        { provide: OrgChartVideoService, useValue: unused },
        { provide: OrgChartVideoStreamService, useValue: unused },
        { provide: OrgChartChangeTokenService, useValue: unused },
        { provide: OrgChartDirectoryExportService, useValue: unused },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.setGlobalPrefix('api');
    await app.init();
    jwt = moduleRef.get(JwtService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    planKeySeenByService = null;
    personDetail.mockReset();
    locationService.locatePerson
      .mockReset()
      .mockImplementation((personId: string, versionId: string) => {
        // El servicio corre dentro del plan de lectura de la petición.
        planKeySeenByService = getOrgChartVersionReadPlanCacheKey(versionId);
        return Promise.resolve({ ...LOCATED, personId });
      });
    versionService.resolveReadPlan.mockReset().mockResolvedValue({
      globalVersionId: '4',
      overlays: [{ versionId: '9' }],
      applyPlanta: true,
      applyExceptions: true,
      cacheKey: 'g4|o9|planta|exc',
    });
    versionService.resolveVersionForRequest.mockReset().mockResolvedValue('4');
  });

  it('anónimo → 401 sin consultar ubicaciones', async () => {
    await get('/api/org-chart/person/5/locations').expect(401);
    expect(locationService.locatePerson).not.toHaveBeenCalled();
  });

  it('autenticado → ubicaciones con el plan de lectura de la versión', async () => {
    const res = await get('/api/org-chart/person/5/locations', token()).expect(
      200,
    );
    expect(res.body).toEqual({ ...LOCATED, personId: '5' });
    expect(locationService.locatePerson).toHaveBeenCalledWith('5', '4');
    expect(planKeySeenByService).toBe('g4|o9|planta|exc');
  });

  it('pasa versionId y versionCode a la resolución de versión', async () => {
    await get(
      '/api/org-chart/person/5/locations?versionId=7&versionCode=X',
      token(),
    ).expect(200);
    const [, params] = versionService.resolveVersionForRequest.mock
      .calls[0] as [unknown, unknown];
    expect(params).toEqual({ versionId: '7', versionCode: 'X' });
  });

  it('no la atiende el detalle de persona (rutas distintas)', async () => {
    await get('/api/org-chart/person/5/locations', token()).expect(200);
    expect(personDetail).not.toHaveBeenCalled();
  });

  it('la respuesta no trae datos de contacto', async () => {
    const res = await get('/api/org-chart/person/5/locations', token()).expect(
      200,
    );
    const json = JSON.stringify(res.body);
    for (const field of ['email', 'phone', 'document', 'edu_email']) {
      expect(json).not.toContain(`"${field}"`);
    }
  });
});
