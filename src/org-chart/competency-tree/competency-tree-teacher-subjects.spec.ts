import { PROFESSIONAL_FIELDS } from '../../mc-pipeline/catalog/professional-fields';
import {
  SUBJECT_AREA_OVERRIDES,
  SUBJECT_AREA_RULES,
  buildAccentLexicon,
  canonicalSubjectName,
  classifySubject,
  prettySubjectName,
  resolveTeacherSubjects,
  subjectSkillCode,
} from './competency-tree-teacher-subjects';
import {
  buildTeacherProfile,
  isTeacherSpecialtyCode,
  type TeacherRow,
} from './competency-tree-teachers';
import {
  catalogAcceptsContext,
  parseContextKey,
} from './competency-tree-search.rules';

const FIELDS = new Set(PROFESSIONAL_FIELDS.map((field) => field.code));

function teacher(programName: string | null): TeacherRow {
  return {
    person_id: '7',
    display_name: 'Docente de prueba',
    edu_email: null,
    program_name: programName,
    school_name: null,
    work_schedule: null,
    modality: null,
  };
}

describe('asignaturas de docentes (capa 2)', () => {
  it('las reglas y las excepciones apuntan a campos del catálogo', () => {
    for (const [domainCode] of SUBJECT_AREA_RULES) {
      expect(FIELDS.has(domainCode)).toBe(true);
    }
    for (const domainCode of Object.values(SUBJECT_AREA_OVERRIDES)) {
      expect(FIELDS.has(domainCode)).toBe(true);
    }
  });

  it('unifica niveles, tildes, sufijos de escuela y familias', () => {
    expect(canonicalSubjectName('PROGRAMACIÓN ORIENTADA A OBJETOS 1')).toBe(
      'PROGRAMACION ORIENTADA A OBJETOS',
    );
    expect(canonicalSubjectName('Redes II')).toBe('REDES');
    expect(canonicalSubjectName('CATEDRA DE PENSAMIENTO CUNISTA III')).toBe(
      'CATEDRA DE PENSAMIENTO CUNISTA',
    );
    expect(
      canonicalSubjectName(
        'CREATIVIDAD Y PENSAMIENTO INNOVADOR PARA CIENCIAS ADMINISTRATIVAS',
      ),
    ).toBe('CREATIVIDAD Y PENSAMIENTO INNOVADOR');
    expect(canonicalSubjectName('FUNDAMENTO DE MERCADEO')).toBe(
      'FUNDAMENTOS DE MERCADEO',
    );
    expect(canonicalSubjectName('VIRTUAL ENGLISH- BEGINNER 2')).toBe('INGLES');
    expect(
      canonicalSubjectName('INGLES IV (BASICO -PRE-INTERMEDIATE A.2.2)'),
    ).toBe('INGLES');
    expect(
      canonicalSubjectName(
        'TRABAJO DE GRADO 3 - MODELOS DE INNOVACION INGENIERIA DE SISTEMAS',
      ),
    ).toBe('TRABAJO DE GRADO');
    // Origen dañado: la Ó llegó como «¿»; comillas sobrantes.
    expect(canonicalSubjectName('EVALUACI¿N Y DESARROLLO DE PERSONAl')).toBe(
      'EVALUACION Y DESARROLLO DE PERSONAL',
    );
    expect(canonicalSubjectName('"GESTION DEL RIESGO"')).toBe(
      'GESTION DEL RIESGO',
    );
  });

  it('descarta las electivas sin tema y los nombres vacíos', () => {
    expect(canonicalSubjectName('ELECTIVA PROFUNDIZACIÓN 2')).toBeNull();
    expect(canonicalSubjectName('ELECTIVA COMPLEMENTARIA 1')).toBeNull();
    expect(canonicalSubjectName('  ')).toBeNull();
    expect(canonicalSubjectName(null)).toBeNull();
  });

  it('clasifica por palabras clave, con excepciones para las que engañan', () => {
    expect(classifySubject('PROGRAMACION ORIENTADA A OBJETOS')).toBe(
      'SOFTWARE_ENGINEERING',
    );
    expect(classifySubject('BASES DE DATOS')).toBe('SOFTWARE_ENGINEERING');
    expect(classifySubject('REDES')).toBe('IT_SYSTEMS');
    expect(classifySubject('MARKETING EN REDES SOCIALES')).toBe(
      'DIGITAL_MARKETING',
    );
    expect(classifySubject('ILUSTRACION DIGITAL')).toBe('VISUAL_DESIGN');
    expect(classifySubject('CALCULO')).toBe('EDUCATION');
    expect(classifySubject('PROYECTO')).toBe('ACADEMIC_RESEARCH');
    expect(classifySubject('SOFTWARE EN LA INDUSTRIA DE LA MODA')).toBe(
      'VISUAL_DESIGN',
    );
    expect(classifySubject('PROGRAMACION DE INSUMOS Y BASES TEXTILES')).toBe(
      'VISUAL_DESIGN',
    );
    // «Redes» comerciales o empresariales no son redes de datos.
    expect(classifySubject('CONTACTOS Y REDES COMERCIALES')).toBe(
      'DIGITAL_MARKETING',
    );
    expect(classifySubject('REDES EMPRESARIALES Y ASOCIACIONES')).toBe(
      'FINANCE_ADMIN',
    );
    expect(classifySubject('REDES INALAMBRICAS')).toBe('IT_SYSTEMS');
    expect(classifySubject('HUMANIZACION DE SERVICIOS')).toBeNull();
  });

  it('el nombre visible recupera tildes y conserva siglas', () => {
    const lexicon = buildAccentLexicon([
      'INTRODUCCIÓN AL 3D',
      'PROGRAMACIÒN LINEAL',
    ]);
    expect(lexicon.get('INTRODUCCION')).toBe('introducción');
    // Acento grave: no enseña.
    expect(lexicon.has('PROGRAMACION')).toBe(false);
    expect(prettySubjectName('INTRODUCCION AL 3D', lexicon)).toBe(
      'Introducción al 3D',
    );
    expect(prettySubjectName('PROGRAMACION ORIENTADA A OBJETOS')).toBe(
      'Programación orientada a objetos',
    );
    expect(prettySubjectName('GRAMATICA Y DOCUMENTAL PERIODISTICO')).toBe(
      'Gramática y documental periodístico',
    );
    expect(prettySubjectName('DISENO Y METODOLOGIA DE LA INVESTIGACION')).toBe(
      'Diseño y metodología de la investigación',
    );
    expect(prettySubjectName('GESTION DE LA SST')).toBe('Gestión de la SST');
    expect(prettySubjectName('DISENO TIPOGRAFICO Y TECNICAS ANALOGAS')).toBe(
      'Diseño tipográfico y técnicas análogas',
    );
    expect(prettySubjectName('APLICACIONES MOVILES')).toBe(
      'Aplicaciones móviles',
    );
    expect(
      prettySubjectName('ILUSTRACION II, ILUSTRACION PARA PROYECTOS'),
    ).toBe('Ilustración II, ilustración para proyectos');
    expect(canonicalSubjectName('GESTION DE BASE DE DATOS')).toBe(
      'GESTION DE BASES DE DATOS',
    );
  });

  it('una asignatura sin regla va al área primaria más frecuente de quienes la dictan', () => {
    const primary = new Map([
      ['1', 'EDUCATION'],
      ['2', 'FINANCE_ADMIN'],
      ['3', 'FINANCE_ADMIN'],
    ]);
    const result = resolveTeacherSubjects(
      [
        { person_id: '1', subject_name: 'HUMANIZACION DE SERVICIOS' },
        { person_id: '2', subject_name: 'HUMANIZACIÓN DE SERVICIOS' },
        { person_id: '3', subject_name: 'Humanizacion de servicios' },
        { person_id: '9', subject_name: 'CALCULO I' },
      ],
      primary,
    );
    expect(result.has('9')).toBe(false);
    for (const personId of ['1', '2', '3']) {
      expect(result.get(personId)).toEqual([
        {
          domainCode: 'FINANCE_ADMIN',
          skillCode: subjectSkillCode('HUMANIZACION DE SERVICIOS'),
          skillName: 'Humanización de servicios',
        },
      ]);
    }
  });

  it('el perfil suma las asignaturas: campo principal y campos secundarios', () => {
    const profile = buildTeacherProfile(teacher('INGENIERIA DE SISTEMAS'), [
      {
        domainCode: 'SOFTWARE_ENGINEERING',
        skillCode: 'asignatura-bases-de-datos',
        skillName: 'Bases de datos',
      },
      {
        domainCode: 'VISUAL_DESIGN',
        skillCode: 'asignatura-ilustracion-digital',
        skillName: 'Ilustración digital',
      },
      {
        domainCode: 'VISUAL_DESIGN',
        skillCode: 'asignatura-ilustracion-digital',
        skillName: 'Ilustración digital',
      },
    ])!;
    const fields = profile.presentation.fields.map((field) => ({
      code: field.code,
      role: field.role,
      specialties: field.specialties.map((specialty) => [
        specialty.code,
        specialty.skills.map((skill) => skill.code),
      ]),
    }));
    expect(fields).toEqual([
      {
        code: 'SOFTWARE_ENGINEERING',
        role: 'PRIMARY',
        specialties: [
          ['DOCENCIA', ['programa-ingenieria-de-sistemas']],
          ['ASIGNATURAS', ['asignatura-bases-de-datos']],
        ],
      },
      {
        code: 'VISUAL_DESIGN',
        role: 'SECONDARY',
        specialties: [['ASIGNATURAS', ['asignatura-ilustracion-digital']]],
      },
    ]);
  });

  it('«Asignaturas» es un contexto válido en cualquier campo', () => {
    expect(isTeacherSpecialtyCode('ASIGNATURAS')).toBe(true);
    expect(isTeacherSpecialtyCode('DOCENCIA')).toBe(true);
    expect(isTeacherSpecialtyCode('FRONTEND')).toBe(false);
    const identity = parseContextKey('VISUAL_DESIGN|ASIGNATURAS');
    expect(identity).not.toBeNull();
    expect(
      catalogAcceptsContext({
        ...identity!,
        specialtyCode: 'ASIGNATURAS',
        skillCode: 'asignatura-ilustracion-digital',
      }),
    ).toBe(true);
  });
});
