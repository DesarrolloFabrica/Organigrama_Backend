import { NotFoundException } from '@nestjs/common';
import { In } from 'typeorm';
import { OrgChartVacancyService } from './org-chart-vacancy.service';
import type { Vacancy } from './entities/vacancy.entity';

/** Ubicaciones sintéticas (lo que devolvería la consulta de placements). */
const PLACEMENT_ROWS = [
  {
    person_id: '1144',
    boss_id: null,
    full_name: 'Raíz',
    area_id: '1',
    area_name: 'DIRECCION',
  },
  {
    person_id: '20',
    boss_id: '1144',
    full_name: 'Coord A',
    area_id: '100',
    area_name: 'AREA A',
  },
  {
    person_id: '21',
    boss_id: '20',
    full_name: 'Analista A',
    area_id: '100',
    area_name: 'AREA A',
  },
  {
    person_id: '22',
    boss_id: '20',
    full_name: 'Cabeza Escuela 7',
    area_id: '100',
    area_name: 'AREA A',
    school_id: '7',
  },
  {
    person_id: '50',
    boss_id: '1144',
    full_name: 'Sin área',
    area_id: null,
    area_name: null,
  },
];

function vacancy(
  id: string,
  areaId: string | null,
  quantity = 1,
  schoolId: string | null = null,
  programId: string | null = null,
): Vacancy {
  return {
    id,
    area_id: areaId,
    school_id: schoolId,
    program_id: programId,
    position_name: `Cargo ${id}`,
    curricular_line: null,
    quantity,
    operation_status: 'requisition_sent',
    created_at: new Date('2026-11-25T10:00:00Z'),
    updated_at: new Date('2026-11-25T10:00:00Z'),
  };
}

describe('OrgChartVacancyService.getVacanciesForNode', () => {
  let service: OrgChartVacancyService;
  let vacancyRepo: { find: jest.Mock };
  let dataSource: { query: jest.Mock };
  let personActive: boolean;

  beforeEach(() => {
    personActive = true;
    vacancyRepo = {
      find: jest.fn().mockResolvedValue([vacancy('1', '100', 3)]),
    };
    const emptyRepo = { find: jest.fn().mockResolvedValue([]) };
    // Escuela 7 en core.school (nombre que acompaña a la ubicación).
    const schoolRepo = {
      find: jest.fn().mockResolvedValue([{ id: '7', name: 'ESCUELA SIETE' }]),
    };
    // Programa 600 → escuela 7 (relación oficial core.program.school_id).
    const programRepo = {
      find: jest
        .fn()
        .mockResolvedValue([{ id: '600', name: 'Programa', school_id: '7' }]),
    };
    dataSource = {
      query: jest.fn((sql: string) => {
        if (/FROM core\.person WHERE id = \$1/.test(sql)) {
          return Promise.resolve(personActive ? [{ id: 'x' }] : []);
        }
        return Promise.resolve(PLACEMENT_ROWS);
      }),
    };
    service = new OrgChartVacancyService(
      vacancyRepo as never,
      emptyRepo as never,
      schoolRepo as never,
      programRepo as never,
      dataSource as never,
    );
    jest.spyOn(service['log'], 'log').mockImplementation(() => undefined);
  });

  it('raíz → todas las requisiciones visibles, sin filtro de área', async () => {
    const res = await service.getVacanciesForNode('1144', '4');
    expect(res.scope).toEqual({
      kind: 'global',
      personId: '1144',
      areaName: null,
    });
    expect(vacancyRepo.find).toHaveBeenCalledWith({
      where: { operation_status: 'requisition_sent' },
      order: { created_at: 'DESC' },
    });
    expect(res.items).toHaveLength(1);
  });

  it('cabeza de coordinación → filtra por el ID de su área', async () => {
    const res = await service.getVacanciesForNode('20', '4');
    expect(res.scope).toEqual({
      kind: 'coordination',
      personId: '20',
      areaName: 'AREA A',
    });
    expect(vacancyRepo.find).toHaveBeenCalledWith({
      where: { operation_status: 'requisition_sent', area_id: In(['100']) },
      order: { created_at: 'DESC' },
    });
    expect(res.items[0]).toMatchObject({ id: 1, areaId: 100, quantity: 3 });
  });

  it('cada requisición lleva su coordinación o Dirección (null si no hay grupo)', async () => {
    vacancyRepo.find.mockResolvedValue([
      vacancy('1', '100'),
      vacancy('2', '1'),
      vacancy('3', '999'),
      vacancy('4', null),
    ]);
    const res = await service.getVacanciesForNode('1144', '4');
    expect(res.items.map((i) => i.coordination)).toEqual([
      { kind: 'coordination', areaName: 'AREA A', headPersonIds: ['20'] },
      { kind: 'direction', areaName: 'DIRECCION', headPersonIds: ['1144'] },
      null,
      null,
    ]);
  });

  it('nodo bajo una coordinación sin requisiciones en su rama → bloque omitido', async () => {
    const res = await service.getVacanciesForNode('21', '4');
    expect(res).toEqual({
      items: [],
      scope: { kind: 'none', personId: '21', areaName: null },
    });
    // Consulta solo las de su coordinación para decidir su rama.
    expect(vacancyRepo.find).toHaveBeenCalledWith({
      where: { operation_status: 'requisition_sent', area_id: In(['100']) },
      order: { created_at: 'DESC' },
    });
  });

  it('cabeza de escuela → rama con su requisición como directa', async () => {
    vacancyRepo.find.mockResolvedValue([
      vacancy('1', '100', 2, '7'),
      vacancy('2', '100'),
    ]);
    const res = await service.getVacanciesForNode('22', '4');
    expect(res.scope).toEqual({
      kind: 'branch',
      personId: '22',
      areaName: 'AREA A',
    });
    expect(res.items).toHaveLength(1);
    expect(res.items[0]).toMatchObject({
      id: 1,
      quantity: 2,
      relation: 'direct',
      placement: {
        status: 'placed',
        personId: '22',
        path: ['20', '22'],
        via: 'school',
        schoolId: '7',
      },
    });
  });

  it('la cabeza de la coordinación ve toda la rama y distingue directas de descendientes', async () => {
    vacancyRepo.find.mockResolvedValue([
      vacancy('1', '100', 2, '7'),
      vacancy('2', '100'),
      vacancy('3', '100', 1, '99'),
    ]);
    const res = await service.getVacanciesForNode('20', '4');
    expect(res.items.map((i) => [i.id, i.relation])).toEqual([
      [1, 'descendant'],
      [2, 'direct'],
      [3, 'unresolved'],
    ]);
    expect(res.items[2].placement).toMatchObject({
      status: 'unresolved',
      reason: 'school-without-node',
      schoolId: '99',
    });
  });

  it('solo con programa se ubica por la escuela oficial del programa', async () => {
    vacancyRepo.find.mockResolvedValue([vacancy('4', '100', 1, null, '600')]);
    const res = await service.getVacanciesForNode('22', '4');
    expect(res.items[0]).toMatchObject({
      relation: 'direct',
      placement: {
        via: 'program-school',
        schoolId: '7',
        // Sin escuela propia: el nombre es el de la escuela del programa.
        schoolName: 'ESCUELA SIETE',
      },
    });
    expect(res.items[0].schoolName).toBeNull();
  });

  it('cabeza de escuela sin requisiciones → bloque visible y vacío', async () => {
    vacancyRepo.find.mockResolvedValue([vacancy('2', '100')]);
    const res = await service.getVacanciesForNode('22', '4');
    expect(res).toEqual({
      items: [],
      scope: { kind: 'branch', personId: '22', areaName: 'AREA A' },
    });
  });

  it('coordinación cuya cabeza no tiene área → lista vacía, nunca global', async () => {
    const res = await service.getVacanciesForNode('50', '4');
    expect(res.scope.kind).toBe('coordination');
    expect(res.items).toEqual([]);
    expect(vacancyRepo.find).not.toHaveBeenCalled();
  });

  it('persona inexistente o inactiva → 404, sin listar vacantes', async () => {
    personActive = false;
    await expect(
      service.getVacanciesForNode('999', '4'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(vacancyRepo.find).not.toHaveBeenCalled();
  });

  it('las ubicaciones se leen con la versión resuelta como primer parámetro', async () => {
    await service.getVacanciesForNode('20', '7');
    const placementsCall = dataSource.query.mock.calls.find(([sql]: [string]) =>
      /FROM placements e/.test(sql),
    ) as [string, unknown[]] | undefined;
    expect(placementsCall?.[1]).toEqual(['7']);
  });

  it('la lista global sin parámetros conserva su contrato (solo items)', async () => {
    const res = await service.getVacancies();
    expect(Object.keys(res)).toEqual(['items']);
    expect(vacancyRepo.find).toHaveBeenCalledWith({
      where: { operation_status: 'requisition_sent' },
      order: { created_at: 'DESC' },
    });
  });
});
