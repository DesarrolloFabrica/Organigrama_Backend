import type { PersonLocationDto } from '../dto/person-locations.response.dto';
import {
  buildSkillKey,
  canonicalizeContextFilter,
  catalogAcceptsContext,
  cleanNameQuery,
  computeBranchCounts,
  computeCoordinationCounts,
  groupSkillsByContext,
  nameMatches,
  normalizeSearchText,
  parseSkillKey,
  readSkillKeyValues,
  toCoordinationRef,
} from './competency-tree-search.rules';

/** Ubicación sintética: `steps` = [personId, relationId|null][] desde la raíz. */
function location(
  steps: Array<[string, string | null]>,
  coordination: PersonLocationDto['coordination'] = null,
): PersonLocationDto {
  const path = steps.map(([personId, relationId]) => ({
    personId,
    relationId,
    name: `P${personId}`,
  }));
  const target = path[path.length - 1];
  return {
    nodeKey: target.relationId
      ? `${target.personId}::${target.relationId}`
      : target.personId,
    relationId: target.relationId,
    parentPersonId: path.length > 1 ? path[path.length - 2].personId : null,
    depth: path.length - 1,
    path,
    coordination,
  };
}

const FAB = {
  kind: 'coordination' as const,
  areaName: 'FÁBRICA',
  headPersonId: '3',
};
const B2B = {
  kind: 'coordination' as const,
  areaName: 'B2B',
  headPersonId: '4',
};

describe('competency-tree-search.rules', () => {
  describe('identidad exacta de skill', () => {
    it('construye y lee DOMINIO|ESPECIALIDAD|skill', () => {
      const key = buildSkillKey({
        domainCode: 'SOFTWARE_ENGINEERING',
        specialtyCode: 'FRONTEND_ENGINEERING',
        skillCode: 'react',
      });
      expect(key).toBe('SOFTWARE_ENGINEERING|FRONTEND_ENGINEERING|react');
      expect(parseSkillKey(key)).toEqual({
        domainCode: 'SOFTWARE_ENGINEERING',
        specialtyCode: 'FRONTEND_ENGINEERING',
        skillCode: 'react',
      });
    });

    it('el código de skill puede contener el separador', () => {
      expect(parseSkillKey('A|B|c|d')).toEqual({
        domainCode: 'A',
        specialtyCode: 'B',
        skillCode: 'c|d',
      });
    });

    it.each(['', 'react', 'A|react', '|B|c', 'A||c', 'A|B|', 'x'.repeat(301)])(
      'rechaza la clave malformada %p',
      (raw) => {
        expect(parseSkillKey(raw)).toBeNull();
      },
    );

    it('acepta skills repetido o separado por comas y deduplica en orden', () => {
      expect(readSkillKeyValues(['A|B|c, A|B|d', 'A|B|c', ' '])).toEqual([
        'A|B|c',
        'A|B|d',
      ]);
      expect(readSkillKeyValues(undefined)).toEqual([]);
    });

    it('solo acepta especialidades del catálogo bajo su dominio', () => {
      expect(
        catalogAcceptsContext({
          domainCode: 'SOFTWARE_ENGINEERING',
          specialtyCode: 'FRONTEND_ENGINEERING',
          skillCode: 'x',
        }),
      ).toBe(true);
      expect(
        catalogAcceptsContext({
          domainCode: 'DATA_ANALYTICS',
          specialtyCode: 'FRONTEND_ENGINEERING',
          skillCode: 'x',
        }),
      ).toBe(false);
      expect(
        catalogAcceptsContext({
          domainCode: 'NO_EXISTE',
          specialtyCode: 'FRONTEND_ENGINEERING',
          skillCode: 'x',
        }),
      ).toBe(false);
    });
  });

  describe('filtro avanzado (mismas reglas que el explorador)', () => {
    it('la especialidad exige dominio', () => {
      expect(canonicalizeContextFilter(null, 'FRONTEND_ENGINEERING')).toEqual({
        domainCode: null,
        specialtyCode: null,
        warnings: [
          { code: 'SPECIALTY_REQUIRES_DOMAIN', value: 'FRONTEND_ENGINEERING' },
        ],
      });
    });

    it('dominio desconocido y especialidad fuera del dominio', () => {
      expect(canonicalizeContextFilter('NOPE', null).warnings).toEqual([
        { code: 'DOMAIN_INVALID', value: 'NOPE' },
      ]);
      const outside = canonicalizeContextFilter(
        'DATA_ANALYTICS',
        'FRONTEND_ENGINEERING',
      );
      expect(outside.domainCode).toBe('DATA_ANALYTICS');
      expect(outside.specialtyCode).toBeNull();
      expect(outside.warnings[0].code).toBe('SPECIALTY_OUTSIDE_DOMAIN');
    });
  });

  it('agrupa por contexto exacto y deduplica skills dentro del grupo', () => {
    expect(
      groupSkillsByContext([
        { domainCode: 'D', specialtyCode: 'S1', skillCode: 'a' },
        { domainCode: 'D', specialtyCode: 'S2', skillCode: 'b' },
        { domainCode: 'D', specialtyCode: 'S1', skillCode: 'c' },
        { domainCode: 'D', specialtyCode: 'S1', skillCode: 'a' },
      ]),
    ).toEqual([
      { domainCode: 'D', specialtyCode: 'S1', skillCodes: ['a', 'c'] },
      { domainCode: 'D', specialtyCode: 'S2', skillCodes: ['b'] },
    ]);
  });

  describe('nombre', () => {
    it('ignora mayúsculas y tildes; exige todas las palabras', () => {
      expect(normalizeSearchText('  Ángela   PÉREZ ')).toBe('angela perez');
      expect(nameMatches('Ángela Pérez Ruiz', 'angela ruiz')).toBe(true);
      expect(nameMatches('Ángela Pérez Ruiz', 'angela gomez')).toBe(false);
      expect(nameMatches('Cualquiera', null)).toBe(true);
    });

    it('menos de 2 caracteres no filtra', () => {
      expect(cleanNameQuery(' a ')).toBeNull();
      expect(cleanNameQuery(' an ')).toBe('an');
    });
  });

  describe('conteo por rama', () => {
    it('cuenta niveles no cargados: todos los ancestros de la ruta', () => {
      const counts = computeBranchCounts([
        {
          personId: '9',
          locations: [
            location([
              ['1', null],
              ['2', '10'],
              ['3', '11'],
              ['4', '12'],
              ['9', '13'],
            ]),
          ],
        },
      ]);
      expect(counts).toEqual({ '1': 1, '2::10': 1, '3::11': 1, '4::12': 1 });
      // El propio nodo no se cuenta a sí mismo.
      expect(counts['9::13']).toBeUndefined();
    });

    it('una persona con dos posiciones en la misma rama cuenta una vez', () => {
      const counts = computeBranchCounts([
        {
          personId: '7',
          locations: [
            location([
              ['1', null],
              ['2', '10'],
              ['7', '20'],
            ]),
            location([
              ['1', null],
              ['2', '10'],
              ['5', '15'],
              ['7', '21'],
            ]),
          ],
        },
      ]);
      expect(counts['1']).toBe(1);
      expect(counts['2::10']).toBe(1);
      expect(counts['5::15']).toBe(1);
    });

    it('con posiciones en dos ramas cuenta en ambas; la raíz cuenta personas distintas', () => {
      const counts = computeBranchCounts([
        {
          personId: '7',
          locations: [
            location([
              ['1', null],
              ['2', '10'],
              ['7', '20'],
            ]),
            location([
              ['1', null],
              ['3', '11'],
              ['7', '21'],
            ]),
          ],
        },
        {
          personId: '8',
          locations: [
            location([
              ['1', null],
              ['3', '11'],
              ['8', '22'],
            ]),
          ],
        },
      ]);
      expect(counts).toEqual({ '1': 2, '2::10': 1, '3::11': 2 });
    });

    it('no cuenta a la persona bajo su propia otra posición', () => {
      const counts = computeBranchCounts([
        {
          personId: '7',
          locations: [
            location([
              ['1', null],
              ['7', '20'],
              ['7', '21'],
            ]),
          ],
        },
      ]);
      expect(counts).toEqual({ '1': 1 });
    });

    it('las coincidencias sin posición no cuentan en ninguna rama', () => {
      expect(computeBranchCounts([{ personId: '7', locations: [] }])).toEqual(
        {},
      );
    });
  });

  it('conteo por coordinación: personas distintas por coordinación y grupo de no ubicadas', () => {
    const counts = computeCoordinationCounts([
      {
        personId: '7',
        locations: [
          location(
            [
              ['1', null],
              ['3', '11'],
              ['7', '20'],
            ],
            FAB,
          ),
          location(
            [
              ['1', null],
              ['3', '11'],
              ['5', '12'],
              ['7', '21'],
            ],
            FAB,
          ),
          location(
            [
              ['1', null],
              ['4', '13'],
              ['7', '22'],
            ],
            B2B,
          ),
        ],
      },
      {
        personId: '8',
        locations: [
          location([
            ['1', null],
            ['8', '23'],
          ]),
        ],
      },
      { personId: '9', locations: [] },
    ]);
    expect(counts).toEqual([
      { ...B2B, headName: 'P4', count: 1 },
      { ...FAB, headName: 'P3', count: 1 },
      {
        kind: 'none',
        areaName: null,
        headPersonId: null,
        headName: null,
        count: 1,
      },
      {
        kind: 'unlocated',
        areaName: null,
        headPersonId: null,
        headName: null,
        count: 1,
      },
    ]);
  });

  it('referencia de coordinación', () => {
    expect(toCoordinationRef(null).kind).toBe('unlocated');
    expect(toCoordinationRef(location([['1', null]])).kind).toBe('none');
    expect(
      toCoordinationRef(
        location(
          [
            ['1', null],
            ['3', '1'],
          ],
          FAB,
        ),
      ),
    ).toEqual({ ...FAB, headName: 'P3' });
  });
});
