import type { DataSource } from 'typeorm';
import {
  buildOrgChartVersionReadPlanCacheKey,
  runWithOrgChartVersionReadPlan,
  type OrgChartVersionReadPlan,
} from '../org-chart-version-read-plan';
import { OrgChartPersonLocationService } from './org-chart-person-location.service';

/*
 * Árbol sintético (raíz 1144, Dirección «DIRECCION GENERAL DE OPERACIONES»):
 *
 * 1144 (DIR)
 * ├─ 2  (DIR, staff)              arista 10
 * ├─ 3  (FABRICA, cabeza)         arista 11
 * │   ├─ 5 (FABRICA)              arista 30
 * │   └─ 6 (FABRICA)              arista 31
 * └─ 4  (ACADEMICA, cabeza)       arista 12
 *     └─ 6 (FABRICA, segunda posición) arista 40
 * 7 activo sin ubicación; 8 inactivo bajo 4 (arista 41).
 */
const EDGES = [
  { id: '10', parent_id: '1144', child_id: '2' },
  { id: '11', parent_id: '1144', child_id: '3' },
  { id: '12', parent_id: '1144', child_id: '4' },
  { id: '30', parent_id: '3', child_id: '5' },
  { id: '31', parent_id: '3', child_id: '6' },
  { id: '40', parent_id: '4', child_id: '6' },
  { id: '41', parent_id: '4', child_id: '8' },
];
const PEOPLE = [
  {
    id: '1144',
    full_name: 'Raíz',
    area_name: 'DIRECCION GENERAL DE OPERACIONES',
  },
  {
    id: '2',
    full_name: 'Staff',
    area_name: 'DIRECCION GENERAL DE OPERACIONES',
  },
  { id: '3', full_name: 'Cabeza F', area_name: 'FABRICA' },
  { id: '4', full_name: 'Cabeza A', area_name: 'ACADEMICA' },
  { id: '5', full_name: 'Persona 5', area_name: 'FABRICA' },
  { id: '6', full_name: 'Persona 6', area_name: 'FABRICA' },
];
const ACTIVE_OUTSIDE = new Set(['7']);

function makeDataSource() {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const answer = (sql: string, params: unknown[]): unknown[] => {
    if (sql.includes('org_visual_relation_position_child')) return [];
    if (sql.includes('parent_person_id <> r.child_person_id')) return EDGES;
    if (sql.includes('ANY($1::bigint[])')) {
      const wanted = new Set((params[0] as string[]) ?? []);
      return PEOPLE.filter((p) => wanted.has(p.id));
    }
    if (sql.includes('FROM core.person WHERE id = $1::bigint')) {
      const id = String(params[0]);
      return PEOPLE.some((p) => p.id === id) || ACTIVE_OUTSIDE.has(id)
        ? [{ ok: true }]
        : [];
    }
    throw new Error(`SQL inesperado: ${sql}`);
  };
  const query = jest.fn((sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    try {
      return Promise.resolve(answer(sql, params));
    } catch (error) {
      return Promise.reject(error as Error);
    }
  });
  return { dataSource: { query } as unknown as DataSource, calls, query };
}

describe('OrgChartPersonLocationService', () => {
  it('ubica a una persona con su ruta, nombres y coordinación', async () => {
    const { dataSource } = makeDataSource();
    const service = new OrgChartPersonLocationService(dataSource);

    const result = await service.locatePerson('5', '4');

    expect(result.status).toBe('LOCATED');
    expect(result.truncated).toBe(false);
    expect(result.locations).toEqual([
      {
        nodeKey: '5::30',
        relationId: '30',
        parentPersonId: '3',
        depth: 2,
        path: [
          { personId: '1144', relationId: null, name: 'Raíz' },
          { personId: '3', relationId: '11', name: 'Cabeza F' },
          { personId: '5', relationId: '30', name: 'Persona 5' },
        ],
        coordination: {
          kind: 'coordination',
          areaName: 'FABRICA',
          headPersonId: '3',
        },
      },
    ]);
  });

  it('devuelve todas las posiciones de una persona con varios jefes', async () => {
    const { dataSource } = makeDataSource();
    const service = new OrgChartPersonLocationService(dataSource);

    const result = await service.locatePerson('6', '4');

    expect(result.locations.map((l) => l.nodeKey)).toEqual(['6::31', '6::40']);
    expect(result.locations.map((l) => l.coordination?.areaName)).toEqual([
      'FABRICA',
      'ACADEMICA',
    ]);
  });

  it('clasifica la Dirección y la raíz', async () => {
    const { dataSource } = makeDataSource();
    const service = new OrgChartPersonLocationService(dataSource);

    const staff = await service.locatePerson('2', '4');
    expect(staff.locations[0].coordination).toEqual({
      kind: 'direction',
      areaName: 'DIRECCION GENERAL DE OPERACIONES',
      headPersonId: '1144',
    });

    const root = await service.locatePerson('1144', '4');
    expect(root.locations).toHaveLength(1);
    expect(root.locations[0]).toMatchObject({
      nodeKey: '1144',
      parentPersonId: null,
      depth: 0,
    });
  });

  it('distingue persona activa sin ubicación, inactiva e id inválido', async () => {
    const { dataSource, query } = makeDataSource();
    const service = new OrgChartPersonLocationService(dataSource);

    await expect(service.locatePerson('7', '4')).resolves.toMatchObject({
      status: 'NOT_IN_TREE',
      locations: [],
    });
    await expect(service.locatePerson('8', '4')).resolves.toMatchObject({
      status: 'NOT_FOUND',
      locations: [],
    });
    const callsBefore = query.mock.calls.length;
    await expect(service.locatePerson('1 OR 1=1', '4')).resolves.toMatchObject({
      status: 'NOT_FOUND',
    });
    // Un id no numérico no llega a la base.
    expect(query.mock.calls.length).toBe(callsBefore);
  });

  it('nunca expone datos de contacto ni de ficha', async () => {
    const { dataSource } = makeDataSource();
    const service = new OrgChartPersonLocationService(dataSource);
    const result = await service.locatePerson('5', '4');
    const json = JSON.stringify(result);
    for (const field of ['email', 'phone', 'document', 'edu_email', 'area']) {
      expect(json).not.toContain(`"${field}"`);
    }
  });

  it('locatePeople: varias personas con una lectura del índice y sin consultas por persona', async () => {
    const { dataSource, calls } = makeDataSource();
    const service = new OrgChartPersonLocationService(dataSource);

    const result = await service.locatePeople(
      ['5', '6', '7', '8', 'x', '5'],
      '4',
    );

    expect([...result.keys()]).toEqual(['5', '6', '7', '8']);
    expect(result.get('5')?.locations.map((l) => l.nodeKey)).toEqual(['5::30']);
    expect(result.get('6')?.locations.map((l) => l.nodeKey)).toEqual([
      '6::31',
      '6::40',
    ]);
    expect(result.get('7')).toEqual({ locations: [], truncated: false });
    expect(result.get('8')).toEqual({ locations: [], truncated: false });
    // Mismas rutas que la consulta individual de la fase 1.
    const single = await service.locatePerson('6', '4');
    expect(result.get('6')?.locations).toEqual(single.locations);
    // Aristas, hijos por posición y personas: 3 lecturas en total, ninguna
    // `isActivePerson` por persona.
    expect(calls).toHaveLength(3);
  });

  it('reutiliza el índice del mismo plan (una sola lectura de aristas)', async () => {
    const { dataSource, calls } = makeDataSource();
    const service = new OrgChartPersonLocationService(dataSource);

    await Promise.all([
      service.locatePerson('5', '4'),
      service.locatePerson('6', '4'),
    ]);
    await service.locatePerson('2', '4');

    const edgeReads = calls.filter((c) =>
      c.sql.includes('parent_person_id <> r.child_person_id'),
    );
    expect(edgeReads).toHaveLength(1);
  });

  it('lee las aristas con el plan de lectura (Planta, excepciones y overlays)', async () => {
    const { dataSource, calls } = makeDataSource();
    const service = new OrgChartPersonLocationService(dataSource);
    const plan: OrgChartVersionReadPlan = {
      globalVersionId: '4',
      overlays: [
        {
          versionId: '21',
          scopeCode: 'FABRICA',
          scopeLabel: 'Fábrica',
          rootPersonId: '3',
        },
      ],
      applyPlanta: true,
      applyExceptions: true,
      cacheKey: buildOrgChartVersionReadPlanCacheKey('4', ['21'], true, true),
    };

    await runWithOrgChartVersionReadPlan(plan, () =>
      service.locatePerson('5', '4'),
    );

    const edgeRead = calls.find((c) =>
      c.sql.includes('parent_person_id <> r.child_person_id'),
    )!;
    expect(edgeRead.sql).toContain(
      'organigrama.org_chart_effective_relations_published($1, $2::bigint[])',
    );
    expect(edgeRead.params).toEqual(['4', ['21']]);
  });

  it('separa la caché por plan de lectura', async () => {
    const { dataSource, calls } = makeDataSource();
    const service = new OrgChartPersonLocationService(dataSource);
    const planA: OrgChartVersionReadPlan = {
      globalVersionId: '4',
      overlays: [],
      applyPlanta: false,
      cacheKey: buildOrgChartVersionReadPlanCacheKey('4', []),
    };
    const planB: OrgChartVersionReadPlan = {
      ...planA,
      applyPlanta: true,
      cacheKey: buildOrgChartVersionReadPlanCacheKey('4', [], true),
    };

    await runWithOrgChartVersionReadPlan(planA, () =>
      service.locatePerson('5', '4'),
    );
    await runWithOrgChartVersionReadPlan(planB, () =>
      service.locatePerson('5', '4'),
    );

    const edgeReads = calls.filter((c) =>
      c.sql.includes('parent_person_id <> r.child_person_id'),
    );
    expect(edgeReads).toHaveLength(2);
    expect(edgeReads[0].sql).toContain('organigrama.org_visual_relation r');
    expect(edgeReads[1].sql).toContain(
      'organigrama.org_chart_effective_relations_planta',
    );
  });

  it('no deja en caché un fallo de lectura', async () => {
    const { dataSource, query } = makeDataSource();
    const service = new OrgChartPersonLocationService(dataSource);
    query.mockRejectedValueOnce(new Error('timeout'));

    await expect(service.locatePerson('5', '4')).rejects.toThrow('timeout');
    await expect(service.locatePerson('5', '4')).resolves.toMatchObject({
      status: 'LOCATED',
    });
  });
});
