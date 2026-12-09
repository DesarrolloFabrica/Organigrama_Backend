import { ForbiddenException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import type { OrgViewerContext } from '../org-viewer-context';
import { EvaluationCompetenciesService } from './evaluation-competencies.service';
import type { EvaluationsDbClient } from './evaluations-db.client';

const viewer = (permissions: string[]): OrgViewerContext => ({
  personId: '1',
  eduEmail: 'quien@cun.edu.co',
  permissions,
});

function build(opts: {
  configured?: boolean;
  rows?: unknown[];
  fail?: boolean;
  email?: string | null;
}) {
  const dataSource = {
    query: jest
      .fn()
      .mockResolvedValue(
        opts.email === undefined
          ? [{ edu_email: 'Ana.Perez@cun.edu.co' }]
          : [{ edu_email: opts.email }],
      ),
  } as unknown as DataSource;
  const db = {
    isConfigured: () => opts.configured ?? true,
    query: opts.fail
      ? jest.fn().mockRejectedValue(new Error('timeout'))
      : jest.fn().mockResolvedValue(opts.rows ?? []),
  } as unknown as EvaluationsDbClient;
  return {
    service: new EvaluationCompetenciesService(dataSource, db),
    db,
    dataSource,
  };
}

describe('EvaluationCompetenciesService', () => {
  it('sin ORG_PERFORMANCE_READ responde 403, aunque tenga ORG_READ_ALL u ORG_ADMIN', async () => {
    const { service, db } = build({});
    await expect(
      service.getForPerson(viewer(['ORG_READ_ALL', 'ORG_ADMIN']), '10'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.query).not.toHaveBeenCalled();
  });

  it('sin conexión configurada responde NOT_CONFIGURED sin consultar', async () => {
    const { service, dataSource } = build({ configured: false });
    const res = await service.getForPerson(
      viewer(['ORG_PERFORMANCE_READ']),
      '10',
    );
    expect(res.status).toBe('NOT_CONFIGURED');
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('consulta con el correo normalizado y el inicio del periodo de 6 meses', async () => {
    const { service, db } = build({
      rows: [
        {
          instanceId: 'i',
          evaluatorId: 'e',
          isSelf: false,
          templateCode: 'EVAL_ANALISTA',
          submittedAt: '2026-11-01T00:00:00Z',
          categoryName: 'Trabajo en equipo',
          competencyType: 'ORGANIZACIONAL',
          categoryAverage: 6,
        },
      ],
    });
    const res = await service.getForPerson(
      viewer(['ORG_PERFORMANCE_READ']),
      '10',
      new Date('2026-12-09T12:00:00Z'),
    );
    expect(db.query).toHaveBeenCalledWith(expect.any(String), [
      'ana_perez@cun.edu.co',
      '2026-06-09T12:00:00.000Z',
    ]);
    expect(res.status).toBe('OK');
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
    );
    expect(res.status).toBe('NO_EVALUATIONS');
  });

  it('si Evaluaciones falla responde UNAVAILABLE y no lo guarda en caché', async () => {
    const { service, db } = build({ fail: true });
    const v = viewer(['ORG_PERFORMANCE_READ']);
    expect((await service.getForPerson(v, '10')).status).toBe('UNAVAILABLE');
    await service.getForPerson(v, '10');
    expect(db.query).toHaveBeenCalledTimes(2);
  });

  it('persona sin correo institucional → NO_EMAIL', async () => {
    const { service, db } = build({ email: null });
    const res = await service.getForPerson(
      viewer(['ORG_PERFORMANCE_READ']),
      '10',
    );
    expect(res.status).toBe('NO_EMAIL');
    expect(db.query).not.toHaveBeenCalled();
  });
});
