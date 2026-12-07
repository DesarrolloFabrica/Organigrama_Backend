/**
 * Prueba HTTP de `GET /api/org-chart/competency-tree-search` y
 * `GET /api/org-chart/competency-tree-skills` con la cadena real:
 * JwtAuthGuard global → OrgChartVersionReadPlanInterceptor → OrgChartController.
 * El servicio de skills en el árbol y el de versiones son dobles.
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
import { OrgChartPersonLocationService } from '../locations/org-chart-person-location.service';
import { CompetencyTreeSearchService } from './competency-tree-search.service';

describe('Skills en el árbol (HTTP)', () => {
  let app: INestApplication<App>;
  let jwt: JwtService;
  let tree: { search: jest.Mock; skillCatalog: jest.Mock };
  let explorer: { search: jest.Mock };
  let versionService: {
    resolveReadPlan: jest.Mock;
    resolveVersionForRequest: jest.Mock;
  };
  let planKeySeen: string | null;

  const token = (permissions: string[] = []) =>
    jwt.sign({
      personId: '500',
      googleSubject: 'sub-sintetico',
      googleEmail: 'usuario.sintetico@example.test',
      eduEmail: 'usuario.sintetico@example.test',
      permissions,
    });
  const get = (url: string, bearer?: string) => {
    const req = request(app.getHttpServer()).get(url);
    return bearer ? req.set('Authorization', `Bearer ${bearer}`) : req;
  };

  beforeAll(async () => {
    tree = { search: jest.fn(), skillCatalog: jest.fn() };
    explorer = { search: jest.fn() };
    versionService = {
      resolveReadPlan: jest.fn(),
      resolveVersionForRequest: jest.fn(),
    };
    const unused = {};
    const moduleRef = await Test.createTestingModule({
      imports: [
        JwtModule.register({ secret: 'jwt-solo-pruebas-skills-arbol' }),
      ],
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
        { provide: CompetencyTreeSearchService, useValue: tree },
        { provide: CompetencyPeopleSearchService, useValue: explorer },
        { provide: OrgChartPersonLocationService, useValue: unused },
        { provide: OrgChartService, useValue: unused },
        { provide: OrgChartVacancyService, useValue: unused },
        { provide: OrgChartCvService, useValue: unused },
        { provide: OrgChartWorkforceEventsService, useValue: unused },
        { provide: OrgChartCompetenciesService, useValue: unused },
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
    planKeySeen = null;
    const capture = (versionId: string) => {
      planKeySeen = getOrgChartVersionReadPlanCacheKey(versionId);
    };
    tree.search.mockReset().mockImplementation((_v, versionId: string) => {
      capture(versionId);
      return Promise.resolve({ active: true, total: 0 });
    });
    tree.skillCatalog
      .mockReset()
      .mockImplementation((_v, versionId: string) => {
        capture(versionId);
        return Promise.resolve({ skills: [] });
      });
    explorer.search.mockReset().mockResolvedValue({ total: 0 });
    versionService.resolveReadPlan.mockReset().mockResolvedValue({
      globalVersionId: '4',
      overlays: [{ versionId: '9' }],
      applyPlanta: true,
      applyExceptions: true,
      cacheKey: 'g4|o9|planta|exc',
    });
    versionService.resolveVersionForRequest.mockReset().mockResolvedValue('4');
  });

  it('anónimo → 401 en ambos endpoints sin consultar competencias', async () => {
    await get('/api/org-chart/competency-tree-search?skills=A|B|c').expect(401);
    await get('/api/org-chart/competency-tree-skills?q=re').expect(401);
    expect(tree.search).not.toHaveBeenCalled();
    expect(tree.skillCatalog).not.toHaveBeenCalled();
  });

  it('pasa viewer, versión del plan y todos los criterios', async () => {
    await get(
      '/api/org-chart/competency-tree-search?skills=A%7CB%7Cc&skills=D%7CE%7Cf&domain=D&specialty=E&q=ana&page=2&pageSize=10&versionId=7&versionCode=X',
      token(['ORG_READ_ALL']),
    ).expect(200);
    const [viewer, versionId, input] = tree.search.mock.calls[0] as [
      { personId: string; permissions: string[] },
      string,
      Record<string, unknown>,
    ];
    expect(viewer.personId).toBe('500');
    expect(viewer.permissions).toEqual(['ORG_READ_ALL']);
    expect(versionId).toBe('4');
    expect(input).toEqual({
      skills: ['A|B|c', 'D|E|f'],
      domain: 'D',
      specialty: 'E',
      q: 'ana',
      page: '2',
      pageSize: '10',
    });
    expect(planKeySeen).toBe('g4|o9|planta|exc');
    const [, params] = versionService.resolveVersionForRequest.mock
      .calls[0] as [unknown, unknown];
    expect(params).toEqual({ versionId: '7', versionCode: 'X' });
  });

  it('pasa contextos y términos repetidos; un término con coma no se parte', async () => {
    await get(
      '/api/org-chart/competency-tree-search?contexts=D&contexts=D%7CE&terms=IA&terms=dise%C3%B1o%2C%20ux',
      token(['ORG_READ_ALL']),
    ).expect(200);
    const [, , input] = tree.search.mock.calls[0] as [
      unknown,
      string,
      Record<string, unknown>,
    ];
    expect(input).toEqual(
      expect.objectContaining({
        contexts: ['D', 'D|E'],
        terms: ['IA', 'diseño, ux'],
      }),
    );
  });

  it('autocompletado con el plan de lectura y sus filtros', async () => {
    await get(
      '/api/org-chart/competency-tree-skills?q=react&domain=D&specialty=E&limit=5',
      token(),
    ).expect(200);
    expect(tree.skillCatalog).toHaveBeenCalledWith(
      expect.objectContaining({ personId: '500', permissions: [] }),
      '4',
      { q: 'react', domain: 'D', specialty: 'E', limit: '5' },
    );
    expect(planKeySeen).toBe('g4|o9|planta|exc');
  });

  it('21 · el endpoint del explorador conserva su ruta y su contrato de entrada', async () => {
    await get(
      '/api/org-chart/competency-people-search?domain=D&specialty=E&skills=a,b&page=1&pageSize=24',
      token(),
    ).expect(200);
    expect(explorer.search).toHaveBeenCalledWith(
      expect.objectContaining({ personId: '500' }),
      '4',
      { domain: 'D', specialty: 'E', skills: 'a,b', page: '1', pageSize: '24' },
    );
    expect(tree.search).not.toHaveBeenCalled();
  });
});
