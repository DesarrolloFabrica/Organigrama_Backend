import { In, Not } from 'typeorm';
import { OrgChartService } from './org-chart.service';
import type { OrgViewerContext } from './org-viewer-context';

const viewer: OrgViewerContext = {
  personId: '100',
  eduEmail: 'lector.sintetico@example.test',
  permissions: ['ORG_READ_ALL'],
};

type WhereClause = Record<string, unknown>;

function build(hiddenIds: Set<string> | null) {
  const persons = {
    find: jest
      .fn<Promise<unknown[]>, [{ where: WhereClause[] }]>()
      .mockResolvedValue([]),
  };
  const hiddenBranch = hiddenIds
    ? { getHiddenPersonIds: jest.fn().mockResolvedValue(hiddenIds) }
    : undefined;
  // Orden del constructor de OrgChartService.
  const service = new OrgChartService(
    undefined as never, // treeEngine
    undefined as never, // photoUrlBuilder
    undefined as never, // profilePhotoLookup
    undefined as never, // dataSource
    persons as never,
    undefined as never, // personOverrides
    undefined as never, // relationOverrides
    undefined as never, // roles
    undefined as never, // hierarchies
    undefined as never, // areas
    undefined as never, // schools
    undefined as never, // programs
    undefined as never, // cities
    undefined as never, // campuses
    undefined as never, // contractTypes
    undefined as never, // regions
    undefined as never, // profileService
    undefined as never, // visibility
    undefined as never, // workforceEvents
    hiddenBranch as never,
  );
  return { service, persons, hiddenBranch };
}

describe('OrgChartService.searchOrgChart — coordinaciones retiradas', () => {
  it('excluye en la consulta a las personas fuera del mapa vigente', async () => {
    const { service, persons, hiddenBranch } = build(new Set(['1193', '2001']));
    await service.searchOrgChart('liliana', viewer, '4');

    expect(hiddenBranch!.getHiddenPersonIds).toHaveBeenCalledWith('4');
    const { where } = persons.find.mock.calls[0][0];
    expect(where).toHaveLength(4);
    for (const clause of where) {
      expect(clause.is_active).toBe(true);
      expect(clause.id).toEqual(Not(In(['1193', '2001'])));
    }
  });

  it('sin personas ocultas la consulta no cambia', async () => {
    const { service, persons } = build(new Set());
    await service.searchOrgChart('liliana', viewer, '4');
    const { where } = persons.find.mock.calls[0][0];
    for (const clause of where) expect(clause).not.toHaveProperty('id');
  });

  it('sin el servicio (construcción manual) tampoco cambia', async () => {
    const { service, persons } = build(null);
    await service.searchOrgChart('liliana', viewer, '4');
    const { where } = persons.find.mock.calls[0][0];
    for (const clause of where) expect(clause).not.toHaveProperty('id');
  });
});
