import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  normalizeSecondInCommandScopes,
  OrgChartSecondInCommandService,
} from './org-chart-second-in-command.service';
import { runWithOrgChartVersionReadPlan } from './org-chart-version-read-plan';
import type { OrgNode } from './types/org-node.type';

function node(id: string, overrides: Partial<OrgNode> = {}): OrgNode {
  return {
    id,
    document: id,
    name: `Persona ${id}`,
    nodeKind: 'person',
    role_id: null,
    role: null,
    relation_id: null,
    parent_person_id: null,
    assignment_status: null,
    assignment_label: null,
    current_workforce_event: null,
    current_workforce_event_count: 0,
    second_in_command_scopes: [],
    hierarchy_id: null,
    hierarchy: null,
    area_id: null,
    area: null,
    school_id: null,
    school: null,
    program_id: null,
    program: null,
    email: null,
    edu_email: null,
    phone: null,
    direct_reports_count: 0,
    children: [],
    city: null,
    campus: null,
    contract_type: null,
    region_id: null,
    location: null,
    photoUrl: null,
    ...overrides,
  };
}

/** Plan de lectura de la versión vigente (con Planta) o de una histórica. */
function withPlan<T>(applyPlanta: boolean, fn: () => Promise<T>): Promise<T> {
  return runWithOrgChartVersionReadPlan(
    {
      globalVersionId: '4',
      overlays: [],
      applyPlanta,
      cacheKey: `g4|onone${applyPlanta ? '|planta' : ''}`,
    },
    fn,
  ) as Promise<T>;
}

describe('normalizeSecondInCommandScopes', () => {
  it.each<[unknown, string[]]>([
    [null, []],
    ['DESARROLLO', []],
    [[], []],
    [['  SABER   PRO '], ['SABER PRO']],
    [['', '   ', 42, null], []],
    [['Bellas Artes', 'BELLAS ARTES'], ['Bellas Artes']],
    [['X'.repeat(121)], []],
  ])('%j → %j', (raw, expected) => {
    expect(normalizeSecondInCommandScopes(raw)).toEqual(expected);
  });

  it('acota a 10 alcances', () => {
    const raw = Array.from({ length: 15 }, (_, i) => `U${i}`);
    expect(normalizeSecondInCommandScopes(raw)).toHaveLength(10);
  });
});

describe('OrgChartSecondInCommandService', () => {
  /** Parámetros de la primera consulta. */
  const queryParams = (): unknown =>
    (dataSource.query.mock.calls as unknown[][])[0][1];
  let service: OrgChartSecondInCommandService;
  let dataSource: { query: jest.Mock };

  beforeEach(async () => {
    dataSource = { query: jest.fn() };
    const moduleRef = await Test.createTestingModule({
      providers: [
        OrgChartSecondInCommandService,
        { provide: getDataSourceToken(), useValue: dataSource },
        { provide: DataSource, useValue: dataSource },
      ],
    }).compile();
    service = moduleRef.get(OrgChartSecondInCommandService);
  });

  it('versión vigente: adjunta los alcances en todo el árbol con una sola consulta', async () => {
    dataSource.query.mockResolvedValue([
      { person_id: '11', scopes: ['INGENIERIAS'] },
    ]);
    const tree = node('1', {
      children: [node('11'), node('12', { children: [node('121')] })],
    });

    const result = await withPlan(true, () => service.attachToTree(tree));

    expect(dataSource.query).toHaveBeenCalledTimes(1);
    expect(queryParams()).toEqual([['1', '11', '12', '121']]);
    expect(result.second_in_command_scopes).toEqual([]);
    expect(result.children[0].second_in_command_scopes).toEqual([
      'INGENIERIAS',
    ]);
    expect(result.children[1].children[0].second_in_command_scopes).toEqual([]);
    // No muta el nodo de entrada (puede venir de la caché del árbol).
    expect(tree.children[0].second_in_command_scopes).toEqual([]);
  });

  it('versión histórica o borrador: no consulta y deja los alcances vacíos', async () => {
    const result = await withPlan(false, () =>
      service.attachToNodes([node('11', { second_in_command_scopes: ['X'] })]),
    );
    expect(dataSource.query).not.toHaveBeenCalled();
    expect(result[0].second_in_command_scopes).toEqual([]);
  });

  it('sin plan de lectura: no consulta', async () => {
    const result = await service.attachToNodes([node('11')]);
    expect(dataSource.query).not.toHaveBeenCalled();
    expect(result[0].second_in_command_scopes).toEqual([]);
  });

  it('una vacante nunca se marca como segunda al mando', async () => {
    dataSource.query.mockResolvedValue([{ person_id: '50', scopes: ['X'] }]);
    const [result] = await withPlan(true, () =>
      service.attachToNodes([node('50', { nodeKind: 'vacancy' })]),
    );
    expect(result.second_in_command_scopes).toEqual([]);
  });

  it('base sin la columna de Orbit: vacío y no vuelve a intentarlo', async () => {
    dataSource.query.mockRejectedValue(
      Object.assign(new Error('column does not exist'), { code: '42703' }),
    );
    const first = await withPlan(true, () =>
      service.attachToNodes([node('11')]),
    );
    await withPlan(true, () => service.attachToNodes([node('12')]));
    expect(first[0].second_in_command_scopes).toEqual([]);
    expect(dataSource.query).toHaveBeenCalledTimes(1);
  });

  it('otro error de base: no rompe el árbol y reintenta en la siguiente petición', async () => {
    dataSource.query.mockRejectedValue(new Error('timeout'));
    const result = await withPlan(true, () =>
      service.attachToNodes([node('11')]),
    );
    await withPlan(true, () => service.attachToNodes([node('12')]));
    expect(result[0].second_in_command_scopes).toEqual([]);
    expect(dataSource.query).toHaveBeenCalledTimes(2);
  });

  it('ignora ids no numéricos', async () => {
    dataSource.query.mockResolvedValue([]);
    await withPlan(true, () => service.attachToNodes([node('abc'), node('7')]));
    expect(queryParams()).toEqual([['7']]);
  });
});
