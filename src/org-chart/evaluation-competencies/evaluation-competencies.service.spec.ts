import { ForbiddenException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import type { OrgChartVisibilityService } from '../org-chart-visibility.service';
import type { OrgViewerContext } from '../org-viewer-context';
import { EvaluationCompetenciesService } from './evaluation-competencies.service';
import type { EvaluationsDbClient } from './evaluations-db.client';

const VERSION = '7';

const viewer = (permissions: string[], personId = '1'): OrgViewerContext => ({
  personId,
  eduEmail: 'quien@cun.edu.co',
  permissions,
});

const ROW = {
  instanceId: 'i',
  evaluatorId: 'e',
  isSelf: false,
  templateCode: 'EVAL_ANALISTA',
  submittedAt: '2026-11-01T00:00:00Z',
  categoryName: 'Trabajo en equipo',
  competencyType: 'ORGANIZACIONAL',
  categoryAverage: 6,
};

function build(opts: {
  configured?: boolean;
  rows?: unknown[];
  fail?: boolean;
  email?: string | null;
  /** hierarchy_id de quien consulta (null = sin nivel). */
  viewerHierarchy?: string | null;
  team?: string[];
}) {
  const dataSource = {
    query: jest.fn((sql: string) => {
      if (sql.includes('hierarchy_id')) {
        return Promise.resolve(
          opts.viewerHierarchy === undefined
            ? [{ hierarchy_id: '5' }]
            : [{ hierarchy_id: opts.viewerHierarchy }],
        );
      }
      return Promise.resolve(
        opts.email === undefined
          ? [{ edu_email: 'Ana.Perez@cun.edu.co' }]
          : [{ edu_email: opts.email }],
      );
    }),
  } as unknown as DataSource;
  const db = {
    isConfigured: () => opts.configured ?? true,
    query: opts.fail
      ? jest.fn().mockRejectedValue(new Error('timeout'))
      : jest.fn().mockResolvedValue(opts.rows ?? []),
  } as unknown as EvaluationsDbClient;
  const getVisibleDescendantIds = jest
    .fn()
    .mockResolvedValue(new Set(opts.team ?? []));
  const visibility = {
    getVisibleDescendantIds,
  } as unknown as OrgChartVisibilityService;
  return {
    service: new EvaluationCompetenciesService(dataSource, db, visibility),
    db,
    dataSource,
    getVisibleDescendantIds,
  };
}

describe('EvaluationCompetenciesService', () => {
  describe('acceso completo (ORG_PERFORMANCE_READ)', () => {
    it('sin permiso ni nivel de coordinador responde 403, aunque tenga ORG_READ_ALL u ORG_ADMIN', async () => {
      const { service, db } = build({});
      await expect(
        service.getForPerson(
          viewer(['ORG_READ_ALL', 'ORG_ADMIN']),
          '10',
          VERSION,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(db.query).not.toHaveBeenCalled();
    });

    it('sin conexión configurada responde NOT_CONFIGURED sin consultar la persona', async () => {
      const { service, dataSource } = build({ configured: false });
      const res = await service.getForPerson(
        viewer(['ORG_PERFORMANCE_READ']),
        '10',
        VERSION,
      );
      expect(res.status).toBe('NOT_CONFIGURED');
      expect(res.detail).toBe('FULL');
      expect(dataSource.query).not.toHaveBeenCalled();
    });

    it('consulta con el correo normalizado y el inicio del periodo de 6 meses; trae nota y nivel', async () => {
      const { service, db, getVisibleDescendantIds } = build({ rows: [ROW] });
      const res = await service.getForPerson(
        viewer(['ORG_PERFORMANCE_READ']),
        '10',
        VERSION,
        new Date('2026-12-09T12:00:00Z'),
      );
      expect(db.query).toHaveBeenCalledWith(expect.any(String), [
        'ana_perez@cun.edu.co',
        '2026-06-09T12:00:00.000Z',
      ]);
      expect(getVisibleDescendantIds).not.toHaveBeenCalled();
      expect(res.status).toBe('OK');
      expect(res.detail).toBe('FULL');
      expect(res.perspectives[0].competencies[0]).toMatchObject({
        name: 'Trabajo en equipo',
        levelLabel: 'Excelente',
        score: 5,
      });
    });

    it('sin evaluaciones responde NO_EVALUATIONS (sin evaluar, no «bajo»)', async () => {
      const { service } = build({ rows: [] });
      const res = await service.getForPerson(
        viewer(['ORG_PERFORMANCE_READ']),
        '10',
        VERSION,
      );
      expect(res.status).toBe('NO_EVALUATIONS');
    });

    it('si Evaluaciones falla responde UNAVAILABLE y no lo guarda en caché', async () => {
      const { service, db } = build({ fail: true });
      const v = viewer(['ORG_PERFORMANCE_READ']);
      expect((await service.getForPerson(v, '10', VERSION)).status).toBe(
        'UNAVAILABLE',
      );
      await service.getForPerson(v, '10', VERSION);
      expect(db.query).toHaveBeenCalledTimes(2);
    });

    it('persona sin correo institucional → NO_EMAIL', async () => {
      const { service, db } = build({ email: null });
      const res = await service.getForPerson(
        viewer(['ORG_PERFORMANCE_READ']),
        '10',
        VERSION,
      );
      expect(res.status).toBe('NO_EMAIL');
      expect(db.query).not.toHaveBeenCalled();
    });

    it('getAccess → FULL sin consultar el nivel jerárquico', async () => {
      const { service, dataSource } = build({});
      await expect(
        service.getAccess(viewer(['ORG_PERFORMANCE_READ'])),
      ).resolves.toEqual({ mode: 'FULL' });
      expect(dataSource.query).not.toHaveBeenCalled();
    });
  });

  describe('coordinadores (niveles 2 y 3): solo su equipo y solo nombres', () => {
    it.each(['2', '3'])('nivel %s → getAccess TEAM_NAMES_ONLY', async (h) => {
      const { service } = build({ viewerHierarchy: h });
      await expect(service.getAccess(viewer([]))).resolves.toEqual({
        mode: 'TEAM_NAMES_ONLY',
      });
    });

    it.each([['1'], ['4'], ['5'], [null]])(
      'nivel %s → getAccess NONE',
      async (h) => {
        const { service } = build({ viewerHierarchy: h });
        await expect(service.getAccess(viewer([]))).resolves.toEqual({
          mode: 'NONE',
        });
      },
    );

    it('persona de su equipo → solo nombres, en orden, sin nota, nivel, conteos ni fechas', async () => {
      const { service, getVisibleDescendantIds } = build({
        viewerHierarchy: '3',
        team: ['10'],
        rows: [
          ROW,
          {
            ...ROW,
            instanceId: 'j',
            categoryName: 'Respeto',
            categoryAverage: 3,
          },
        ],
      });
      const res = await service.getForPerson(viewer([], '1'), '10', VERSION);
      expect(getVisibleDescendantIds).toHaveBeenCalledWith(
        expect.objectContaining({ personId: '1' }),
        VERSION,
      );
      expect(res.detail).toBe('NAMES_ONLY');
      expect(res.status).toBe('OK');
      expect(res.perspectives[0].competencies).toEqual([
        { key: 'TRABAJO EN EQUIPO', name: 'Trabajo en equipo' },
        { key: 'RESPETO', name: 'Respeto' },
      ]);
      const json = JSON.stringify(res);
      for (const campo of [
        'score',
        'level',
        'levelLabel',
        'evaluations',
        'evaluators',
        'lastSubmittedAt',
        'sourceScales',
        'totalCompetencies',
        'Excelente',
      ]) {
        expect(json).not.toContain(campo);
      }
    });

    it('persona fuera de su equipo → 403 sin consultar Evaluaciones', async () => {
      const { service, db } = build({ viewerHierarchy: '2', team: ['11'] });
      await expect(
        service.getForPerson(viewer([], '1'), '10', VERSION),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(db.query).not.toHaveBeenCalled();
    });

    it('su propia ficha → 403 (solo ve a su equipo)', async () => {
      const { service, db } = build({
        viewerHierarchy: '2',
        team: ['1', '10'],
      });
      await expect(
        service.getForPerson(viewer([], '1'), '1', VERSION),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(db.query).not.toHaveBeenCalled();
    });

    it('la caché de la persona se comparte: un coordinador nunca recibe la versión completa', async () => {
      const { service, db } = build({
        viewerHierarchy: '3',
        team: ['10'],
        rows: [ROW],
      });
      const full = await service.getForPerson(
        viewer(['ORG_PERFORMANCE_READ'], '99'),
        '10',
        VERSION,
      );
      const names = await service.getForPerson(viewer([], '1'), '10', VERSION);
      expect(db.query).toHaveBeenCalledTimes(1);
      expect(full.detail).toBe('FULL');
      expect(names.detail).toBe('NAMES_ONLY');
      expect(JSON.stringify(names)).not.toContain('score');
    });
  });
});
