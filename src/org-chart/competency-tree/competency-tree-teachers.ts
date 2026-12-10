/**
 * Docentes en el buscador de skills: UNA skill primaria por docente, sin hojas
 * de vida ni IA (sus hojas de vida no están normalizadas y son muy extensas).
 *
 * - La skill primaria es el programa académico de la persona (`core.program`),
 *   que diferencia a casi todos (99 % de los docentes activos lo tienen).
 * - Cada programa se ubica en un campo profesional del catálogo MC1 con la
 *   tabla `TEACHER_PROGRAM_AREAS`; así el buscador usa los mismos colores de
 *   área y el mismo motor que con el personal administrativo.
 * - La especialidad es siempre «Docencia» (`TEACHING_SPECIALTY`), válida dentro
 *   de cualquier campo: no existe en el catálogo MC1 y no lo modifica.
 * - Un programa que no está en la tabla cae en el campo de su escuela y, si
 *   tampoco se reconoce, en «Educación».
 *
 * Funciones puras: la lectura de la base vive en
 * `CompetencyPeopleSearchService.loadAuthorizedTeacherProfiles`.
 */
import type { SearchableProfile } from '../competency-people-search.service';
import type { TeacherSubjectSkill } from './competency-tree-teacher-subjects';

/** Población del buscador de skills: se elige antes de buscar. */
export type SkillSearchPopulation = 'administrativos' | 'docentes';

export const DEFAULT_SKILL_SEARCH_POPULATION: SkillSearchPopulation =
  'administrativos';

/** `docentes` o, para cualquier otro valor, el personal administrativo. */
export function parseSkillSearchPopulation(
  raw: string | null | undefined,
): SkillSearchPopulation {
  return String(raw ?? '')
    .trim()
    .toLowerCase() === 'docentes'
    ? 'docentes'
    : DEFAULT_SKILL_SEARCH_POPULATION;
}

/** Especialidad de todas las skills primarias de docentes. */
export const TEACHING_SPECIALTY = {
  code: 'DOCENCIA',
  label: 'Docencia',
} as const;

/**
 * Especialidad de las skills secundarias de docentes: las asignaturas que
 * dictan (`competency-tree-teacher-subjects.ts`).
 */
export const SUBJECT_SPECIALTY = {
  code: 'ASIGNATURAS',
  label: 'Asignaturas',
} as const;

/** Especialidades propias de docentes: válidas en cualquier campo del catálogo. */
export function isTeacherSpecialtyCode(
  code: string | null | undefined,
): boolean {
  return code === TEACHING_SPECIALTY.code || code === SUBJECT_SPECIALTY.code;
}

/** Etiqueta de una especialidad de docentes, o `null` si no lo es. */
export function teacherSpecialtyLabel(
  code: string | null | undefined,
): { code: string; label: string } | null {
  if (code === TEACHING_SPECIALTY.code) return { ...TEACHING_SPECIALTY };
  if (code === SUBJECT_SPECIALTY.code) return { ...SUBJECT_SPECIALTY };
  return null;
}

/** Cargo efectivo que identifica a un docente (no incluye «LÍDER DOCENTE»). */
export const TEACHER_ROLE_NAME = 'DOCENTE';

type ProgramArea = { domainCode: string; label: string };

/** Mayúsculas, sin tildes y con espacios simples: clave de las tablas. */
export function normalizeProgramName(value: string | null | undefined): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Programa (`core.program.name` normalizado) → campo profesional y nombre
 * visible. Borrador del 10-dic-2026 para revisión del usuario.
 */
export const TEACHER_PROGRAM_AREAS: Readonly<Record<string, ProgramArea>> = {
  // Escuela de Bellas Artes
  'DISENO GRAFICO': { domainCode: 'VISUAL_DESIGN', label: 'Diseño Gráfico' },
  'DISENO Y PRODUCCION DE MODAS': {
    domainCode: 'VISUAL_DESIGN',
    label: 'Diseño y Producción de Modas',
  },
  'DISENO DE MODA Y PATRONAJE': {
    domainCode: 'VISUAL_DESIGN',
    label: 'Diseño de Moda y Patronaje',
  },
  'DISENO DE EXPERIENCIAS INTERACTIVAS': {
    domainCode: 'VISUAL_DESIGN',
    label: 'Diseño de Experiencias Interactivas',
  },
  'DIRECCION Y PRODUCCION DE MEDIOS AUDIOVISUALES': {
    domainCode: 'AUDIOVISUAL_PRODUCTION',
    label: 'Dirección y Producción de Medios Audiovisuales',
  },
  'COMUNICACION SOCIAL Y PERIODISMO': {
    domainCode: 'COMMUNICATIONS',
    label: 'Comunicación Social y Periodismo',
  },
  'MARKETING DIGITAL': {
    domainCode: 'DIGITAL_MARKETING',
    label: 'Marketing Digital',
  },
  // Escuela de Ingeniería
  'INGENIERIA DE SISTEMAS': {
    domainCode: 'SOFTWARE_ENGINEERING',
    label: 'Ingeniería de Sistemas',
  },
  'INGENIERIA ELECTRONICA': {
    domainCode: 'IT_SYSTEMS',
    label: 'Ingeniería Electrónica',
  },
  'INGENIERIA INDUSTRIAL': {
    domainCode: 'PROJECT_PROGRAM_MGMT',
    label: 'Ingeniería Industrial',
  },
  'ADMINISTRACION DE EMPRESAS AGROINDUSTRIAL': {
    domainCode: 'FINANCE_ADMIN',
    label: 'Administración de Empresas Agroindustrial',
  },
  // Escuela de Negocios y Transformación Empresarial
  'CONTADURIA PUBLICA': {
    domainCode: 'FINANCE_ADMIN',
    label: 'Contaduría Pública',
  },
  'ADMINISTRACION DE EMPRESAS': {
    domainCode: 'FINANCE_ADMIN',
    label: 'Administración de Empresas',
  },
  'ADMINISTRACION PUBLICA': {
    domainCode: 'FINANCE_ADMIN',
    label: 'Administración Pública',
  },
  'ADMINISTRACION EN SERVICIOS DE SALUD': {
    domainCode: 'FINANCE_ADMIN',
    label: 'Administración en Servicios de Salud',
  },
  'ADMINISTRACION TURISTICA Y HOTELERA': {
    domainCode: 'FINANCE_ADMIN',
    label: 'Administración Turística y Hotelera',
  },
  'ADMINISTRACION DEPORTIVA': {
    domainCode: 'FINANCE_ADMIN',
    label: 'Administración Deportiva',
  },
  'NEGOCIOS INTERNACIONALES': {
    domainCode: 'FINANCE_ADMIN',
    label: 'Negocios Internacionales',
  },
  'ADMINISTRACION DE LA SEGURIDAD SOCIAL': {
    domainCode: 'PEOPLE_HR',
    label: 'Administración de la Seguridad Social',
  },
  'PUBLICIDAD Y MERCADEO': {
    domainCode: 'DIGITAL_MARKETING',
    label: 'Publicidad y Mercadeo',
  },
  DERECHO: { domainCode: 'LEGAL', label: 'Derecho' },
  // Transversales
  EMPRENDIMIENTO: { domainCode: 'FINANCE_ADMIN', label: 'Emprendimiento' },
  'CIENCIAS BASICAS': {
    domainCode: 'EDUCATION',
    label: 'Ciencias Básicas (Matemáticas, Física y Estadística)',
  },
  IDIOMAS: { domainCode: 'COMMUNICATIONS', label: 'Idiomas' },
  SOCIOHUMANISTICA: { domainCode: 'EDUCATION', label: 'Sociohumanística' },
  // Investigación
  'PROGRAMA INVESTIGATIVO': {
    domainCode: 'ACADEMIC_RESEARCH',
    label: 'Investigación Formativa',
  },
  // Especializaciones
  'ESPECIALIZACION DE CONTRATACION ESTATAL': {
    domainCode: 'LEGAL',
    label: 'Especialización en Contratación Estatal',
  },
  'ESPECIALIZACION DERECHOS HUMANOS': {
    domainCode: 'LEGAL',
    label: 'Especialización en Derechos Humanos',
  },
  'ESPECIALIZACION DE PAZ Y DESARROLLO': {
    domainCode: 'EDUCATION',
    label: 'Especialización en Paz y Desarrollo',
  },
  'ESPECIALIZACION EN GERENCIA DE PROYECTOS': {
    domainCode: 'PROJECT_PROGRAM_MGMT',
    label: 'Especialización en Gerencia de Proyectos',
  },
  'ESPECIALIZACION DE TRANSFORMACION DIGITAL': {
    domainCode: 'PROJECT_PROGRAM_MGMT',
    label: 'Especialización en Transformación Digital',
  },
  'ESPECIALIZACION EN GERENCIA PARA LA TRANSICION ENERGETICA': {
    domainCode: 'PROJECT_PROGRAM_MGMT',
    label: 'Especialización en Gerencia para la Transición Energética',
  },
  'ESPECIALIZACION EN PROSPECTIVA ESTRATEGICA': {
    domainCode: 'PROJECT_PROGRAM_MGMT',
    label: 'Especialización en Prospectiva Estratégica',
  },
  'ESPECIALIZACION EN SEGURIDAD Y SALUD EN EL TRABAJO': {
    domainCode: 'PEOPLE_HR',
    label: 'Especialización en Seguridad y Salud en el Trabajo',
  },
  'ESPECIALIZACION EN DESARROLLO ORGANIZACIONAL Y GESTION DEL TALENTO HUMANO': {
    domainCode: 'PEOPLE_HR',
    label:
      'Especialización en Desarrollo Organizacional y Gestión del Talento Humano',
  },
  'ESPECIALIZACION EN GERENCIA FINANCIERA': {
    domainCode: 'FINANCE_ADMIN',
    label: 'Especialización en Gerencia Financiera',
  },
  'ESPECIALIZACION EN ALTA GERENCIA': {
    domainCode: 'FINANCE_ADMIN',
    label: 'Especialización en Alta Gerencia',
  },
  'ESPECIALIZACION DE ANALITICA DE DATOS': {
    domainCode: 'DATA_ANALYTICS',
    label: 'Especialización en Analítica de Datos',
  },
  'ESPECIALIZACION EN INTELIGENCIA ARTIFICIAL': {
    domainCode: 'DATA_ANALYTICS',
    label: 'Especialización en Inteligencia Artificial',
  },
  'ESPECIALIZACION EN INTELIGENCIA DE NEGOCIOS': {
    domainCode: 'DATA_ANALYTICS',
    label: 'Especialización en Inteligencia de Negocios',
  },
  'ESPECIALIZACION EN DISENO Y DESARROLLO DE VIDEOJUEGOS': {
    domainCode: 'SOFTWARE_ENGINEERING',
    label: 'Especialización en Diseño y Desarrollo de Videojuegos',
  },
  'ESPECIALIZACION EN CIBERSEGURIDAD': {
    domainCode: 'IT_SYSTEMS',
    label: 'Especialización en Ciberseguridad',
  },
  'ESPECIALIZACION EN GESTION DE TECNOLOGIAS DE LA INFORMACION': {
    domainCode: 'IT_SYSTEMS',
    label: 'Especialización en Gestión de Tecnologías de la Información',
  },
  'ESPECIALIZACION EN GERENCIA EDUCATIVA': {
    domainCode: 'EDUCATION',
    label: 'Especialización en Gerencia Educativa',
  },
  'ESPECIALIZACION EN MARKETING DIGITAL': {
    domainCode: 'DIGITAL_MARKETING',
    label: 'Especialización en Marketing Digital',
  },
  'ESPECIALIZACION EN MARKETING POLITICO': {
    domainCode: 'DIGITAL_MARKETING',
    label: 'Especialización en Marketing Político',
  },
  'ESPECIALIZACION EN GERENCIA DE MARCA': {
    domainCode: 'DIGITAL_MARKETING',
    label: 'Especialización en Gerencia de Marca',
  },
  'ESPECIALIZACION EN GESTION DE NEGOCIOS DIGITALES': {
    domainCode: 'DIGITAL_MARKETING',
    label: 'Especialización en Gestión de Negocios Digitales',
  },
  'ESPECIALIZACION EN GESTION DE LA INNOVACION DEL SISTEMA MODA': {
    domainCode: 'VISUAL_DESIGN',
    label: 'Especialización en Gestión de la Innovación del Sistema Moda',
  },
};

/** Escuela (`core.school.name` normalizado) → campo, para programas nuevos. */
export const TEACHER_SCHOOL_AREAS: Readonly<Record<string, string>> = {
  'BELLAS ARTES': 'VISUAL_DESIGN',
  INGENIERIA: 'SOFTWARE_ENGINEERING',
  NEGOCIOS: 'FINANCE_ADMIN',
  'TRANSFORMACION EMPRESARIAL': 'FINANCE_ADMIN',
  TRANSVERSALES: 'EDUCATION',
  ESPECIALIZACIONES: 'EDUCATION',
  'INVESTIGACION CUN': 'ACADEMIC_RESEARCH',
};

export const FALLBACK_TEACHER_DOMAIN = 'EDUCATION';
export const UNKNOWN_PROGRAM_LABEL = 'Programa sin registrar';

/** «INGENIERIA DE SISTEMAS» → «Ingenieria de sistemas» (programa sin tabla). */
function sentenceCase(value: string): string {
  const lower = value.toLowerCase().replace(/\s+/g, ' ').trim();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/** Código estable de la skill: el nombre normalizado en minúsculas con guiones. */
function programSkillCode(normalized: string): string {
  return normalized
    ? `programa-${normalized
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')}`
    : 'programa-sin-registrar';
}

export type TeacherPrimarySkill = {
  domainCode: string;
  skillCode: string;
  skillName: string;
  /** `table` (tabla de programas), `school` (escuela) o `fallback`. */
  source: 'table' | 'school' | 'fallback';
};

/** Skill primaria de un docente a partir de su programa y su escuela. */
export function resolveTeacherPrimarySkill(
  programName: string | null | undefined,
  schoolName: string | null | undefined,
): TeacherPrimarySkill {
  const program = normalizeProgramName(programName);
  const known = program ? TEACHER_PROGRAM_AREAS[program] : undefined;
  if (known) {
    return {
      domainCode: known.domainCode,
      skillCode: programSkillCode(program),
      skillName: known.label,
      source: 'table',
    };
  }
  const bySchool = TEACHER_SCHOOL_AREAS[normalizeProgramName(schoolName)];
  return {
    domainCode: bySchool ?? FALLBACK_TEACHER_DOMAIN,
    skillCode: programSkillCode(program),
    skillName: program
      ? sentenceCase(String(programName))
      : UNKNOWN_PROGRAM_LABEL,
    source: bySchool ? 'school' : 'fallback',
  };
}

export type TeacherRow = {
  person_id: string | number | null;
  display_name: string | null;
  edu_email: string | null;
  program_name: string | null;
  school_name: string | null;
  work_schedule: string | null;
  modality: string | null;
};

/** «DOCENTE · TIEMPO COMPLETO · VIRTUAL»: diferencia docentes en la lista. */
export function teacherJobTitle(row: TeacherRow): string {
  const schedule = normalizeProgramName(row.work_schedule).replace(
    /^DOCENTES?\s+/,
    '',
  );
  const modality = normalizeProgramName(row.modality);
  return [TEACHER_ROLE_NAME, schedule, modality].filter(Boolean).join(' · ');
}

type TeacherField = SearchableProfile['presentation']['fields'][number];

function teacherField(
  domainCode: string,
  role: 'PRIMARY' | 'SECONDARY',
): TeacherField {
  return {
    code: domainCode,
    label: domainCode,
    role,
    specialties: [],
    tools: [],
    competencyMap: { dimensions: [] },
    evidenceVolume: 'LOW',
  };
}

/**
 * Perfil de búsqueda de un docente. Su campo principal (el de su programa)
 * lleva la especialidad «Docencia» con la skill primaria y, si dicta
 * asignaturas de esa área, «Asignaturas». Cada otra área de sus asignaturas
 * es un campo secundario con «Asignaturas». Sin herramientas ni mapa de
 * competencias (no hay evidencia que mostrar).
 */
export function buildTeacherProfile(
  row: TeacherRow,
  subjects: readonly TeacherSubjectSkill[] = [],
): SearchableProfile | null {
  const personId = String(row.person_id ?? '').trim();
  if (!/^\d+$/.test(personId)) return null;
  const skill = resolveTeacherPrimarySkill(row.program_name, row.school_name);
  const primary = teacherField(skill.domainCode, 'PRIMARY');
  primary.specialties.push({
    code: TEACHING_SPECIALTY.code,
    label: TEACHING_SPECIALTY.label,
    skills: [{ code: skill.skillCode, name: skill.skillName }],
  });
  const fields = new Map<string, TeacherField>([[primary.code, primary]]);
  const bySubjectArea = new Map<string, TeacherSubjectSkill[]>();
  for (const subject of subjects) {
    const list = bySubjectArea.get(subject.domainCode) ?? [];
    if (!list.some((item) => item.skillCode === subject.skillCode)) {
      list.push(subject);
    }
    bySubjectArea.set(subject.domainCode, list);
  }
  for (const domainCode of [...bySubjectArea.keys()].sort()) {
    const field =
      fields.get(domainCode) ?? teacherField(domainCode, 'SECONDARY');
    field.specialties.push({
      code: SUBJECT_SPECIALTY.code,
      label: SUBJECT_SPECIALTY.label,
      skills: bySubjectArea.get(domainCode)!.map((subject) => ({
        code: subject.skillCode,
        name: subject.skillName,
      })),
    });
    fields.set(domainCode, field);
  }
  return {
    personId,
    displayName: String(row.display_name ?? '').trim() || personId,
    eduEmail: row.edu_email ? String(row.edu_email) : null,
    jobTitle: teacherJobTitle(row),
    presentation: {
      status: 'AVAILABLE',
      source: 'CLOUD_PRESENTATION_STORE',
      fields: [...fields.values()],
    },
  };
}
