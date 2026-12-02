import { groupDirectoryByCoordination } from '../org-chart-directory-coordinations';
import {
  isSchoolNode,
  placeVacancies,
  type VacancyPlacementInput,
} from './org-chart-vacancy-placement';
import {
  buildVacancyAttributionIndex,
  type VacancyScopePlacement,
} from './org-chart-vacancy-scope';

/**
 * Forma del organigrama real con escuelas anidadas (ids sintéticos):
 *
 *   1144 Raíz (DIR)
 *   └── 5 Coordinación General (DIR)
 *       ├── 100 Operación Académica (área 1)
 *       │   ├── 110 Escuela A (área 1, escuela 10)
 *       │   │   ├── 111 Docente A (escuela 10)
 *       │   │   └── 112 Docente A2 (escuela 10)
 *       │   ├── 120 Escuela B (área 1, escuela 20), sin equipo
 *       │   ├── 130 Escuela C (área 1, escuela 30)
 *       │   │   └── 131 Docente de otra escuela (escuela 10, más abajo)
 *       │   ├── 140 Escuela D1 (escuela 40) ─┐ empate a la misma
 *       │   └── 141 Escuela D2 (escuela 40) ─┘ profundidad
 *       └── 200 Especializaciones (área 2)
 */
const ROOT = '1144';

function p(
  personId: string,
  bossId: string | null,
  areaId: string,
  areaName: string,
  schoolId: string | null = null,
): VacancyScopePlacement {
  return {
    personId,
    bossId,
    areaId,
    areaName,
    schoolId,
    fullName: `Persona ${personId}`,
  };
}

const DIR = ['9', 'DIRECCION'] as const;
const OA = ['1', 'OPERACION ACADEMICA'] as const;
const ESP = ['2', 'ESPECIALIZACIONES'] as const;

const PLACEMENTS: VacancyScopePlacement[] = [
  p(ROOT, null, ...DIR),
  p('5', ROOT, ...DIR),
  p('100', '5', ...OA),
  p('110', '100', ...OA, '10'),
  p('111', '110', ...OA, '10'),
  p('112', '110', ...OA, '10'),
  p('120', '100', ...OA, '20'),
  p('130', '100', ...OA, '30'),
  p('131', '130', ...OA, '10'),
  p('140', '100', ...OA, '40'),
  p('141', '100', ...OA, '40'),
  p('200', '5', ...ESP),
];

const PROGRAM_SCHOOL = new Map<string, string | null>([
  ['501', '20'],
  ['502', null],
]);

function placeAll(inputs: VacancyPlacementInput[], placements = PLACEMENTS) {
  const grouping = groupDirectoryByCoordination(placements, ROOT);
  return placeVacancies(
    inputs,
    placements,
    grouping,
    buildVacancyAttributionIndex(placements, grouping),
    PROGRAM_SCHOOL,
  );
}

const v = (
  id: string,
  areaId: string | null,
  schoolId: string | null = null,
  programId: string | null = null,
): VacancyPlacementInput => ({ id, areaId, schoolId, programId });

describe('placeVacancies', () => {
  it('la escuela ubica la requisición en la cabeza de esa escuela dentro de la rama', () => {
    const placed = placeAll([v('1', '1', '10')]);
    expect(placed.get('1')).toEqual({
      status: 'placed',
      personId: '110',
      path: ['100', '110'],
      via: 'school',
      schoolId: '10',
    });
  });

  it('solo con programa usa la escuela oficial del programa', () => {
    expect(placeAll([v('2', '1', null, '501')]).get('2')).toEqual({
      status: 'placed',
      personId: '120',
      path: ['100', '120'],
      via: 'program-school',
      schoolId: '20',
    });
  });

  it('sin escuela (ni programa con escuela) es de la cabeza de la coordinación', () => {
    const placed = placeAll([v('3', '1'), v('4', '1', null, '502')]);
    for (const id of ['3', '4']) {
      expect(placed.get(id)).toEqual({
        status: 'placed',
        personId: '100',
        path: ['100'],
        via: 'area',
        schoolId: null,
      });
    }
  });

  it('una persona de la escuela más abajo, bajo otra escuela, no compite con la cabeza', () => {
    // 131 tiene la escuela 10 pero cuelga de la escuela C (profundidad 2).
    expect(placeAll([v('5', '1', '10')]).get('5')).toMatchObject({
      status: 'placed',
      personId: '110',
    });
  });

  it('dos nodos de la escuela a la misma profundidad: sin ubicar, con los candidatos', () => {
    expect(placeAll([v('6', '1', '40')]).get('6')).toEqual({
      status: 'unresolved',
      path: ['100'],
      reason: 'school-ambiguous',
      schoolId: '40',
      candidateIds: ['140', '141'],
    });
  });

  describe('escuela repartida entre equipos (caso Fábrica, 2-dic-2026)', () => {
    // 300 Fábrica (área 3)
    // ├── 310 Líder de Desarrollo (escuela 1)
    // │   ├── 311, 312, 313 Audiovisual (escuela 4)
    // │   └── 314 Desarrollador (escuela 1)
    // └── 320 Líder de Contenidos (escuela 82)
    //     ├── 321 Audiovisual (escuela 4)
    //     └── 322 Analista (escuela 3)
    const FAB = ['3', 'FABRICA Y DESARROLLO'] as const;
    const fabrica = (extra: VacancyScopePlacement[] = []) => [
      ...PLACEMENTS,
      p('300', '5', ...FAB),
      p('310', '300', ...FAB, '1'),
      p('311', '310', ...FAB, '4'),
      p('312', '310', ...FAB, '4'),
      p('313', '310', ...FAB, '4'),
      p('314', '310', ...FAB, '1'),
      p('320', '300', ...FAB, '82'),
      p('321', '320', ...FAB, '4'),
      p('322', '320', ...FAB, '3'),
      ...extra,
    ];

    it('va al nodo que reúne a la mayoría de las personas de la escuela', () => {
      expect(placeAll([v('20', '3', '4')], fabrica()).get('20')).toEqual({
        status: 'placed',
        personId: '310',
        path: ['300', '310'],
        via: 'school-majority',
        schoolId: '4',
      });
    });

    it('la escuela con tope único no cambia', () => {
      expect(placeAll([v('21', '3', '82')], fabrica()).get('21')).toEqual({
        status: 'placed',
        personId: '320',
        path: ['300', '320'],
        via: 'school',
        schoolId: '82',
      });
    });

    it('sin mayoría estricta (empate entre equipos): sigue sin ubicar', () => {
      const tie = fabrica([
        p('323', '320', ...FAB, '4'),
        p('324', '320', ...FAB, '4'),
      ]);
      // 3 bajo 310 y 3 bajo 320: solo la cabeza reúne más de la mitad.
      expect(placeAll([v('22', '3', '4')], tie).get('22')).toMatchObject({
        status: 'unresolved',
        reason: 'school-ambiguous',
        schoolId: '4',
      });
    });
  });

  it('una escuela sin nodo en la rama: sin ubicar, aunque exista en otra coordinación', () => {
    // La escuela 10 existe en Operación Académica, no en Especializaciones.
    expect(placeAll([v('7', '2', '10'), v('8', '1', '99')])).toEqual(
      new Map([
        [
          '7',
          {
            status: 'unresolved',
            path: ['200'],
            reason: 'school-without-node',
            schoolId: '10',
            candidateIds: [],
          },
        ],
        [
          '8',
          {
            status: 'unresolved',
            path: ['100'],
            reason: 'school-without-node',
            schoolId: '99',
            candidateIds: [],
          },
        ],
      ]),
    );
  });

  it('el área de la Dirección queda en la raíz y un área sin grupo no se ubica', () => {
    const placed = placeAll([v('9', '9'), v('10', '77')]);
    expect(placed.get('9')).toEqual({
      status: 'placed',
      personId: ROOT,
      path: [ROOT],
      via: 'direction',
      schoolId: null,
    });
    expect(placed.get('10')).toEqual({ status: 'unassigned' });
  });

  it('sin escuela y con varias cabezas en la coordinación: sin ubicar', () => {
    const twoHeads = [...PLACEMENTS, p('210', '5', '3', 'ESPECIALIZACIONES')];
    expect(placeAll([v('11', '2')], twoHeads).get('11')).toEqual({
      status: 'unresolved',
      path: ['200', '210'],
      reason: 'multiple-heads',
      schoolId: null,
      candidateIds: [],
    });
  });
});

describe('isSchoolNode', () => {
  const grouping = groupDirectoryByCoordination(PLACEMENTS, ROOT);
  it('reconoce las cabezas de escuela, con o sin equipo', () => {
    expect(isSchoolNode(PLACEMENTS, grouping, '110')).toBe(true);
    expect(isSchoolNode(PLACEMENTS, grouping, '120')).toBe(true);
  });
  it('no lo es quien cuelga de otro nodo de su escuela, ni quien no tiene escuela', () => {
    expect(isSchoolNode(PLACEMENTS, grouping, '111')).toBe(false);
    expect(isSchoolNode(PLACEMENTS, grouping, '100')).toBe(false);
    expect(isSchoolNode(PLACEMENTS, grouping, ROOT)).toBe(false);
  });
});
