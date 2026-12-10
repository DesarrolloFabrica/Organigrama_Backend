import { PROFESSIONAL_FIELDS } from '../../mc-pipeline/catalog/professional-fields';
import {
  catalogAcceptsContext,
  parseContextKey,
} from './competency-tree-search.rules';
import {
  FALLBACK_TEACHER_DOMAIN,
  TEACHER_PROGRAM_AREAS,
  TEACHER_SCHOOL_AREAS,
  UNKNOWN_PROGRAM_LABEL,
  buildTeacherProfile,
  normalizeProgramName,
  parseSkillSearchPopulation,
  resolveTeacherPrimarySkill,
  teacherJobTitle,
  type TeacherRow,
} from './competency-tree-teachers';

const FIELDS = new Set(PROFESSIONAL_FIELDS.map((field) => field.code));

function row(overrides: Partial<TeacherRow> = {}): TeacherRow {
  return {
    person_id: '501',
    display_name: 'Docente Sintético',
    edu_email: 'docente@example.test',
    program_name: 'INGENIERIA DE SISTEMAS',
    school_name: 'INGENIERIA',
    work_schedule: 'DOCENTES MEDIO TIEMPO',
    modality: 'PRESENCIAL',
    ...overrides,
  };
}

describe('competency-tree-teachers', () => {
  it('toda área de la tabla y de las escuelas es un campo del catálogo MC1', () => {
    const domains = [
      ...Object.values(TEACHER_PROGRAM_AREAS).map((area) => area.domainCode),
      ...Object.values(TEACHER_SCHOOL_AREAS),
      FALLBACK_TEACHER_DOMAIN,
    ];
    expect(domains.filter((code) => !FIELDS.has(code))).toEqual([]);
    // Las claves de la tabla ya están normalizadas.
    for (const name of Object.keys(TEACHER_PROGRAM_AREAS)) {
      expect(normalizeProgramName(name)).toBe(name);
    }
  });

  it('normaliza tildes, mayúsculas y saltos de línea del nombre del programa', () => {
    expect(
      normalizeProgramName(
        'Especialización en Diseño y Desarrollo de Videojuegos\n',
      ),
    ).toBe('ESPECIALIZACION EN DISENO Y DESARROLLO DE VIDEOJUEGOS');
    expect(
      resolveTeacherPrimarySkill(
        'ESPECIALIZACION EN DISEÑO Y DESARROLLO DE VIDEOJUEGOS\n',
        'ESPECIALIZACIONES',
      ),
    ).toMatchObject({
      domainCode: 'SOFTWARE_ENGINEERING',
      source: 'table',
      skillCode:
        'programa-especializacion-en-diseno-y-desarrollo-de-videojuegos',
    });
  });

  it('programa de la tabla, de su escuela o sin registrar', () => {
    expect(
      resolveTeacherPrimarySkill('INGENIERIA DE SISTEMAS', 'INGENIERIA'),
    ).toEqual({
      domainCode: 'SOFTWARE_ENGINEERING',
      skillCode: 'programa-ingenieria-de-sistemas',
      skillName: 'Ingeniería de Sistemas',
      source: 'table',
    });
    expect(resolveTeacherPrimarySkill('ANIMACION 3D', 'BELLAS ARTES')).toEqual({
      domainCode: 'VISUAL_DESIGN',
      skillCode: 'programa-animacion-3d',
      skillName: 'Animacion 3d',
      source: 'school',
    });
    expect(resolveTeacherPrimarySkill('NUEVO', 'OTRA ESCUELA')).toMatchObject({
      domainCode: FALLBACK_TEACHER_DOMAIN,
      source: 'fallback',
    });
    expect(resolveTeacherPrimarySkill(null, null)).toEqual({
      domainCode: FALLBACK_TEACHER_DOMAIN,
      skillCode: 'programa-sin-registrar',
      skillName: UNKNOWN_PROGRAM_LABEL,
      source: 'fallback',
    });
  });

  it('el cargo visible diferencia dedicación y modalidad', () => {
    expect(teacherJobTitle(row())).toBe('DOCENTE · MEDIO TIEMPO · PRESENCIAL');
    expect(teacherJobTitle(row({ work_schedule: null, modality: null }))).toBe(
      'DOCENTE',
    );
  });

  it('perfil con un solo campo, la especialidad Docencia y una skill', () => {
    const profile = buildTeacherProfile(row());
    expect(profile?.personId).toBe('501');
    expect(profile?.presentation.fields).toHaveLength(1);
    expect(profile?.presentation.fields[0]).toMatchObject({
      code: 'SOFTWARE_ENGINEERING',
      role: 'PRIMARY',
      tools: [],
      specialties: [
        {
          code: 'DOCENCIA',
          label: 'Docencia',
          skills: [
            {
              code: 'programa-ingenieria-de-sistemas',
              name: 'Ingeniería de Sistemas',
            },
          ],
        },
      ],
    });
    expect(buildTeacherProfile(row({ person_id: 'x1' }))).toBeNull();
    expect(buildTeacherProfile(row({ person_id: null }))).toBeNull();
  });

  it('población: docentes o, por defecto, administrativos', () => {
    expect(parseSkillSearchPopulation('docentes')).toBe('docentes');
    expect(parseSkillSearchPopulation(' Docentes ')).toBe('docentes');
    expect(parseSkillSearchPopulation(undefined)).toBe('administrativos');
    expect(parseSkillSearchPopulation('todos')).toBe('administrativos');
  });

  it('«Docencia» es una especialidad válida en cualquier campo, y solo en campos', () => {
    expect(parseContextKey('LEGAL|DOCENCIA')).toEqual({
      key: 'LEGAL|DOCENCIA',
      domainCode: 'LEGAL',
      specialtyCode: 'DOCENCIA',
    });
    expect(parseContextKey('NO_EXISTE|DOCENCIA')).toBeNull();
    expect(
      catalogAcceptsContext({
        domainCode: 'EDUCATION',
        specialtyCode: 'DOCENCIA',
        skillCode: 'programa-x',
      }),
    ).toBe(true);
    expect(
      catalogAcceptsContext({
        domainCode: 'NO_EXISTE',
        specialtyCode: 'DOCENCIA',
        skillCode: 'programa-x',
      }),
    ).toBe(false);
  });
});
