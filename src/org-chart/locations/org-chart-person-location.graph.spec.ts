import {
  buildPersonLocationGraph,
  enumeratePersonLocations,
  locationNodeKey,
  type LocationEdgeRow,
  type LocationGraphInput,
  type LocationPositionChildRow,
} from './org-chart-person-location.graph';

const ROOT = '1';

function graphOf(
  edges: Array<[id: string, parent: string, child: string]>,
  options: {
    positionChildren?: Array<[parentRelationId: string, child: string]>;
    inactive?: string[];
    extraActive?: string[];
  } = {},
) {
  const edgeRows: LocationEdgeRow[] = edges.map(([id, parent, child]) => ({
    id,
    parentPersonId: parent,
    childPersonId: child,
  }));
  const pcRows: LocationPositionChildRow[] = (
    options.positionChildren ?? []
  ).map(([parentRelationId, child]) => ({
    parentRelationId,
    childPersonId: child,
  }));
  const active = new Set<string>([ROOT, ...(options.extraActive ?? [])]);
  for (const e of edgeRows) {
    active.add(e.parentPersonId);
    active.add(e.childPersonId);
  }
  for (const pc of pcRows) active.add(pc.childPersonId);
  for (const id of options.inactive ?? []) active.delete(id);
  const input: LocationGraphInput = {
    rootPersonId: ROOT,
    activePersonIds: active,
    edges: edgeRows,
    positionChildren: pcRows,
  };
  return buildPersonLocationGraph(input);
}

const keysOf = (paths: { personId: string; relationId: string | null }[][]) =>
  paths.map((p) => p.map(locationNodeKey).join(' > '));

describe('locationNodeKey', () => {
  it('usa la misma convención que orgMapNodeKey del frontend', () => {
    expect(locationNodeKey({ personId: '7', relationId: null })).toBe('7');
    expect(locationNodeKey({ personId: '7', relationId: '' })).toBe('7');
    expect(locationNodeKey({ personId: '7', relationId: '-12' })).toBe(
      '7::-12',
    );
  });
});

describe('buildPersonLocationGraph + enumeratePersonLocations', () => {
  it('ubica a la raíz con una ruta de un solo paso', () => {
    const graph = graphOf([['10', ROOT, '2']]);
    const { paths, truncated } = enumeratePersonLocations(graph, ROOT);
    expect(keysOf(paths)).toEqual(['1']);
    expect(truncated).toBe(false);
  });

  it('devuelve la ruta completa con la arista de cada nodo', () => {
    const graph = graphOf([
      ['10', ROOT, '2'],
      ['20', '2', '3'],
      ['30', '3', '4'],
    ]);
    const { paths } = enumeratePersonLocations(graph, '4');
    expect(keysOf(paths)).toEqual(['1 > 2::10 > 3::20 > 4::30']);
  });

  it('una persona con dos jefes tiene dos posiciones', () => {
    const graph = graphOf([
      ['10', ROOT, '2'],
      ['11', ROOT, '3'],
      ['20', '2', '9'],
      ['21', '3', '9'],
    ]);
    const { paths } = enumeratePersonLocations(graph, '9');
    expect(keysOf(paths)).toEqual(['1 > 2::10 > 9::20', '1 > 3::11 > 9::21']);
  });

  it('los hijos por posición mandan sobre los hijos por persona en esa posición', () => {
    // 2 ocupa dos posiciones (aristas 10 y 11). La posición 11 tiene equipo
    // propio (5); la 10 conserva los hijos por persona (4).
    const graph = graphOf(
      [
        ['10', ROOT, '2'],
        ['11', '3', '2'],
        ['12', ROOT, '3'],
        ['20', '2', '4'],
      ],
      { positionChildren: [['11', '5']] },
    );
    expect(keysOf(enumeratePersonLocations(graph, '5').paths)).toEqual([
      '1 > 3::12 > 2::11 > 5',
    ]);
    // 4 cuelga solo de la posición 10 (la 11 tiene hijos por posición).
    expect(keysOf(enumeratePersonLocations(graph, '4').paths)).toEqual([
      '1 > 2::10 > 4::20',
    ]);
  });

  it('un hijo por posición bajo dos posiciones aparece en ambas rutas', () => {
    const graph = graphOf(
      [
        ['10', ROOT, '2'],
        ['11', ROOT, '3'],
      ],
      {
        positionChildren: [
          ['10', '8'],
          ['11', '8'],
        ],
      },
    );
    expect(keysOf(enumeratePersonLocations(graph, '8').paths)).toEqual([
      '1 > 2::10 > 8',
      '1 > 3::11 > 8',
    ]);
  });

  it('un jefe inactivo corta su rama, como en el mapa', () => {
    const graph = graphOf(
      [
        ['10', ROOT, '2'],
        ['20', '2', '3'],
      ],
      { inactive: ['2'] },
    );
    expect(enumeratePersonLocations(graph, '3').paths).toEqual([]);
    expect(graph.keysByPerson.has('3')).toBe(false);
  });

  it('una persona activa fuera del grafo no tiene ubicación', () => {
    const graph = graphOf([['10', ROOT, '2']], { extraActive: ['99'] });
    expect(enumeratePersonLocations(graph, '99').paths).toEqual([]);
  });

  it('una raíz desconectada no produce ubicaciones', () => {
    const graph = graphOf([
      ['10', ROOT, '2'],
      ['50', '40', '41'],
    ]);
    expect(enumeratePersonLocations(graph, '41').paths).toEqual([]);
  });

  it('sin raíz activa no hay grafo', () => {
    const graph = graphOf([['10', ROOT, '2']], { inactive: [ROOT] });
    expect(graph.rootKey).toBeNull();
    expect(enumeratePersonLocations(graph, '2').paths).toEqual([]);
  });

  it('tolera ciclos sin bucles infinitos', () => {
    const graph = graphOf([
      ['10', ROOT, '2'],
      ['20', '2', '3'],
      ['30', '3', '2'],
    ]);
    const { paths } = enumeratePersonLocations(graph, '3');
    expect(keysOf(paths)).toEqual(['1 > 2::10 > 3::20']);
  });

  it('con dos aristas del mismo padre al mismo hijo gana la última (como el motor)', () => {
    const graph = graphOf([
      ['10', ROOT, '2'],
      ['11', ROOT, '2'],
    ]);
    expect(keysOf(enumeratePersonLocations(graph, '2').paths)).toEqual([
      '1 > 2::11',
    ]);
  });

  it('respeta el límite de ubicaciones e informa el recorte', () => {
    const edges: Array<[string, string, string]> = [];
    for (let i = 0; i < 5; i += 1) {
      edges.push([`1${i}`, ROOT, `${100 + i}`]);
      edges.push([`2${i}`, `${100 + i}`, '9']);
    }
    const graph = graphOf(edges);
    const limited = enumeratePersonLocations(graph, '9', { maxLocations: 3 });
    expect(limited.paths).toHaveLength(3);
    expect(limited.truncated).toBe(true);
    const exact = enumeratePersonLocations(graph, '9', { maxLocations: 5 });
    expect(exact.paths).toHaveLength(5);
    expect(exact.truncated).toBe(false);
  });

  it('respeta la profundidad máxima', () => {
    const graph = graphOf([
      ['10', ROOT, '2'],
      ['20', '2', '3'],
      ['30', '3', '4'],
    ]);
    expect(enumeratePersonLocations(graph, '4', { maxDepth: 3 }).paths).toEqual(
      [],
    );
    expect(
      enumeratePersonLocations(graph, '4', { maxDepth: 4 }).paths,
    ).toHaveLength(1);
  });
});
