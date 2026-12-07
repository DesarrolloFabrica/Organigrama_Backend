import type { DataSource, EntityManager } from 'typeorm';
import { OrgChartHiddenBranchService } from './org-chart-hidden-branch.service';
import { hiddenBranchPersonIdsSql } from './org-chart-hidden-branch.sql';
import type { OrgChartHierarchyExceptionService } from './org-chart-hierarchy-exception.service';
import {
  runWithOrgChartVersionReadPlan,
  type OrgChartVersionReadPlan,
} from './org-chart-version-read-plan';

function plan(
  overrides: Partial<OrgChartVersionReadPlan> = {},
): OrgChartVersionReadPlan {
  return {
    globalVersionId: '4',
    overlays: [],
    applyPlanta: true,
    applyExceptions: true,
    cacheKey: 'g4|onone|planta|exc',
    ...overrides,
  };
}

describe('OrgChartHiddenBranchService', () => {
  let query: jest.Mock;
  let suppressionsAvailable: boolean;
  let service: OrgChartHiddenBranchService;

  beforeEach(() => {
    suppressionsAvailable = true;
    query = jest
      .fn()
      .mockResolvedValue([{ person_id: '1193' }, { person_id: '2001' }]);
    const dataSource = { manager: { query } } as unknown as DataSource;
    const exceptions = {
      isSuppressionLayerAvailable: jest.fn(() =>
        Promise.resolve(suppressionsAvailable),
      ),
    } as unknown as OrgChartHierarchyExceptionService;
    service = new OrgChartHiddenBranchService(dataSource, exceptions);
  });

  it('fuera de un plan de lectura no oculta a nadie', async () => {
    await expect(service.getHiddenPersonIds('4')).resolves.toEqual(new Set());
    expect(query).not.toHaveBeenCalled();
  });

  it.each([
    ['versión histórica o borrador (sin Planta)', plan({ applyPlanta: false })],
    ['sin capa de excepciones', plan({ applyExceptions: false })],
  ])('%s → vacío, sin consultar', async (_label, readPlan) => {
    const ids = await runWithOrgChartVersionReadPlan(readPlan, () =>
      service.getHiddenPersonIds('4'),
    );
    expect(ids).toEqual(new Set());
    expect(query).not.toHaveBeenCalled();
  });

  it('sin tabla de supresiones (039) → vacío', async () => {
    suppressionsAvailable = false;
    const ids = await runWithOrgChartVersionReadPlan(plan(), () =>
      service.getHiddenPersonIds('4'),
    );
    expect(ids).toEqual(new Set());
    expect(query).not.toHaveBeenCalled();
  });

  it('en la vigente consulta la función publicada y cachea por plan hasta clearCache', async () => {
    const first = await runWithOrgChartVersionReadPlan(plan(), () =>
      service.getHiddenPersonIds('4'),
    );
    expect(first).toEqual(new Set(['1193', '2001']));
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain(
      'organigrama.org_chart_effective_relations_published($1, ARRAY[]::bigint[])',
    );
    expect(sql).toContain("s.status = 'ACTIVE'");
    expect(params).toEqual(['4']);

    await runWithOrgChartVersionReadPlan(plan(), () =>
      service.getHiddenPersonIds('4'),
    );
    expect(query).toHaveBeenCalledTimes(1);

    service.clearCache();
    await runWithOrgChartVersionReadPlan(plan(), () =>
      service.getHiddenPersonIds('4'),
    );
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('con overlays los pasa como $2', async () => {
    await runWithOrgChartVersionReadPlan(
      plan({
        overlays: [
          {
            versionId: '6',
            scopeCode: 'fabrica-contenidos',
            scopeLabel: 'Fábrica',
            rootPersonId: '49',
          },
        ],
        cacheKey: 'g4|o6|planta|exc',
      }),
      () => service.getHiddenPersonIds('4'),
    );
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('($1, $2::bigint[])');
    expect(params).toEqual(['4', ['6']]);
  });

  it('con manager lee en esa transacción y sin caché', async () => {
    const managerQuery = jest.fn().mockResolvedValue([{ person_id: '1352' }]);
    const manager = { query: managerQuery } as unknown as EntityManager;
    for (let i = 0; i < 2; i++) {
      const ids = await runWithOrgChartVersionReadPlan(plan(), () =>
        service.getHiddenPersonIds('4', { manager }),
      );
      expect(ids).toEqual(new Set(['1352']));
    }
    expect(managerQuery).toHaveBeenCalledTimes(2);
    expect(query).not.toHaveBeenCalled();
  });

  it('rechaza una raíz no numérica (va inline en el SQL)', () => {
    expect(() => hiddenBranchPersonIdsSql('1144; DROP')).toThrow(/numérica/);
  });
});
