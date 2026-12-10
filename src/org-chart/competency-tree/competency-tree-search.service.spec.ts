/**
 * Búsqueda de skills en el árbol con el motor REAL del explorador
 * (`CompetencyPeopleSearchService`) sobre filas sintéticas, y el índice de
 * ubicaciones de la fase 1 como doble.
 */
import type { DataSource } from 'typeorm';
import type { Mc1PersonCompetenciesPresentationDto } from '../../mc-pipeline/person-profile/mc1-person-profile.types';
import { CompetencyPeopleSearchService } from '../competency-people-search.service';
import type { PersonLocationDto } from '../dto/person-locations.response.dto';
import type { OrgChartPersonLocationService } from '../locations/org-chart-person-location.service';
import type { OrgChartVisibilityService } from '../org-chart-visibility.service';
import type { OrgViewerContext } from '../org-viewer-context';
import type { PhotoUrlBuilder } from '../photos/photo-url.builder';
import { FIELD_BY_CODE } from './competency-tree-search.rules';
import { CompetencyTreeSearchService } from './competency-tree-search.service';

type Field = Mc1PersonCompetenciesPresentationDto['fields'][number];

const SE = 'SOFTWARE_ENGINEERING';
const FE = 'FRONTEND_ENGINEERING';
const BE = 'BACKEND_ENGINEERING';
const DA = 'DATA_ANALYTICS';
const BI = 'BUSINESS_INTELLIGENCE';
const PPM = 'PROJECT_PROGRAM_MGMT';
const PM = 'PROJECT_MANAGEMENT';

const key = (d: string, s: string, k: string) => `${d}|${s}|${k}`;
const REACT = key(SE, FE, 'react');
const TS = key(SE, FE, 'typescript');
const NEST = key(SE, BE, 'nestjs');
const TABLEROS = key(DA, BI, 'tableros_qa');
const DOC_FE = key(SE, FE, 'documentacion_tecnica_qa');
const DOC_PM = key(PPM, PM, 'documentacion_tecnica_qa');

const admin: OrgViewerContext = {
  personId: '900',
  eduEmail: 'admin.sintetico@example.test',
  permissions: ['ORG_READ_ALL'],
};
const leader: OrgViewerContext = {
  personId: '10',
  eduEmail: 'lider.sintetico@example.test',
  permissions: [],
};

function field(
  code: string,
  specialties: Record<string, Array<[string, string]>>,
  role: 'PRIMARY' | 'SECONDARY' = 'PRIMARY',
): Field {
  return {
    code,
    label: code,
    role,
    specialties: Object.entries(specialties).map(([sc, skills]) => ({
      code: sc,
      label: sc,
      skills: skills.map(([c, name]) => ({ code: c, name })),
    })),
    tools: [],
    competencyMap: { dimensions: [] },
    evidenceVolume: 'MEDIUM',
  };
}

function row(personId: string, name: string, fields: Field[]) {
  return {
    person_id: personId,
    display_name: name,
    edu_email: `p${personId}@example.test`,
    job_title: 'Profesional',
    payload_json: {
      status: 'AVAILABLE',
      source: 'CLOUD_PRESENTATION_STORE',
      fields,
    },
  };
}

/** Ubicación sintética bajo la raíz 1 → coordinación → persona. */
function loc(
  personId: string,
  relationId: string,
  head: [string, string, string] | null,
): PersonLocationDto {
  const path: PersonLocationDto['path'] = [
    { personId: '1', relationId: null, name: 'Raíz' },
  ];
  if (head)
    path.push({ personId: head[0], relationId: head[1], name: head[2] });
  path.push({ personId, relationId, name: `P${personId}` });
  return {
    nodeKey: `${personId}::${relationId}`,
    relationId,
    parentPersonId: path[path.length - 2].personId,
    depth: path.length - 1,
    path,
    coordination: head
      ? { kind: 'coordination', areaName: head[2], headPersonId: head[0] }
      : null,
  };
}

const FAB: [string, string, string] = ['3', '30', 'FÁBRICA'];
const B2B: [string, string, string] = ['4', '40', 'B2B'];

const ROWS = [
  // Una skill.
  row('11', 'Ana Frontend', [field(SE, { [FE]: [['react', 'React']] })]),
  // Varias skills del mismo contexto.
  row('12', 'Bruno Full', [
    field(SE, {
      [FE]: [
        ['react', 'React'],
        ['typescript', 'TypeScript'],
      ],
      [BE]: [['nestjs', 'NestJS']],
    }),
  ]),
  // Misma skill, otra coordinación; además otro dominio.
  row('13', 'Ángela Datos', [
    field(SE, { [FE]: [['react', 'React']] }, 'SECONDARY'),
    field(DA, { [BI]: [['tableros_qa', 'Tableros QA']] }),
  ]),
  // Mismo nombre de skill en dos especialidades distintas.
  row('14', 'Carla Docs', [
    field(SE, {
      [FE]: [['documentacion_tecnica_qa', 'Documentación técnica QA']],
    }),
  ]),
  row('15', 'Diego Gestión', [
    field(PPM, {
      [PM]: [['documentacion_tecnica_qa', 'Documentación técnica QA']],
    }),
  ]),
  // Varias posiciones y una persona sin posición vigente.
  row('16', 'Elena Dos Posiciones', [
    field(SE, { [FE]: [['react', 'React']] }),
  ]),
  row('17', 'Fabio Sin Posición', [field(SE, { [FE]: [['react', 'React']] })]),
];

const LOCATIONS: Record<string, PersonLocationDto[]> = {
  '11': [loc('11', '111', FAB)],
  '12': [loc('12', '112', FAB)],
  '13': [loc('13', '113', B2B)],
  '14': [loc('14', '114', FAB)],
  '15': [loc('15', '115', B2B)],
  '16': [loc('16', '116', FAB), loc('16', '117', B2B)],
  '17': [],
};

/** Docentes sintéticos: programa, escuela y contrato (`core.*`). */
function teacher(
  personId: string,
  program: string | null,
  school: string | null,
): Record<string, string | null> {
  return {
    person_id: personId,
    display_name: `Docente ${personId}`,
    edu_email: `d${personId}@example.test`,
    program_name: program,
    school_name: school,
    work_schedule: 'DOCENTES TIEMPO COMPLETO',
    modality: 'VIRTUAL',
  };
}

const TEACHER_ROWS = [
  teacher('21', 'INGENIERIA DE SISTEMAS', 'INGENIERIA'),
  teacher('22', 'DISEÑO GRAFICO', 'BELLAS ARTES'),
  // Programa que no está en la tabla: el campo sale de su escuela.
  teacher('23', 'ANIMACION DIGITAL', 'BELLAS ARTES'),
  teacher('24', null, null),
  teacher('25', 'CIENCIAS BASICAS', 'TRANSVERSALES'),
];
const SISTEMAS = key(SE, 'DOCENCIA', 'programa-ingenieria-de-sistemas');

describe('CompetencyTreeSearchService', () => {
  let dataSource: {
    query: jest.Mock<Promise<unknown[]>, [string, unknown[]]>;
  };
  let visibility: { getVisibleDescendantIds: jest.Mock };
  let locatePeople: jest.Mock;
  let engine: CompetencyPeopleSearchService;
  let service: CompetencyTreeSearchService;
  let rows: unknown[];
  /** Skills de hoja de vida (`cv_extraction_skill`) sintéticas. */
  let cvRows: Array<{
    person_id: string;
    name: string;
    original_name: string | null;
  }>;
  const isCvQuery = (sql: string) => sql.includes('cv_extraction');
  /** Universo de docentes (`loadAuthorizedTeacherProfiles`). */
  const isTeacherQuery = (sql: string) => sql.includes('core.program');
  let teacherRows: Array<Record<string, string | null>>;
  /** Carga académica (`academic_workload`) sintética: asignaturas por docente. */
  const isSubjectQuery = (sql: string) => sql.includes('academic_workload');
  let subjectRows: Array<{ person_id: string; subject_name: string }>;
  let subjectError: Error | null;
  const queriesOf = (kind: 'profiles' | 'cv') =>
    dataSource.query.mock.calls.filter(
      ([sql]) => isCvQuery(sql) === (kind === 'cv'),
    );

  beforeEach(() => {
    rows = ROWS;
    cvRows = [];
    teacherRows = TEACHER_ROWS;
    subjectRows = [];
    subjectError = null;
    dataSource = {
      query: jest.fn((sql: string, params: unknown[]) => {
        if (isSubjectQuery(sql)) {
          if (subjectError) return Promise.reject(subjectError);
          // Igual que la consulta real: solo los docentes pedidos.
          const [ids] = params as [string[]];
          return Promise.resolve(
            subjectRows.filter((r) => ids.includes(r.person_id)),
          );
        }
        if (isCvQuery(sql)) {
          // Igual que la consulta real: solo las personas pedidas.
          const [ids] = params as [string[]];
          return Promise.resolve(
            cvRows.filter((r) => ids.includes(r.person_id)),
          );
        }
        // Igual que la consulta real: sin acceso global, solo los permitidos.
        const [allowed, global] = params as [string[], boolean, string];
        const source: unknown[] = isTeacherQuery(sql) ? teacherRows : rows;
        return Promise.resolve(
          global
            ? source
            : source.filter((r) =>
                allowed.includes((r as { person_id: string }).person_id),
              ),
        );
      }),
    };
    visibility = {
      getVisibleDescendantIds: jest
        .fn()
        .mockResolvedValue(new Set(['11', '13'])),
    };
    engine = new CompetencyPeopleSearchService(
      dataSource as unknown as DataSource,
      visibility as unknown as OrgChartVisibilityService,
      { buildPhotoUrl: () => null } as unknown as PhotoUrlBuilder,
    );
    locatePeople = jest.fn((ids: Iterable<string>) =>
      Promise.resolve(
        new Map(
          [...ids].map((id) => [
            id,
            { locations: LOCATIONS[id] ?? [], truncated: false },
          ]),
        ),
      ),
    );
    service = new CompetencyTreeSearchService(engine, {
      locatePeople,
    } as unknown as OrgChartPersonLocationService);
  });

  const anyLabel: unknown = expect.any(String);
  const ids = (people: Array<{ personId: string }>) =>
    people.map((p) => p.personId).sort();

  it('1 · busca una skill directamente, sin elegir dominio', async () => {
    const res = await service.search(admin, 'v1', { skills: REACT });
    expect(res.active).toBe(true);
    expect(res.query.domainCode).toBeNull();
    expect(res.selectedCriteria.skills).toEqual([
      {
        key: REACT,
        domain: { code: SE, label: anyLabel },
        specialty: { code: FE, label: anyLabel },
        skill: { code: 'react', label: 'React' },
      },
    ]);
    expect(ids(res.people)).toEqual(['11', '12', '13', '16', '17']);
    expect(res.total).toBe(5);
  });

  it('4 · AND en el mismo contexto = mismo resultado que el explorador', async () => {
    const tree = await service.search(admin, 'v1', { skills: [REACT, TS] });
    const explorer = await engine.search(admin, 'v1', {
      domain: SE,
      specialty: FE,
      skills: 'react,typescript',
    });
    expect(ids(tree.people)).toEqual(['12']);
    expect(ids(tree.people)).toEqual(ids(explorer.people));
  });

  it('21 · para cualquier consulta de un solo contexto coincide con el explorador', async () => {
    const cases: Array<[string, string, string[]]> = [
      [SE, FE, ['react']],
      [SE, FE, ['react', 'typescript']],
      [SE, BE, ['nestjs']],
      [SE, FE, ['documentacion_tecnica_qa']],
      [DA, BI, ['tableros_qa']],
    ];
    for (const [d, s, skills] of cases) {
      const tree = await service.search(admin, 'v1', {
        skills: skills.map((k) => key(d, s, k)),
      });
      const explorer = await engine.search(admin, 'v1', {
        domain: d,
        specialty: s,
        skills: skills.join(','),
      });
      expect(tree.total).toBe(explorer.total);
      expect(ids(tree.people)).toEqual(ids(explorer.people));
    }
  });

  it('5 · skills de distintas especialidades y dominios: AND de cada contexto', async () => {
    const crossSpecialty = await service.search(admin, 'v1', {
      skills: [REACT, NEST],
    });
    expect(ids(crossSpecialty.people)).toEqual(['12']);
    const crossDomain = await service.search(admin, 'v1', {
      skills: [REACT, TABLEROS],
    });
    expect(ids(crossDomain.people)).toEqual(['13']);
  });

  it('mismo nombre en dos especialidades: identidades distintas, sin equivalencias', async () => {
    const fe = await service.search(admin, 'v1', { skills: DOC_FE });
    const pm = await service.search(admin, 'v1', { skills: DOC_PM });
    expect(ids(fe.people)).toEqual(['14']);
    expect(ids(pm.people)).toEqual(['15']);
    const both = await service.search(admin, 'v1', {
      skills: [DOC_FE, DOC_PM],
    });
    expect(both.total).toBe(0);
  });

  it('6 · nombre Y skills (sin tildes ni mayúsculas)', async () => {
    const res = await service.search(admin, 'v1', {
      skills: REACT,
      q: 'angela',
    });
    expect(ids(res.people)).toEqual(['13']);
    expect(res.total).toBe(1);
  });

  it('7 · cero coincidencias válidas', async () => {
    const res = await service.search(admin, 'v1', { skills: [TS, TABLEROS] });
    expect(res.active).toBe(true);
    expect(res.total).toBe(0);
    expect(res.people).toEqual([]);
    expect(res.matches).toEqual([]);
    expect(res.branches).toEqual({});
  });

  it('8 · sin perfil publicado no se evalúa ni se marca como carente', async () => {
    const res = await service.search(admin, 'v1', { skills: REACT });
    expect(res.authorizedUniverseTotal).toBe(ROWS.length);
    // Solo personas con perfil publicado; quien no tiene perfil no aparece
    // en ninguna lista "sin la skill".
    expect(Object.keys(res)).not.toContain('nonMatching');
  });

  it('11 y 12 · varias posiciones: marcas en ambas, una persona por rama y total distinto', async () => {
    const res = await service.search(admin, 'v1', { skills: REACT });
    const elena = res.matches.find((m) => m.personId === '16');
    expect(elena?.nodeKeys).toEqual(['16::116', '16::117']);
    // Raíz: 11, 12, 13, 16 (17 no tiene posición) → 4 distintas.
    expect(res.branches['1']).toBe(4);
    expect(res.branches['3::30']).toBe(3); // 11, 12, 16
    expect(res.branches['4::40']).toBe(2); // 13, 16
    expect(res.total).toBe(5);
    expect(res.locatedTotal).toBe(4);
    expect(res.unlocatedTotal).toBe(1);
    const fab = res.coordinations.find((c) => c.areaName === 'FÁBRICA');
    const b2b = res.coordinations.find((c) => c.areaName === 'B2B');
    expect(fab?.count).toBe(3);
    expect(b2b?.count).toBe(2);
  });

  it('sin posición vigente: en la lista (último grupo), sin marca en el árbol', async () => {
    const res = await service.search(admin, 'v1', { skills: REACT });
    expect(res.matches.map((m) => m.personId)).not.toContain('17');
    const last = res.people[res.people.length - 1];
    expect(last.personId).toBe('17');
    expect(last.group.kind).toBe('unlocated');
    expect(last.locations).toEqual([]);
  });

  it('lista agrupada por coordinación y nombre, con ruta y jefe', async () => {
    const res = await service.search(admin, 'v1', { skills: REACT });
    expect(res.people.map((p) => [p.group.areaName, p.displayName])).toEqual([
      ['B2B', 'Ángela Datos'],
      ['FÁBRICA', 'Ana Frontend'],
      ['FÁBRICA', 'Bruno Full'],
      ['FÁBRICA', 'Elena Dos Posiciones'],
      [null, 'Fabio Sin Posición'],
    ]);
    const ana = res.people[1];
    expect(ana.locations[0].bossName).toBe('FÁBRICA');
    expect(ana.locations[0].path.map((s) => s.personId)).toEqual([
      '1',
      '3',
      '11',
    ]);
    expect(ana.matchedSkills).toEqual([{ key: REACT, label: 'React' }]);
  });

  it('una sola lectura del índice de ubicaciones para todas las coincidencias', async () => {
    await service.search(admin, 'v1', { skills: REACT });
    expect(locatePeople).toHaveBeenCalledTimes(1);
    const [firstCall] = locatePeople.mock.calls as Array<[string[], string]>;
    expect([...firstCall[0]].sort()).toEqual(['11', '12', '13', '16', '17']);
  });

  it('13 · más de 50 coincidencias: lista paginada, conteos y marcas globales', async () => {
    rows = Array.from({ length: 63 }, (_, i) =>
      row(String(1000 + i), `Persona ${String(i).padStart(2, '0')}`, [
        field(SE, { [FE]: [['react', 'React']] }),
      ]),
    );
    for (const r of rows as Array<{ person_id: string }>) {
      LOCATIONS[r.person_id] = [loc(r.person_id, `9${r.person_id}`, FAB)];
    }
    const first = await service.search(admin, 'v1', {
      skills: REACT,
      pageSize: 200,
    });
    expect(first.total).toBe(63);
    expect(first.people).toHaveLength(50);
    expect(first.pagination).toEqual({ page: 1, pageSize: 50, totalPages: 2 });
    expect(first.matches).toHaveLength(63);
    expect(first.branches['1']).toBe(63);
    expect(first.branches['3::30']).toBe(63);
    const second = await service.search(admin, 'v1', {
      skills: REACT,
      page: 2,
    });
    expect(second.people).toHaveLength(13);
    expect(second.total).toBe(63);
    const all = new Set(
      [...first.people, ...second.people].map((p) => p.personId),
    );
    expect(all.size).toBe(63);
  });

  it('19 · permisos: solo el universo de ficha completa, también en conteos y autocompletado', async () => {
    const res = await service.search(leader, 'v1', { skills: REACT });
    // leader (10) ve a 11 y 13; 12, 16 y 17 tienen React pero no son visibles.
    expect(ids(res.people)).toEqual(['11', '13']);
    expect(res.total).toBe(2);
    expect(res.authorizedUniverseTotal).toBe(2);
    expect(res.branches['1']).toBe(2);
    expect(res.matches.map((m) => m.personId).sort()).toEqual(['11', '13']);
    const sql = dataSource.query.mock.calls[0] as [
      string,
      [string[], boolean, string],
    ];
    expect(sql[1][0].sort()).toEqual(['10', '11', '13']);
    expect(sql[1][1]).toBe(false);

    const catalog = await service.skillCatalog(leader, 'v1', { q: 'react' });
    expect(catalog.skills).toEqual([
      expect.objectContaining({ key: REACT, count: 2 }),
    ]);
    // NestJS solo existe fuera de su universo: ni en sugerencias ni válida.
    const nest = await service.skillCatalog(leader, 'v1', { q: 'nest' });
    expect(nest.skills).toEqual([]);
    const invalid = await service.search(leader, 'v1', { skills: NEST });
    expect(invalid.warnings).toEqual([{ code: 'SKILL_INVALID', value: NEST }]);
    expect(invalid.active).toBe(false);
  });

  it('claves malformadas, de catálogo inexistente o en exceso se retiran con aviso', async () => {
    const many = Array.from({ length: 14 }, (_, i) => key(SE, FE, `x${i}`));
    const res = await service.search(admin, 'v1', {
      skills: ['basura', key('NOPE', FE, 'react'), REACT, ...many],
    });
    expect(res.query.skillKeys).toEqual([REACT]);
    const codes = res.warnings.map((w) => w.code);
    expect(codes.filter((c) => c === 'SKILL_KEY_INVALID')).toHaveLength(2);
    expect(codes).toContain('SKILL_INVALID');
    expect(codes).toContain('TOO_MANY_SKILLS');
  });

  it('filtro avanzado de dominio y especialidad sin skills', async () => {
    const domain = await service.search(admin, 'v1', { domain: DA });
    expect(ids(domain.people)).toEqual(['13']);
    const specialty = await service.search(admin, 'v1', {
      domain: SE,
      specialty: BE,
    });
    expect(ids(specialty.people)).toEqual(['12']);
    const mixed = await service.search(admin, 'v1', {
      domain: DA,
      skills: REACT,
    });
    expect(ids(mixed.people)).toEqual(['13']);
  });

  it('16 · sin criterios no lee MC1 ni ubicaciones', async () => {
    const res = await service.search(admin, 'v1', { q: 'ana' });
    expect(res.active).toBe(false);
    expect(res.total).toBe(0);
    expect(dataSource.query).not.toHaveBeenCalled();
    expect(locatePeople).not.toHaveBeenCalled();
  });

  it('la respuesta no trae datos de contacto ni porcentajes', async () => {
    const res = await service.search(admin, 'v1', { skills: REACT });
    const json = JSON.stringify(res);
    for (const field of [
      'edu_email',
      'eduEmail',
      'email',
      'phone',
      'document',
      'confidence',
      'relativeCoverage',
      'photoUrl',
    ]) {
      expect(json).not.toContain(`"${field}"`);
    }
    expect(json).not.toContain('@example.test');
  });

  describe('criterios de contexto y de término', () => {
    it('contexto de especialidad y de dominio: tener ese contexto', async () => {
      const fe = await service.search(admin, 'v1', { contexts: `${SE}|${FE}` });
      expect(ids(fe.people)).toEqual(['11', '12', '13', '14', '16', '17']);
      expect(fe.selectedCriteria.contexts).toEqual([
        {
          key: `${SE}|${FE}`,
          domain: { code: SE, label: anyLabel },
          specialty: { code: FE, label: anyLabel },
        },
      ]);
      expect(fe.query.contexts).toEqual([`${SE}|${FE}`]);
      const ppm = await service.search(admin, 'v1', { contexts: PPM });
      expect(ids(ppm.people)).toEqual(['15']);
      expect(ppm.selectedCriteria.contexts[0].specialty).toBeNull();
    });

    it('término: cualquiera de sus skills (OR), y explica cuáles tiene cada persona', async () => {
      const res = await service.search(admin, 'v1', {
        terms: 'documentación',
      });
      expect(ids(res.people)).toEqual(['14', '15']);
      expect(res.selectedCriteria.terms).toEqual([
        expect.objectContaining({ text: 'documentación', skillCount: 2 }),
      ]);
      const carla = res.people.find((p) => p.personId === '14');
      expect(carla?.matchedTerms).toEqual([
        {
          text: 'documentación',
          skills: [{ key: DOC_FE, label: anyLabel }],
          total: 1,
        },
      ]);
    });

    it('el término usa el mismo buscador: «frontend» por la especialidad', async () => {
      const res = await service.search(admin, 'v1', { terms: 'frontend' });
      expect(ids(res.people)).toEqual(['11', '12', '13', '14', '16', '17']);
      expect(res.selectedCriteria.terms[0].skillCount).toBe(3);
    });

    it('AND entre términos, contextos, skills y nombre', async () => {
      const withContext = await service.search(admin, 'v1', {
        terms: 'documentación',
        contexts: PPM,
      });
      expect(ids(withContext.people)).toEqual(['15']);
      const withSkill = await service.search(admin, 'v1', {
        skills: REACT,
        terms: 'nest',
      });
      expect(ids(withSkill.people)).toEqual(['12']);
      const withName = await service.search(admin, 'v1', {
        terms: 'react',
        q: 'elena',
      });
      expect(ids(withName.people)).toEqual(['16']);
    });

    it('término sin skills: aviso y cero coincidencias (no se ignora)', async () => {
      const res = await service.search(admin, 'v1', {
        skills: REACT,
        terms: 'zzzz',
      });
      expect(res.warnings).toEqual([{ code: 'TERM_EMPTY', value: 'zzzz' }]);
      expect(res.active).toBe(true);
      expect(res.total).toBe(0);
    });

    it('contextos inválidos se retiran con aviso', async () => {
      const res = await service.search(admin, 'v1', {
        contexts: [`${SE}|${BI}`, 'NOPE', `${SE}|${FE}|x`],
      });
      expect(res.warnings.map((w) => w.code)).toEqual([
        'CONTEXT_INVALID',
        'CONTEXT_INVALID',
        'CONTEXT_INVALID',
      ]);
      expect(res.active).toBe(false);
    });

    it('tope común de criterios entre skills, contextos y términos', async () => {
      const domains = [...FIELD_BY_CODE.keys()].slice(0, 13);
      const res = await service.search(admin, 'v1', {
        skills: REACT,
        contexts: domains,
        terms: 'react',
      });
      expect(res.query.skillKeys).toEqual([REACT]);
      expect(res.query.contexts).toHaveLength(11);
      expect(res.query.terms).toEqual([]);
      expect(
        res.warnings.filter((w) => w.code === 'TOO_MANY_CRITERIA'),
      ).toHaveLength(3);
    });

    it('permisos: el término se resuelve solo en el universo autorizado', async () => {
      const nest = await service.search(leader, 'v1', { terms: 'nest' });
      expect(nest.warnings).toEqual([{ code: 'TERM_EMPTY', value: 'nest' }]);
      expect(nest.total).toBe(0);
      const react = await service.search(leader, 'v1', { terms: 'react' });
      expect(ids(react.people)).toEqual(['11', '13']);
      const frontend = await service.search(leader, 'v1', {
        terms: 'frontend',
      });
      const keys = frontend.selectedCriteria.terms[0].skills.map((s) => s.key);
      expect(keys).toEqual([REACT]);
    });

    it('autocompletado: sugiere especialidades, dominios y el término completo', async () => {
      const frontend = await service.skillCatalog(admin, 'v1', {
        q: 'frontend',
      });
      expect(frontend.contexts[0]).toEqual(
        expect.objectContaining({
          key: `${SE}|${FE}`,
          kind: 'specialty',
          count: 6,
        }),
      );
      expect(frontend.term).toEqual({
        text: 'frontend',
        skillCount: 3,
        peopleCount: 6,
      });
      const software = await service.skillCatalog(admin, 'v1', {
        q: 'software',
      });
      expect(software.contexts).toEqual([
        expect.objectContaining({ key: SE, kind: 'domain', count: 6 }),
      ]);
      // Una sola skill: elegirla es lo mismo; no se ofrece el término.
      const react = await service.skillCatalog(admin, 'v1', { q: 'react' });
      expect(react.term).toBeNull();
      const none = await service.skillCatalog(admin, 'v1', {});
      expect(none.contexts).toEqual([]);
      expect(none.term).toBeNull();
    });
  });

  describe('2 · autocompletado', () => {
    it('sugiere skills de todas las especialidades sin exigir dominio', async () => {
      const res = await service.skillCatalog(admin, 'v1', {});
      const keys = res.skills.map((s) => s.key);
      expect(keys).toEqual(
        expect.arrayContaining([REACT, NEST, TABLEROS, DOC_FE, DOC_PM]),
      );
      expect(res.skills[0]).toEqual(
        expect.objectContaining({ key: REACT, count: 5 }),
      );
    });

    it('ignora tildes y mayúsculas; primero lo que empieza por el texto', async () => {
      const res = await service.skillCatalog(admin, 'v1', {
        q: 'DOCUMENTACION',
      });
      expect(res.skills.map((s) => s.key).sort()).toEqual(
        [DOC_FE, DOC_PM].sort(),
      );
      const typed = await service.skillCatalog(admin, 'v1', { q: 'script' });
      expect(typed.skills.map((s) => s.key)).toEqual([TS]);
    });

    it('dice por qué coincide cada opción y cómo interpretó la consulta', async () => {
      const res = await service.skillCatalog(admin, 'v1', { q: 'frontend' });
      expect(res.query.terms).toEqual([
        expect.objectContaining({ text: 'frontend' }),
      ]);
      expect(res.query.lexiconVersion).toEqual(expect.any(String));
      const react = res.skills.find((s) => s.key === REACT);
      expect(react?.match).toEqual([
        { term: 'frontend', field: 'specialty', via: null },
      ]);
      expect(res.skills.map((s) => s.key)).not.toContain(NEST);
      const all = await service.skillCatalog(admin, 'v1', {});
      expect(all.skills.every((s) => s.match.length === 0)).toBe(true);
    });

    it('marca los nombres repetidos en otra especialidad con su contexto', async () => {
      const res = await service.skillCatalog(admin, 'v1', {
        q: 'documentación',
      });
      expect(res.skills.every((s) => s.ambiguousLabel)).toBe(true);
      expect(res.skills.map((s) => s.specialty.code).sort()).toEqual(
        [FE, PM].sort(),
      );
      const react = await service.skillCatalog(admin, 'v1', { q: 'react' });
      expect(react.skills[0].ambiguousLabel).toBe(false);
    });

    it('filtros avanzados y facetas de dominio/especialidad', async () => {
      const res = await service.skillCatalog(admin, 'v1', { domain: PPM });
      expect(res.skills.map((s) => s.key)).toEqual([DOC_PM]);
      expect(res.domains.find((d) => d.code === SE)?.count).toBe(6);
      expect(res.specialties.every((s) => s.domainCode === PPM)).toBe(true);
      const limited = await service.skillCatalog(admin, 'v1', { limit: 2 });
      expect(limited.skills).toHaveLength(2);
      expect(limited.totalSkills).toBe(6);
    });
  });

  it('caché corta por viewer y plan: no mezcla universos', async () => {
    await service.skillCatalog(admin, 'v1', { q: 're' });
    await service.skillCatalog(admin, 'v1', { q: 'rea' });
    await service.search(admin, 'v1', { skills: REACT });
    await service.search(admin, 'v1', { terms: 'react' });
    // Perfiles y hojas de vida: una lectura de cada una por universo.
    expect(queriesOf('profiles')).toHaveLength(1);
    expect(queriesOf('cv')).toHaveLength(1);
    await service.search(leader, 'v1', { skills: REACT });
    expect(queriesOf('profiles')).toHaveLength(2);
    // Sin términos no se lee la hoja de vida.
    expect(queriesOf('cv')).toHaveLength(1);
    service.clearCache();
    await service.search(admin, 'v1', { skills: REACT });
    expect(queriesOf('profiles')).toHaveLength(3);
  });

  it('un fallo de lectura no queda en caché', async () => {
    dataSource.query.mockImplementationOnce(() =>
      Promise.reject(new Error('sin conexión')),
    );
    await expect(
      service.search(admin, 'v1', { skills: REACT }),
    ).rejects.toThrow('sin conexión');
    const res = await service.search(admin, 'v1', { skills: REACT });
    expect(res.total).toBe(5);
  });

  describe('menciones del perfil: herramientas y hoja de vida (10-dic-2026)', () => {
    /** Un campo con herramientas del perfil MC1. */
    const withTools = (f: Field, tools: string[]): Field => ({ ...f, tools });

    beforeEach(() => {
      rows = [
        ...ROWS.filter((r) => !['11', '12', '14'].includes(r.person_id)),
        row('11', 'Ana Frontend', [
          withTools(field(SE, { [FE]: [['react', 'React']] }), ['Moodle']),
        ]),
        row('12', 'Bruno Full', [
          withTools(
            field(SE, {
              [FE]: [
                ['react', 'React'],
                ['typescript', 'TypeScript'],
              ],
              [BE]: [['nestjs', 'NestJS']],
            }),
            ['ChatGPT', 'Excel'],
          ),
        ]),
        row('14', 'Carla Docs', [
          withTools(
            field(SE, {
              [FE]: [['documentacion_tecnica_qa', 'Documentación técnica QA']],
            }),
            ['React', 'World Office'],
          ),
        ]),
      ];
      cvRows = [
        {
          person_id: '11',
          name: 'Prompting',
          original_name: 'prompting avanzado',
        },
        { person_id: '13', name: 'Excelente servicio', original_name: null },
        { person_id: '12', name: 'Moodle', original_name: 'moodle' },
        // Fuera del universo: aunque la base la devolviera, no cuenta.
        {
          person_id: '99',
          name: 'Inteligencia Artificial',
          original_name: null,
        },
      ];
    });

    it('«IA» encuentra herramientas y skills de la hoja de vida sin skill IA en el catálogo', async () => {
      const res = await service.search(admin, 'v1', { terms: 'IA' });
      expect(res.warnings).toEqual([]);
      expect(ids(res.people)).toEqual(['11', '12']);
      const [term] = res.selectedCriteria.terms;
      expect(term.skillCount).toBe(2);
      expect(term.skills.map((s) => s.skill.label).sort()).toEqual([
        'ChatGPT',
        'Prompting',
      ]);
      // Cada mención con el área de su campo (aquí, software).
      expect(
        term.skills.map((s) => [s.key, s.domain.code, s.specialty.code]),
      ).toEqual(
        expect.arrayContaining([
          [`${SE}|MENCION|chatgpt`, SE, 'MENCION'],
          [`${SE}|MENCION|prompting`, SE, 'MENCION'],
        ]),
      );
      const bruno = res.people.find((p) => p.personId === '12');
      expect(bruno?.matchedTerms).toEqual([
        {
          text: 'IA',
          skills: [
            { key: `${SE}|MENCION|chatgpt`, label: 'ChatGPT (herramienta)' },
          ],
          total: 1,
        },
      ]);
      const ana = res.people.find((p) => p.personId === '11');
      expect(ana?.matchedTerms?.[0].skills[0].label).toBe(
        'Prompting (hoja de vida)',
      );
    });

    it('suma las menciones a las skills del catálogo, y el catálogo va primero', async () => {
      const res = await service.search(admin, 'v1', { terms: 'react' });
      // Catálogo: 11, 12, 13, 16, 17; herramienta del perfil: 14.
      expect(ids(res.people)).toEqual(['11', '12', '13', '14', '16', '17']);
      const [term] = res.selectedCriteria.terms;
      expect(term.skillCount).toBe(2);
      expect(term.skills.map((s) => s.key)).toEqual([
        REACT,
        `${SE}|MENCION|react`,
      ]);
      const carla = res.people.find((p) => p.personId === '14');
      expect(carla?.matchedTerms?.[0]).toEqual({
        text: 'react',
        skills: [{ key: `${SE}|MENCION|react`, label: 'React (herramienta)' }],
        total: 1,
      });
    });

    it('solo palabras completas: «excel» no es «excelente», ni «office» de «World Office» es ofimática', async () => {
      const excel = await service.search(admin, 'v1', { terms: 'excel' });
      expect(ids(excel.people)).toEqual(['12']);
      const partial = await service.search(admin, 'v1', { terms: 'exce' });
      expect(partial.people).toEqual([]);
      expect(partial.warnings).toEqual([{ code: 'TERM_EMPTY', value: 'exce' }]);
      const office = await service.search(admin, 'v1', {
        terms: 'ofimática',
      });
      expect(ids(office.people)).toEqual(['12']);
    });

    it('unifica la misma mención de herramienta y de hoja de vida', async () => {
      const res = await service.search(admin, 'v1', { terms: 'moodle' });
      expect(ids(res.people)).toEqual(['11', '12']);
      const [term] = res.selectedCriteria.terms;
      expect(term.skillCount).toBe(1);
      expect(term.skills[0].specialty.label).toBe(
        'Herramienta del perfil y Hoja de vida',
      );
    });

    it('respeta el universo autorizado: ni la consulta ni el resultado salen de U0', async () => {
      const res = await service.search(leader, 'v1', { terms: 'IA' });
      expect(ids(res.people)).toEqual(['11']);
      const [, params] = queriesOf('cv')[0] as [string, [string[]]];
      expect([...params[0]].sort()).toEqual(['11', '13']);
    });

    it('autocompletado: una opción por área con las personas que lo mencionan, después de las skills', async () => {
      const catalog = await service.skillCatalog(admin, 'v1', { q: 'IA' });
      // Ana (11) y Bruno (12): campo principal software.
      expect(catalog.skills).toEqual([
        {
          key: `${SE}|MENCION|IA`,
          domain: { code: SE, label: anyLabel },
          specialty: { code: 'MENCION', label: 'Menciones' },
          skill: { code: 'IA', label: '«IA» en herramientas y hoja de vida' },
          count: 2,
          ambiguousLabel: false,
          match: [
            { term: 'IA', field: 'skill', via: 'ChatGPT' },
            { term: 'IA', field: 'skill', via: 'Prompting' },
          ],
        },
      ]);
      expect(catalog.totalSkills).toBe(1);
      const react = await service.skillCatalog(admin, 'v1', { q: 'React' });
      expect(react.skills.map((s) => s.key)).toEqual([
        REACT,
        `${SE}|MENCION|React`,
      ]);
      expect(react.term).toEqual({
        text: 'React',
        skillCount: 2,
        peopleCount: 6,
      });
      // Con el filtro avanzado de otra área, no hay opciones de menciones.
      const other = await service.skillCatalog(admin, 'v1', {
        q: 'IA',
        domain: DA,
      });
      expect(other.skills).toEqual([]);
    });

    it('elegir la opción de menciones filtra por esas personas y dice qué menciona cada una', async () => {
      const res = await service.search(admin, 'v1', {
        skills: `${SE}|MENCION|IA`,
      });
      expect(res.warnings).toEqual([]);
      expect(ids(res.people)).toEqual(['11', '12']);
      expect(res.selectedCriteria.skills).toEqual([
        {
          key: `${SE}|MENCION|IA`,
          domain: { code: SE, label: anyLabel },
          specialty: { code: 'MENCION', label: 'Menciones' },
          skill: { code: 'IA', label: '«IA» en herramientas y hoja de vida' },
        },
      ]);
      const bruno = res.people.find((p) => p.personId === '12');
      expect(bruno?.matchedTerms).toEqual([
        {
          text: 'IA',
          skills: [
            { key: `${SE}|MENCION|chatgpt`, label: 'ChatGPT (herramienta)' },
          ],
          total: 1,
        },
      ]);
      // AND con una skill del catálogo.
      const both = await service.search(admin, 'v1', {
        skills: [`${SE}|MENCION|IA`, TS],
      });
      expect(ids(both.people)).toEqual(['12']);
    });

    it('criterios de menciones inválidos o fuera del alcance', async () => {
      const outside = await service.search(leader, 'v1', {
        skills: `${SE}|MENCION|chatgpt`,
      });
      // ChatGPT es de Bruno (12), fuera del alcance del líder.
      expect(outside.warnings).toEqual([
        { code: 'SKILL_INVALID', value: `${SE}|MENCION|chatgpt` },
      ]);
      expect(outside.people).toEqual([]);
      const old = await service.search(admin, 'v1', {
        skills: 'mencion|chatgpt',
      });
      expect(old.warnings).toEqual([
        { code: 'SKILL_KEY_INVALID', value: 'mencion|chatgpt' },
      ]);
    });

    it('si la hoja de vida no se puede leer, sigue con las herramientas', async () => {
      const base = dataSource.query.getMockImplementation()!;
      dataSource.query.mockImplementation((sql: string, params: unknown[]) =>
        isCvQuery(sql)
          ? Promise.reject(new Error('permiso denegado'))
          : base(sql, params),
      );
      const res = await service.search(admin, 'v1', { terms: 'IA' });
      expect(ids(res.people)).toEqual(['12']);
    });
  });

  describe('docentes: una skill primaria por programa', () => {
    const docentes = { population: 'docentes' };

    it('el autocompletado de docentes usa su universo y su skill primaria', async () => {
      const res = await service.skillCatalog(admin, 'v1', {
        q: 'sistemas',
        ...docentes,
      });
      expect(res.query.population).toBe('docentes');
      expect(res.authorizedUniverseTotal).toBe(5);
      expect(res.skills[0]).toMatchObject({
        key: SISTEMAS,
        domain: { code: SE, label: 'Ingeniería de software' },
        specialty: { code: 'DOCENCIA', label: 'Docencia' },
        skill: { label: 'Ingeniería de Sistemas' },
        count: 1,
      });
      // Programa fuera de la tabla: campo de su escuela, nombre del programa.
      const all = await service.skillCatalog(admin, 'v1', {
        limit: 50,
        ...docentes,
      });
      const byLabel = new Map(all.skills.map((s) => [s.skill.label, s]));
      expect(byLabel.get('Animacion digital')?.domain.code).toBe(
        'VISUAL_DESIGN',
      );
      expect(byLabel.get('Programa sin registrar')?.domain.code).toBe(
        'EDUCATION',
      );
      expect(
        byLabel.get('Ciencias Básicas (Matemáticas, Física y Estadística)')
          ?.domain.code,
      ).toBe('EDUCATION');
    });

    it('el personal administrativo no cambia y no ve skills de docentes', async () => {
      const res = await service.skillCatalog(admin, 'v1', { q: 'sistemas' });
      expect(res.query.population).toBe('administrativos');
      expect(res.authorizedUniverseTotal).toBe(ROWS.length);
      expect(res.skills.some((s) => s.specialty.code === 'DOCENCIA')).toBe(
        false,
      );
      const crossed = await service.search(admin, 'v1', { skills: SISTEMAS });
      expect(crossed.warnings).toEqual([
        { code: 'SKILL_INVALID', value: SISTEMAS },
      ]);
    });

    it('busca docentes por skill, término y contexto «Docencia · área»', async () => {
      const bySkill = await service.search(admin, 'v1', {
        skills: SISTEMAS,
        ...docentes,
      });
      expect(bySkill.query.population).toBe('docentes');
      expect(ids(bySkill.people)).toEqual(['21']);
      expect(bySkill.people[0].jobTitle).toBe(
        'DOCENTE · TIEMPO COMPLETO · VIRTUAL',
      );
      const byTerm = await service.search(admin, 'v1', {
        terms: 'matemáticas',
        ...docentes,
      });
      expect(ids(byTerm.people)).toEqual(['25']);
      const byContext = await service.search(admin, 'v1', {
        contexts: 'VISUAL_DESIGN|DOCENCIA',
        ...docentes,
      });
      expect(byContext.warnings).toEqual([]);
      expect(ids(byContext.people)).toEqual(['22', '23']);
      const everyone = await service.search(admin, 'v1', {
        terms: 'docencia',
        ...docentes,
      });
      expect(everyone.total).toBe(5);
    });

    it('respeta el alcance del viewer', async () => {
      visibility.getVisibleDescendantIds.mockResolvedValue(new Set(['21']));
      const res = await service.skillCatalog(leader, 'v1', {
        limit: 50,
        ...docentes,
      });
      expect(res.authorizedUniverseTotal).toBe(1);
      expect(res.skills.map((s) => s.key)).toEqual([SISTEMAS]);
      const outside = await service.search(leader, 'v1', {
        contexts: 'VISUAL_DESIGN|DOCENCIA',
        ...docentes,
      });
      expect(outside.people).toEqual([]);
    });

    it('no lee hojas de vida y no comparte caché con administrativos', async () => {
      await service.search(admin, 'v1', { terms: 'docencia', ...docentes });
      await service.skillCatalog(admin, 'v1', { q: 'docencia', ...docentes });
      expect(queriesOf('cv')).toHaveLength(0);
      await service.skillCatalog(admin, 'v1', { q: 'react' });
      const universes = dataSource.query.mock.calls.filter(
        ([sql]) => !isCvQuery(sql) && !isSubjectQuery(sql),
      );
      expect(universes.map(([sql]) => isTeacherQuery(sql))).toEqual([
        true,
        false,
      ]);
    });
  });

  describe('docentes: asignaturas de la carga académica (capa 2)', () => {
    const docentes = { population: 'docentes' };
    const POO = key(
      SE,
      'ASIGNATURAS',
      'asignatura-programacion-orientada-a-objetos',
    );
    const ILUSTRACION = key(
      'VISUAL_DESIGN',
      'ASIGNATURAS',
      'asignatura-ilustracion-digital',
    );

    beforeEach(() => {
      subjectRows = [
        // Sistemas (21) también dicta ilustración: transversal.
        { person_id: '21', subject_name: 'PROGRAMACIÓN ORIENTADA A OBJETOS 1' },
        { person_id: '21', subject_name: 'PROGRAMACION ORIENTADA A OBJETOS 2' },
        { person_id: '21', subject_name: 'ILUSTRACION DIGITAL' },
        { person_id: '22', subject_name: 'ILUSTRACIÓN DIGITAL' },
        { person_id: '22', subject_name: 'INTERFASES Y DISEÑO WEB' },
        // Sin palabra clave: va al área primaria de quien la dicta.
        { person_id: '25', subject_name: 'HUMANIZACION DE SERVICIOS' },
        // Electiva sin tema: se descarta.
        { person_id: '23', subject_name: 'ELECTIVA PROFUNDIZACION 1' },
        // Persona fuera del universo de docentes: se ignora.
        { person_id: '11', subject_name: 'CALCULO I' },
      ];
    });

    it('las asignaturas son skills «Asignaturas» de un área, unificadas por nombre', async () => {
      const res = await service.skillCatalog(admin, 'v1', {
        q: 'programacion',
        ...docentes,
      });
      // Primero la asignatura que coincide por nombre (las dos versiones
      // «1» y «2» son una sola skill); luego el área por sinónimo.
      expect(res.skills[0]).toMatchObject({
        key: POO,
        domain: { code: SE },
        specialty: { code: 'ASIGNATURAS', label: 'Asignaturas' },
        skill: { label: 'Programación orientada a objetos' },
        count: 1,
        match: [{ field: 'skill' }],
      });
      expect(
        res.skills.filter((s) => s.match[0].field === 'skill'),
      ).toHaveLength(1);
      const all = await service.skillCatalog(admin, 'v1', {
        limit: 50,
        ...docentes,
      });
      const byLabel = new Map(all.skills.map((s) => [s.skill.label, s]));
      expect(byLabel.get('Ilustración digital')).toMatchObject({
        key: ILUSTRACION,
        count: 2,
      });
      expect(byLabel.get('Humanización de servicios')?.domain.code).toBe(
        'EDUCATION',
      );
      expect(byLabel.get('Interfases y diseño web')?.domain.code).toBe(SE);
      expect([...byLabel.keys()].some((l) => /electiva/i.test(l))).toBe(false);
      expect([...byLabel.keys()].some((l) => /c[aá]lculo/i.test(l))).toBe(
        false,
      );
    });

    it('combina programa y asignatura de otra área (AND): docentes transversales', async () => {
      const both = await service.search(admin, 'v1', {
        skills: [SISTEMAS, ILUSTRACION],
        ...docentes,
      });
      expect(both.warnings).toEqual([]);
      expect(ids(both.people)).toEqual(['21']);
      const byTerm = await service.search(admin, 'v1', {
        terms: 'ilustración',
        ...docentes,
      });
      expect(ids(byTerm.people)).toEqual(['21', '22']);
      const byContext = await service.search(admin, 'v1', {
        contexts: 'VISUAL_DESIGN|ASIGNATURAS',
        ...docentes,
      });
      expect(byContext.warnings).toEqual([]);
      expect(ids(byContext.people)).toEqual(['21', '22']);
    });

    it('solo lee la carga de los docentes autorizados', async () => {
      visibility.getVisibleDescendantIds.mockResolvedValue(new Set(['21']));
      const res = await service.skillCatalog(leader, 'v1', {
        limit: 50,
        ...docentes,
      });
      const loads = dataSource.query.mock.calls.filter(([sql]) =>
        isSubjectQuery(sql),
      );
      expect(loads).toHaveLength(1);
      expect(loads[0][1]).toEqual([['21']]);
      expect(res.skills.map((s) => s.key).sort()).toEqual(
        [ILUSTRACION, POO, SISTEMAS].sort(),
      );
    });

    it('sin carga académica legible, los docentes conservan su skill primaria', async () => {
      subjectError = new Error(
        'relation "academic_workload.academic_load" does not exist',
      );
      const res = await service.skillCatalog(admin, 'v1', {
        limit: 50,
        ...docentes,
      });
      expect(res.authorizedUniverseTotal).toBe(5);
      expect(res.skills.some((s) => s.specialty.code === 'ASIGNATURAS')).toBe(
        false,
      );
      expect(res.skills.map((s) => s.key)).toContain(SISTEMAS);
    });

    it('el personal administrativo no lee la carga académica', async () => {
      await service.skillCatalog(admin, 'v1', { q: 'react' });
      expect(
        dataSource.query.mock.calls.some(([sql]) => isSubjectQuery(sql)),
      ).toBe(false);
    });
  });
});
