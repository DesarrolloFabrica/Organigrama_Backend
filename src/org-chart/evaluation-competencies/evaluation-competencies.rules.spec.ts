import {
  aggregateCompetencies,
  classifyPerspective,
  competencyKey,
  levelForPosition,
  positionToScore1to5,
  relativePosition,
  scaleMaxForSubmittedAt,
  type InstanceCategoryRow,
} from './evaluation-competencies.rules';

const row = (over: Partial<InstanceCategoryRow>): InstanceCategoryRow => ({
  instanceId: 'i1',
  evaluatorId: 'boss',
  isSelf: false,
  templateCode: 'EVAL_ANALISTA',
  submittedAt: '2026-10-10T15:00:00Z',
  categoryName: 'Trabajo en equipo',
  competencyType: 'ORGANIZACIONAL',
  categoryAverage: 6,
  ...over,
});

describe('escala por fecha de envío', () => {
  it('antes del corte (28-ago-2026 19:00 Bogotá) es 1–5; desde el corte, 1–6', () => {
    expect(scaleMaxForSubmittedAt('2026-08-28T23:59:59Z')).toBe(5);
    expect(scaleMaxForSubmittedAt('2026-08-29T00:00:00Z')).toBe(6);
    expect(scaleMaxForSubmittedAt(new Date('2026-12-01T00:00:00Z'))).toBe(6);
  });
});

describe('niveles oficiales', () => {
  // Cortes oficiales de Evaluaciones: 1–5 → 4.5/3.8/3.0 ; 1–6 → 5.375/4.5/3.5
  it.each([
    [4.5, 5, 'EXCELENTE'],
    [4.49, 5, 'BUENO'],
    [3.8, 5, 'BUENO'],
    [3.79, 5, 'EN_MEJORA'],
    [3.0, 5, 'EN_MEJORA'],
    [2.99, 5, 'CRITICO'],
    [5.375, 6, 'EXCELENTE'],
    [5.25, 6, 'BUENO'],
    [4.5, 6, 'BUENO'],
    [4.375, 6, 'EN_MEJORA'],
    [3.5, 6, 'EN_MEJORA'],
    [3.49, 6, 'CRITICO'],
  ] as const)('%s en escala 1–%s es %s', (avg, scale, level) => {
    expect(levelForPosition(relativePosition(avg, scale))).toBe(level);
  });

  it('expresa la posición en 1–5 sin alterar las notas 1–5', () => {
    expect(positionToScore1to5(relativePosition(4, 5))).toBe(4);
    expect(positionToScore1to5(relativePosition(6, 6))).toBe(5);
    expect(positionToScore1to5(relativePosition(1, 6))).toBe(1);
    expect(positionToScore1to5(relativePosition(3.5, 6))).toBe(3);
  });
});

describe('quién calificó', () => {
  it('distingue jefe, equipo y autoevaluación', () => {
    expect(
      classifyPerspective({ templateCode: 'LIDER_TO_DOCENTE', isSelf: false }),
    ).toBe('BOSS');
    expect(
      classifyPerspective({ templateCode: 'EVAL_ANALISTA', isSelf: false }),
    ).toBe('BOSS');
    expect(
      classifyPerspective({ templateCode: 'DOCENTE_TO_LIDER', isSelf: false }),
    ).toBe('TEAM');
    expect(
      classifyPerspective({ templateCode: 'lite_to_coord', isSelf: false }),
    ).toBe('TEAM');
    // Coordinador-Jefatura: el equipo del área califica a su titular (siempre hacia arriba).
    expect(
      classifyPerspective({
        templateCode: 'EVAL_COORDINADOR_JEFATURA',
        isSelf: false,
      }),
    ).toBe('TEAM');
    expect(
      classifyPerspective({
        templateCode: 'LIDER_TO_COORDINADOR',
        isSelf: false,
      }),
    ).toBe('TEAM');
    expect(
      classifyPerspective({
        templateCode: 'COORDINADOR_TO_LIDER',
        isSelf: false,
      }),
    ).toBe('BOSS');
    expect(
      classifyPerspective({ templateCode: 'EVAL_PROFESIONAL', isSelf: false }),
    ).toBe('BOSS');
    expect(
      classifyPerspective({
        templateCode: 'DOCENTE_AUTOEVAL_ROL',
        isSelf: false,
      }),
    ).toBe('SELF');
    expect(
      classifyPerspective({ templateCode: 'CUALQUIERA', isSelf: true }),
    ).toBe('SELF');
  });
});

describe('agregación', () => {
  it('agrupa por competencia sin tildes y pondera cada evaluación por igual', () => {
    const groups = aggregateCompetencies([
      row({
        instanceId: 'a',
        categoryAverage: 6,
        categoryName: 'Trabajo en equipo',
      }),
      row({
        instanceId: 'b',
        categoryAverage: 4.5,
        categoryName: 'Trabajo  en Equipo ',
      }),
      row({
        instanceId: 'c',
        categoryAverage: 5,
        submittedAt: '2026-07-01T00:00:00Z', // escala 1–5 → posición 1
        categoryName: 'trabajo en equipo',
      }),
    ]);
    expect(groups).toHaveLength(1);
    const [item] = groups[0].competencies;
    expect(groups[0].perspective).toBe('BOSS');
    expect(item.key).toBe(competencyKey('Trabajo en equipo'));
    expect(item.evaluations).toBe(3);
    expect(item.sourceScales).toEqual([5, 6]);
    // posiciones: 1, 0.7, 1 → 0.9 → 4.6 en 1–5, Excelente
    expect(item.score).toBe(4.6);
    expect(item.level).toBe('EXCELENTE');
    expect(item.lastSubmittedAt).toBe('2026-10-10T15:00:00.000Z');
  });

  it('devuelve solo las 5 mejores de mayor a menor y cuenta el total del grupo', () => {
    const notas = [3, 6, 4, 5.5, 2, 5, 4.5];
    const groups = aggregateCompetencies(
      notas.map((n, i) =>
        row({
          instanceId: `i${i}`,
          categoryName: `Competencia ${i}`,
          categoryAverage: n,
        }),
      ),
    );
    const [g] = groups;
    expect(g.totalCompetencies).toBe(7);
    expect(g.competencies).toHaveLength(5);
    expect(g.competencies.map((c) => c.name)).toEqual([
      'Competencia 1', // 6
      'Competencia 3', // 5.5
      'Competencia 5', // 5
      'Competencia 6', // 4.5
      'Competencia 2', // 4
    ]);
    const scores = g.competencies.map((c) => c.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
  });

  it('en empate de nota va primero la competencia con más evaluaciones', () => {
    const [g] = aggregateCompetencies([
      row({ instanceId: 'a', categoryName: 'Alfa', categoryAverage: 5 }),
      row({ instanceId: 'b', categoryName: 'Beta', categoryAverage: 5 }),
      row({ instanceId: 'c', categoryName: 'Beta', categoryAverage: 5 }),
    ]);
    expect(g.competencies.map((c) => c.name)).toEqual(['Beta', 'Alfa']);
  });

  it('excluye competencias técnicas del cargo y promedios no numéricos', () => {
    const groups = aggregateCompetencies([
      row({
        categoryName: 'Conocimiento del cargo',
        competencyType: 'TECNICA',
      }),
      row({ instanceId: 'x', categoryAverage: Number.NaN }),
    ]);
    expect(groups).toEqual([]);
  });

  it('separa por quién calificó y ordena perspectivas y competencias', () => {
    const groups = aggregateCompetencies([
      row({
        instanceId: '1',
        templateCode: 'DOCENTE_TO_LIDER',
        evaluatorId: 't1',
        categoryName: 'Respeto',
        categoryAverage: 3,
      }),
      row({
        instanceId: '2',
        templateCode: 'DOCENTE_TO_LIDER',
        evaluatorId: 't2',
        categoryName: 'Respeto',
        categoryAverage: 5,
      }),
      row({ instanceId: '3', categoryName: 'Respeto', categoryAverage: 4 }),
      row({ instanceId: '3', categoryName: 'Innovación', categoryAverage: 6 }),
    ]);
    expect(groups.map((g) => g.perspective)).toEqual(['BOSS', 'TEAM']);
    expect(groups[0].competencies.map((c) => c.name)).toEqual([
      'Innovación',
      'Respeto',
    ]);
    expect(groups[1].competencies[0]).toMatchObject({
      evaluations: 2,
      evaluators: 2,
      score: 3.4,
    });
  });
});
