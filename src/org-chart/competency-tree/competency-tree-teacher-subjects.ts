/**
 * Capa 2 de las skills de docentes: las ASIGNATURAS que dicta cada docente
 * (aplicativo Carga Académica, esquema `academic_workload`) como skills
 * secundarias, además de su skill primaria por programa.
 *
 * - Cada asignatura se unifica por nombre (`canonicalSubjectName`): sin tildes,
 *   sin el nivel final («Redes 1/2» → «Redes»), sin sufijos de escuela
 *   («… para Ciencias Administrativas») y con algunas familias agrupadas
 *   («Virtual English – Beginner 2» → «Inglés»). Las electivas sin tema se
 *   descartan: no dicen nada del docente.
 * - Su área sale de palabras clave del nombre (`SUBJECT_AREA_RULES`, más
 *   `SUBJECT_AREA_OVERRIDES` para casos puntuales). Si ninguna regla aplica,
 *   va al área primaria más frecuente entre los docentes que la dictan: una
 *   misma asignatura vive siempre en una sola área.
 * - La especialidad es «Asignaturas» (`SUBJECT_SPECIALTY`), válida en
 *   cualquier campo como «Docencia».
 * - El nombre visible recupera las tildes con las variantes acentuadas que
 *   ya existen en la propia carga, un diccionario corto y la regla -ción/-sión.
 *
 * Funciones puras: la lectura vive en
 * `CompetencyPeopleSearchService.loadAuthorizedTeacherProfiles`.
 */
import { normalizeProgramName } from './competency-tree-teachers';

export { SUBJECT_SPECIALTY } from './competency-tree-teachers';

export type TeacherSubjectRow = {
  person_id: string | number | null;
  subject_name: string | null;
};

export type TeacherSubjectSkill = {
  domainCode: string;
  skillCode: string;
  skillName: string;
};

/** Familias que se agrupan en una sola skill (sobre el nombre normalizado). */
const SUBJECT_FAMILIES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^VIRTUAL ENGLISH\b.*$/, 'INGLES'],
  [/^INGLES\b.*$/, 'INGLES'],
  [/^TRABAJO DE GRADO\b.*$/, 'TRABAJO DE GRADO'],
  [/^SEMILLERO\b.*$/, 'SEMILLERO DE INVESTIGACION'],
  [/^CREACION DE EMPRESA\b.*$/, 'CREACION DE EMPRESA'],
  [/^FUNDAMENTO DE /, 'FUNDAMENTOS DE '],
  [/\bBASE DE DATOS\b/, 'BASES DE DATOS'],
];

/** Sufijos que solo indican nivel, escuela u opción de grado. */
const SUBJECT_SUFFIXES: readonly RegExp[] = [
  /\s+(PARA|EN|DE) (LAS |LA |LOS )?CIENCIAS ADMINISTRATIVAS$/,
  /\s+(PARA|EN) (LA )?ESCUELA DE .+$/,
  /\s+OPCION DE GRADO$/,
  /\s*\([^)]*\)$/,
  /\s*[-–—]?\s*\b(I{1,3}|IV|VI{0,3}|IX|X|[0-9]{1,2})$/,
  /\s*[-–—]$/,
];

/** Asignaturas que no describen un saber concreto. */
const SUBJECT_EXCLUDED: readonly RegExp[] = [
  /^ELECTIVA( DE)?( (PROFUNDIZACION|COMPLEMENTARIA|DISCIPLINAR|INSTITUCIONAL))?$/,
];

/**
 * Nombre unificado de una asignatura (mayúsculas, sin tildes) o `null` si se
 * descarta. Es la clave de la skill.
 */
export function canonicalSubjectName(
  raw: string | null | undefined,
): string | null {
  // Origen con caracteres dañados: «EVALUACI¿N» (la Ó llegó como «¿») y comillas.
  let name = normalizeProgramName(
    String(raw ?? '')
      .replace(/¿/g, 'Ó')
      .replace(/["“”«»]/g, ' '),
  );
  if (!name) return null;
  for (const [pattern, replacement] of SUBJECT_FAMILIES) {
    name = name.replace(pattern, replacement);
  }
  for (let pass = 0; pass < 3; pass += 1) {
    for (const suffix of SUBJECT_SUFFIXES) name = name.replace(suffix, '');
    name = name.trim();
  }
  if (!name || SUBJECT_EXCLUDED.some((pattern) => pattern.test(name))) {
    return null;
  }
  return name;
}

/**
 * Palabras clave del nombre → campo profesional. El orden importa: lo más
 * específico primero (p. ej. «Bases de datos» es software antes que datos).
 */
export const SUBJECT_AREA_RULES: ReadonlyArray<readonly [string, RegExp]> = [
  [
    'ACADEMIC_RESEARCH',
    /\bINVESTIGA|^PROYECTO$|TRABAJO DE GRADO|OPCION DE GRADO|METODOLOGIA|SEMINARIO DE INVESTIGACION|SEMILLERO|EXPLORAR PARA INVESTIGAR/,
  ],
  [
    'DATA_ANALYTICS',
    /ANALITICA|BIG DATA|INTELIGENCIA DE NEGOCIOS|MINERIA DE DATOS|CIENCIA DE DATOS|MACHINE LEARNING|APRENDIZAJE AUTOMATICO|INTELIGENCIA ARTIFICIAL|\bIA\b|POWER BI|VISUALIZACION DE DATOS|ANALISIS DE DATOS|BODEGAS? DE DATOS/,
  ],
  [
    'IT_SYSTEMS',
    /^REDES$|\bREDES (INALAMBRICAS|DE (COMPUTADORES|DATOS|AREA|COMUNICACION)|CONVERGENTES|LAN|WAN)\b|SEGURIDAD EN (REDES|INFRAESTRUCTURA)|NETWORKING|CABLEADO|FIBRA OPTICA|SISTEMAS OPERATIVOS|ARQUITECTURA DEL PC|ARQUITECTURA Y MANTENIMIENTO|MANTENIMIENTO DE (COMPUTADORES|EQUIPOS)|CIRCUITO|ELECTRONIC|SEGURIDAD INFORMATICA|CIBERSEGURIDAD|ENRUTAMIENTO|TELECOMUNICACION|INFRAESTRUCTURA TECNOLOGICA|SERVIDOR|COMPUTACION EN LA NUBE|AUDITORIA DE SISTEMAS|INFORMATICA Y CONVERGENCIA|SISTEMAS INFORMATICOS|SISTEMAS DE INFORMACION|TEORIA GENERAL DE SISTEMAS|HARDWARE|MICROCONTROLADOR|INTERNET DE LAS COSAS|\bIOT\b|SENALES|ENTORNOS DIGITALES|TECNOLOGIAS EMERGENTES|DISPOSITIVOS|CLOUD COMPUTING|CIBERATAQUE|\bSGSSI\b|SEGURIDAD DE LA INFORMACION|SEGURIDAD EN APLICACIONES/,
  ],
  [
    'SOFTWARE_ENGINEERING',
    /PROGRAMACION(?! DE (INSUMOS|LA PRODUCCION))|SOFTWARE|ALGORITMO|BASES? DE DATOS|INGENIERIA WEB|DESARROLLO WEB|DISENO WEB|APLICACIONES (WEB|MOVILES)|ESTRUCTURAS? DE DATOS|VIDEOJUEGO|VIDEO JUEGO|DESARROLLO DE APLICACIONES|FRONT ?END|BACK ?END|DEVOPS|MOTOR(ES)? DE JUEGO/,
  ],
  [
    'AUDIOVISUAL_PRODUCTION',
    /AUDIOVISUAL|\bVIDEO|\bCINE|GUION|SONIDO|SONORA|\bAUDIO|MONTAJE|TELEVISION|\bRADIO|FOTOGRAF|ILUMINACION|CAMARA|POSTPRODUCCION|PRODUCCION DE MEDIOS|MUSICA|DIRECCION DE ACTORES|DIRECCION GENERAL|ANIMACION|DOCUMENTAL|TRANSMEDIA|AMBIENTACION|TALLER (BASICO )?DE PRODUCCION|REALIZACION|ESCENOGRAF|CORTOMETRAJE|LARGOMETRAJE|PRODUCCION EJECUTIVA|EFECTOS ESPECIALES|PRODUCCION DE CONTENIDOS|MEDIOS DIGITALES/,
  ],
  [
    'VISUAL_DESIGN',
    /DISENO|DIBUJO|ILUSTRACION|TIPOGRAF|\bCOLOR|COMPOSICION|IMAGEN|MAQUETACION|EDITORIAL|CREACION BASICA|ESQUEMATICA|CULTURA VISUAL|COMUNICACION VISUAL|HISTORIA DEL ARTE|PATRONAJE|\bMODA|TEXTIL|CONFECCION|VESTUARIO|\bUX\b|INTERFAZ|INTERFASES|MODELADO|\b3D\b|PREPRENSA|ARTEFINAL|SENALETICA|IDENTIDAD CORPORATIVA|DIAGRAMACION|EXPRESION GRAFICA|GRAFIC|ESTETICA|SEMIOTICA|BOCETO|TALLER CREATIVO|EXPERIENCIA DE USUARIO|\bARTE\b|PLANO TECNICO/,
  ],
  [
    'DIGITAL_MARKETING',
    /MERCADEO|MARKETING|PUBLICIDAD|PUBLICITARI|\bMARCA|BRANDING|CONSUMIDOR|VENTAS|COMERCIAL|E-?COMMERCE|COMERCIO ELECTRONICO|REDES SOCIALES|POSICIONAMIENTO|MERCADOS|CREACION DE CONTENIDOS|MERCADOTECNIA|MERCHANDISING|SERVICIO AL CLIENTE|ATENCION AL (USUARIO|CLIENTE)/,
  ],
  [
    'PEOPLE_HR',
    /TALENTO HUMANO|CAPITAL HUMANO|SELECCION DE PERSONAL|SELECCION DE PERSONAS|ENTREVISTA|SEGURIDAD Y SALUD|\bSST\b|NOMINA|PRESTACIONES|SEGURIDAD SOCIAL|RIESGOS? (LABORAL|OCUPACIONAL)|LUGAR DE TRABAJO|ERGONOM|HIGIENE|MEDICINA DEL TRABAJO|BIENESTAR LABORAL|DESARROLLO ORGANIZACIONAL|GESTION HUMANA|PENSIONES|DESARROLLO DE PERSONAL|EPIDEMIOLOG|MEDICINA PREVENTIVA/,
  ],
  [
    'LEGAL',
    /DERECHO|JURIDIC|LEGISLACION|CONSTITUCION|CONTRATACION|CONTRATO|CONTRACTUAL|NORMATIV|\bLEY\b|ESTRUCTURA DEL ESTADO|PROCESAL|PENAL|CIVIL|LABORAL INDIVIDUAL|CONCILIACION|CONSULTORIO/,
  ],
  [
    'FINANCE_ADMIN',
    /CONTAB|CONTABLE|FINANZ|FINANCIER|COSTOS|COSTEO|PRESUPUEST|TRIBUT|IMPUEST|AUDITORIA|REVISORIA|ADMINISTRACION|ADMINISTRATIV|ECONOMI|EMPRESA|EMPRENDIMIENTO|EMPRENDEDOR|PLAN DE NEGOCIO|NEGOCIOS|LOGISTICA|BODEGA|COMERCIO (INTERNACIONAL|EXTERIOR)|GERENCIA|GERENCIAL|ORGANIZACIONES|ORGANIZACIONAL|TURISMO|HOTELER|SERVICIOS DE SALUD|ADUANA|BANCA|MERCADO DE CAPITALES|VALORACION|COWORKING|EXCEL|ARCHIVISTICA|GESTION DOCUMENTAL|CUENTAS|CREDITO|FACTURACION|CARTERA|INVENTARIO|INVERSION|NEGOCIACION|BALANCE/,
  ],
  [
    'PROJECT_PROGRAM_MGMT',
    /PROYECTOS|PROCESOS|CALIDAD|PRODUCCION INDUSTRIAL|OPERACIONES|PROSPECTIVA|ESTRATEGI|PLANEACION|TRANSFORMACION DIGITAL|INNOVACION|LEAN|SIX SIGMA|CADENA DE SUMINISTRO|GESTION AMBIENTAL|TRANSICION ENERGETICA|SEGUIMIENTO Y EVALUACION|EVALUACION INTEGRAL DEL PROYECTO/,
  ],
  [
    'COMMUNICATIONS',
    /COMUNICACION|PERIODISMO|PERIODISTIC|REDACCION|ORALIDAD|LENGUA|LECTURA|ESCRITURA|INGLES|FRANCES|IDIOMA|COMUNICATIVAS|NARRATIVA|OPINION PUBLICA|RELACIONES PUBLICAS|TEXTOS/,
  ],
  [
    'EDUCATION',
    /CALCULO|MATEMATIC|ESTADISTIC|ALGEBRA|FISICA|LOGICA|RAZONAMIENTO|ECUACIONES|GEOMETRIA|QUIMICA|BIOLOGIA|CATEDRA|PROYECTO DE VIDA|ETICA|FILOSOF|SOCIOLOG|HUMANIDADES|CIUDADAN|PEDAGOG|DIDACT|CREATIVIDAD|PENSAMIENTO|CULTURA|HISTORIA|PSICOLOG|ANTROPOLOG|\bPAZ\b|DEPORT|EDUCACION|APRENDIZAJE|PRECALCULO/,
  ],
];

/**
 * Nombre unificado → campo, por encima de las reglas: corrige las palabras
 * clave que engañan («Software en la industria de la moda» es diseño).
 */
export const SUBJECT_AREA_OVERRIDES: Readonly<Record<string, string>> = {
  'SOFTWARE EN LA INDUSTRIA DE LA MODA': 'VISUAL_DESIGN',
  'PROGRAMACION DE INSUMOS Y BASES TEXTILES': 'VISUAL_DESIGN',
  'TEORIAS ORGANIZACIONALES': 'FINANCE_ADMIN',
  'HABILIDADES GERENCIALES': 'FINANCE_ADMIN',
  'HABILIDADES COMUNICATIVAS': 'COMMUNICATIONS',
};

/** Campo de una asignatura por su nombre, o `null` si ninguna regla aplica. */
export function classifySubject(canonical: string): string | null {
  const override = SUBJECT_AREA_OVERRIDES[canonical];
  if (override) return override;
  for (const [domainCode, pattern] of SUBJECT_AREA_RULES) {
    if (pattern.test(canonical)) return domainCode;
  }
  return null;
}

export function subjectSkillCode(canonical: string): string {
  return `asignatura-${canonical
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')}`;
}

/**
 * Terminaciones que en español siempre llevan tilde: esdrújulas («-ático»,
 * «-ístico», «-ógico»…), «-ía» de ciencias («-logía», «-grafía», «-metría»,
 * «-nomía») y agudas en «-ión». Se aplican si ni el léxico ni el diccionario
 * conocen la palabra.
 */
const ACCENT_ENDINGS: ReadonlyArray<readonly [RegExp, string]> = [
  [/atic(a|o|as|os)$/, 'átic$1'],
  [/afic(a|o|as|os)$/, 'áfic$1'],
  [/istic(a|o|as|os)$/, 'ístic$1'],
  [/ogic(a|o|as|os)$/, 'ógic$1'],
  [/ific(a|o|as|os)$/, 'ífic$1'],
  [/onic(a|o|as|os)$/, 'ónic$1'],
  [/emic(a|o|as|os)$/, 'émic$1'],
  [/anic(a|o|as|os)$/, 'ánic$1'],
  [/oric(a|o|as|os)$/, 'óric$1'],
  [/itic(a|o|as|os)$/, 'ític$1'],
  [/ectric(a|o|as|os)$/, 'éctric$1'],
  [/ogia(s?)$/, 'ogía$1'],
  [/grafia(s?)$/, 'grafía$1'],
  [/metria(s?)$/, 'metría$1'],
  [/nomia(s?)$/, 'nomía$1'],
  [/^(.{2,})ion$/, '$1ión'],
];

/** Siglas que se conservan en mayúsculas en el nombre visible. */
const SUBJECT_ACRONYMS = new Set([
  'CUN',
  'TIC',
  'TICS',
  'SST',
  'PC',
  '3D',
  '2D',
  'UX',
  'UI',
  'IA',
  'BI',
  'NIIF',
  'ERP',
  'CRM',
  'SQL',
  'IOT',
  'API',
  'PHP',
  'HTML',
  'CSS',
  'SIG',
  'ISO',
  'PYMES',
  'ONG',
  'DIAN',
  'IVA',
  'NIA',
  'BPM',
  'SG-SST',
  'SGSSI',
  'UX/UI',
]);

/** Palabras frecuentes que la carga escribe sin tilde. */
const SUBJECT_ACCENTS: Readonly<Record<string, string>> = {
  ACADEMICA: 'académica',
  ANALOGA: 'análoga',
  ANALOGO: 'análogo',
  ANALOGAS: 'análogas',
  ANALOGOS: 'análogos',
  INALAMBRICA: 'inalámbrica',
  INALAMBRICAS: 'inalámbricas',
  INALAMBRICOS: 'inalámbricos',
  AGRICOLA: 'agrícola',
  ASESORIA: 'asesoría',
  CONSULTORIA: 'consultoría',
  ENSENANZA: 'enseñanza',
  FRANCES: 'francés',
  INGENIERIA: 'ingeniería',
  INGENIERIAS: 'ingenierías',
  LINEA: 'línea',
  REVISORIA: 'revisoría',
  SENALES: 'señales',
  SENALETICA: 'señalética',
  TELEFONIA: 'telefonía',
  ACADEMICO: 'académico',
  ALGEBRA: 'álgebra',
  ANALISIS: 'análisis',
  ANALITICA: 'analítica',
  AREA: 'área',
  ARCHIVISTICA: 'archivística',
  AUDITORIA: 'auditoría',
  BASICA: 'básica',
  BASICAS: 'básicas',
  BASICO: 'básico',
  BASICOS: 'básicos',
  CALCULO: 'cálculo',
  CATEDRA: 'cátedra',
  CIENTIFICA: 'científica',
  CIENTIFICO: 'científico',
  CINEMATOGRAFICOS: 'cinematográficos',
  CODIGO: 'código',
  COLOMBIA: 'Colombia',
  CONTADURIA: 'contaduría',
  CRITICO: 'crítico',
  CRITICOS: 'críticos',
  DIDACTICA: 'didáctica',
  DINAMICA: 'dinámica',
  DISENO: 'diseño',
  DISENOS: 'diseños',
  ECONOMIA: 'economía',
  ECONOMICA: 'económica',
  ECONOMICO: 'económico',
  ELECTRICA: 'eléctrica',
  ELECTRONICA: 'electrónica',
  ENERGETICA: 'energética',
  ENERGIA: 'energía',
  ESPANOL: 'español',
  ESPIRITU: 'espíritu',
  ESTADISTICA: 'estadística',
  ESTETICA: 'estética',
  ESTRATEGICA: 'estratégica',
  ESTRATEGICO: 'estratégico',
  ETICA: 'ética',
  EXITO: 'éxito',
  FILOSOFIA: 'filosofía',
  FISICA: 'física',
  FOTOGRAFIA: 'fotografía',
  GENEROS: 'géneros',
  GEOMETRIA: 'geometría',
  GRAFICA: 'gráfica',
  GRAFICO: 'gráfico',
  GRAFICOS: 'gráficos',
  INGLES: 'inglés',
  INFORMATICA: 'informática',
  INFORMATICOS: 'informáticos',
  JURIDICA: 'jurídica',
  LOGICA: 'lógica',
  LOGISTICA: 'logística',
  MATEMATICA: 'matemática',
  MATEMATICAS: 'matemáticas',
  MECANICA: 'mecánica',
  METODOLOGIA: 'metodología',
  METODOS: 'métodos',
  MICROECONOMIA: 'microeconomía',
  MACROECONOMIA: 'macroeconomía',
  MOVILES: 'móviles',
  MUSICA: 'música',
  NUMERICO: 'numérico',
  NUMERICOS: 'numéricos',
  PEDAGOGIA: 'pedagogía',
  POLITICA: 'política',
  POLITICAS: 'políticas',
  PRACTICA: 'práctica',
  PRACTICAS: 'prácticas',
  PSICOLOGIA: 'psicología',
  PUBLICA: 'pública',
  PUBLICAS: 'públicas',
  PUBLICO: 'público',
  PUBLICOS: 'públicos',
  QUIMICA: 'química',
  SEMIOTICA: 'semiótica',
  SOCIOLOGIA: 'sociología',
  TECNICA: 'técnica',
  TECNICAS: 'técnicas',
  TECNICO: 'técnico',
  TECNOLOGIA: 'tecnología',
  TECNOLOGIAS: 'tecnologías',
  TECNOLOGICA: 'tecnológica',
  TECNOLOGICO: 'tecnológico',
  TEORIA: 'teoría',
  TEORIAS: 'teorías',
  TELEVISION: 'televisión',
  TRANSICION: 'transición',
};

/**
 * Léxico de tildes tomado de la propia carga: «PROGRAMACIÓN» enseña que
 * «PROGRAMACION» se escribe «programación» en cualquier otra asignatura.
 */
export function buildAccentLexicon(
  rawNames: Iterable<string | null | undefined>,
): Map<string, string> {
  const counts = new Map<string, Map<string, number>>();
  for (const raw of rawNames) {
    for (const word of String(raw ?? '').split(/\s+/)) {
      // Solo tildes, ñ y ü del español: «PROGRAMACIÒN» (acento grave) no enseña.
      if (!/[ÁÉÍÓÚÜÑáéíóúüñ]/.test(word)) continue;
      if (/[^ -~ÁÉÍÓÚÜÑáéíóúüñ]/.test(word)) continue;
      const clean = word.replace(/[^\p{L}\p{N}]/gu, '');
      const key = normalizeProgramName(clean);
      if (!key || key === clean.toUpperCase()) continue;
      const variants = counts.get(key) ?? new Map<string, number>();
      const lower = clean.toLowerCase();
      variants.set(lower, (variants.get(lower) ?? 0) + 1);
      counts.set(key, variants);
    }
  }
  const lexicon = new Map<string, string>();
  for (const [key, variants] of counts) {
    const [best] = [...variants].sort(
      (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1),
    );
    lexicon.set(key, best[0]);
  }
  return lexicon;
}

/** «PROGRAMACION ORIENTADA A OBJETOS» → «Programación orientada a objetos». */
export function prettySubjectName(
  canonical: string,
  lexicon: ReadonlyMap<string, string> = new Map(),
): string {
  const words = canonical.split(' ').map((word) => {
    if (SUBJECT_ACRONYMS.has(word)) return word;
    // Numerales romanos de nivel dentro del nombre: «Ilustración II, …».
    if (/^(I{1,3}|IV|VI{0,3}|IX|X)[,.;:]?$/.test(word)) return word;
    const known = lexicon.get(word) ?? SUBJECT_ACCENTS[word];
    if (known) return known;
    let lower = word.toLowerCase();
    for (const [pattern, replacement] of ACCENT_ENDINGS) {
      if (pattern.test(lower)) {
        lower = lower.replace(pattern, replacement);
        break;
      }
    }
    return lower;
  });
  const text = words.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Asignaturas de cada docente como skills, con una sola área por asignatura:
 * la de sus palabras clave o, si no tiene, el área primaria más frecuente de
 * quienes la dictan (empate: el código menor, para que sea estable).
 */
export function resolveTeacherSubjects(
  rows: readonly TeacherSubjectRow[],
  primaryDomainByPerson: ReadonlyMap<string, string>,
): Map<string, TeacherSubjectSkill[]> {
  const lexicon = buildAccentLexicon(rows.map((row) => row.subject_name));
  const subjects = new Map<string, { teachers: Set<string> }>();
  const byPerson = new Map<string, Set<string>>();
  for (const row of rows) {
    const personId = String(row.person_id ?? '').trim();
    if (!primaryDomainByPerson.has(personId)) continue;
    const canonical = canonicalSubjectName(row.subject_name);
    if (!canonical) continue;
    const subject = subjects.get(canonical) ?? { teachers: new Set<string>() };
    subject.teachers.add(personId);
    subjects.set(canonical, subject);
    const own = byPerson.get(personId) ?? new Set<string>();
    own.add(canonical);
    byPerson.set(personId, own);
  }
  const skills = new Map<string, TeacherSubjectSkill>();
  for (const [canonical, subject] of subjects) {
    let domainCode = classifySubject(canonical);
    if (!domainCode) {
      const votes = new Map<string, number>();
      for (const personId of subject.teachers) {
        const primary = primaryDomainByPerson.get(personId)!;
        votes.set(primary, (votes.get(primary) ?? 0) + 1);
      }
      const [[winner]] = [...votes].sort(
        (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1),
      );
      domainCode = winner;
    }
    skills.set(canonical, {
      domainCode,
      skillCode: subjectSkillCode(canonical),
      skillName: prettySubjectName(canonical, lexicon),
    });
  }
  const result = new Map<string, TeacherSubjectSkill[]>();
  for (const [personId, own] of byPerson) {
    result.set(
      personId,
      [...own]
        .map((canonical) => skills.get(canonical)!)
        .sort((a, b) => (a.skillName < b.skillName ? -1 : 1)),
    );
  }
  return result;
}
