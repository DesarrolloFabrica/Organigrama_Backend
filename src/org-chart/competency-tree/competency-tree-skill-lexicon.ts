/**
 * Léxico del buscador de skills (autocompletado del árbol).
 *
 * Decisión (7-dic-2026, aprobada por el usuario): el léxico solo AMPLÍA LA
 * CONSULTA. No fusiona skills ni crea equivalencias entre identidades MC1:
 * cada sugerencia sigue siendo una skill exacta `(dominio, especialidad,
 * código)`, y la respuesta dice por qué coincidió (`match[].via`).
 *
 * - `terms`: formas equivalentes. Escribir cualquiera busca también las demás.
 * - `related`: conceptos más específicos que se buscan al escribir una forma de
 *   `terms`, con menos peso. Son de un solo sentido: escribir «machine
 *   learning» no busca «IA».
 *
 * Las formas se escriben como las teclearía una persona (con tildes); se
 * normalizan al cargar. Cambiar el léxico exige subir `SKILL_LEXICON_VERSION`
 * y revisar el conjunto de referencia (`competency-tree-skill-search.spec.ts`).
 */
export const SKILL_LEXICON_VERSION = '2026-12-10.2';

export type SkillLexiconEntry = {
  id: string;
  terms: string[];
  related?: string[];
};

export const SKILL_LEXICON: readonly SkillLexiconEntry[] = [
  // Tecnología.
  {
    id: 'tecnologia',
    terms: [
      'tecnología',
      'tecnologías',
      'tecnológico',
      'tecnológica',
      'tecnológicos',
      'tecnológicas',
      'technology',
      'technologies',
      'TIC',
      'TICs',
      'ICT',
    ],
    related: ['software', 'inteligencia artificial', 'IA', 'LMS', 'e-learning'],
  },
  {
    id: 'innovacion',
    terms: ['innovación', 'innovation', 'innovador', 'innovadora'],
  },
  {
    id: 'ia',
    terms: ['IA', 'AI', 'inteligencia artificial', 'artificial intelligence'],
    related: [
      'machine learning',
      'aprendizaje automático',
      'deep learning',
      'aprendizaje profundo',
      'IA generativa',
      'generative AI',
      'GenAI',
      'LLM',
      'GPT',
      'ChatGPT',
      'prompt',
      'NLP',
      'procesamiento de lenguaje natural',
      'visión por computador',
      'computer vision',
      'chatbot',
      // 10-dic-2026: formas y herramientas de IA que aparecen en las
      // herramientas del perfil y en las hojas de vida (datos reales).
      'prompting',
      'ingeniería de prompts',
      'prompt engineering',
      'modelos de lenguaje',
      'redes neuronales',
      'neural networks',
      'embeddings',
      'OpenAI',
      'Copilot',
      'Gemini',
      'Claude',
      'Grok',
      'Perplexity',
      'NotebookLM',
      'Ollama',
      'Midjourney',
      'Runway',
      'DALL-E',
      'Stable Diffusion',
      'Leonardo AI',
      'Krea',
      'Adobe Firefly',
      'Sora',
      'HeyGen',
      'Hey Gen',
      'Synthesia',
      'ElevenLabs',
      'Fliki',
      'Suno',
    ],
  },
  // «Desarrollo» es ambiguo (software o desarrollo profesional): busca la
  // programación en un solo sentido; «programación» no busca «desarrollo».
  {
    id: 'desarrollo',
    terms: ['desarrollo', 'development'],
    related: [
      'programación',
      'programming',
      'desarrollador',
      'developer',
      'software',
      'frontend',
      'backend',
      'full stack',
      'fullstack',
      'móvil',
      'mobile',
      'DevOps',
    ],
  },
  {
    id: 'programacion',
    terms: [
      'programación',
      'programming',
      'programador',
      'programadora',
      'coding',
      'desarrollador',
      'desarrolladora',
      'developer',
      'desarrollo de software',
      'software development',
    ],
    related: [
      'software',
      'frontend',
      'backend',
      'full stack',
      'fullstack',
      'móvil',
      'mobile',
      'DevOps',
      'Python',
      'JavaScript',
      'TypeScript',
      'Java',
      'PHP',
    ],
  },
  {
    id: 'frontend',
    terms: ['frontend', 'front-end', 'front end'],
    related: ['React', 'Angular', 'Vue', 'Next.js', 'HTML', 'CSS', 'Tailwind'],
  },
  {
    id: 'backend',
    terms: ['backend', 'back-end', 'back end'],
    related: [
      'NestJS',
      'Node.js',
      'Express',
      'Django',
      'Laravel',
      'Spring Boot',
      '.NET',
    ],
  },
  {
    id: 'software',
    terms: ['software', 'ingeniería de software', 'software engineering'],
  },
  {
    id: 'fullstack',
    terms: ['full stack', 'fullstack'],
    related: ['frontend', 'backend'],
  },
  { id: 'web', terms: ['web', 'sitio web', 'website'] },
  {
    id: 'movil',
    terms: ['móvil', 'mobile', 'app móvil', 'mobile app'],
    related: ['Android', 'iOS', 'Flutter', 'React Native'],
  },
  {
    id: 'nube',
    terms: ['nube', 'cloud', 'computación en la nube', 'cloud computing'],
    related: ['AWS', 'GCP', 'Azure', 'Google Cloud'],
  },
  {
    id: 'ciberseguridad',
    terms: [
      'ciberseguridad',
      'cybersecurity',
      'seguridad informática',
      'seguridad de la información',
      'information security',
    ],
  },
  {
    id: 'automatizacion',
    terms: ['automatización', 'automation', 'automatizar'],
    related: ['RPA'],
  },
  {
    id: 'base-de-datos',
    terms: ['base de datos', 'bases de datos', 'database', 'databases'],
    related: ['SQL', 'PostgreSQL', 'MySQL', 'MongoDB', 'SQL Server', 'MariaDB'],
  },
  {
    id: 'datos',
    terms: [
      'datos',
      'data',
      'analítica',
      'analytics',
      'análisis de datos',
      'data analysis',
    ],
    related: [
      'business intelligence',
      'BI',
      'Power BI',
      'Tableau',
      'Looker Studio',
      'tableros',
      'dashboards',
      'estadística',
      'statistics',
      'SQL',
    ],
  },
  // 10-dic-2026: herramientas de oficina. «Office» solo no: «World Office» es
  // un programa contable; tampoco «Word» solo («WordPress»).
  {
    id: 'ofimatica',
    terms: [
      'ofimática',
      'herramientas ofimáticas',
      'Microsoft Office',
      'paquete office',
      'suite de office',
      'pack office',
      'Office 365',
      'Microsoft 365',
    ],
    related: [
      'Excel',
      'Microsoft Word',
      'PowerPoint',
      'Outlook',
      'Google Workspace',
      'Google Sheets',
      'Google Docs',
      'hojas de cálculo',
    ],
  },
  {
    id: 'hojas-de-calculo',
    terms: ['hojas de cálculo', 'hoja de cálculo', 'spreadsheets'],
    related: ['Excel', 'Google Sheets'],
  },

  // Diseño.
  {
    id: 'diseno',
    terms: ['diseño', 'design', 'diseñador', 'diseñadora', 'designer'],
  },
  {
    id: 'ux',
    terms: [
      'UX',
      'experiencia de usuario',
      'user experience',
      'usabilidad',
      'usability',
    ],
  },
  {
    id: 'ui',
    terms: [
      'UI',
      'interfaz',
      'interfaces',
      'interfaz de usuario',
      'user interface',
    ],
  },
  { id: 'grafico', terms: ['gráfico', 'gráfica', 'graphic'] },
  {
    id: 'ilustracion',
    terms: ['ilustración', 'illustration', 'ilustrador', 'illustrator'],
  },
  {
    id: 'animacion',
    terms: ['animación', 'animation', 'motion graphics'],
    related: ['motion design'],
  },
  {
    id: 'marca',
    terms: [
      'marca',
      'brand',
      'branding',
      'identidad de marca',
      'brand identity',
    ],
  },

  // Producción.
  {
    id: 'produccion',
    terms: ['producción', 'production', 'producir', 'productor', 'producer'],
  },
  {
    id: 'audiovisual',
    terms: ['audiovisual', 'video', 'vídeo', 'multimedia'],
    related: [
      'edición de video',
      'video editing',
      'postproducción',
      'post-production',
      'fotografía',
      'photography',
      'audio',
      'animación',
      'Premiere Pro',
      'After Effects',
      'DaVinci Resolve',
      'Final Cut',
      'CapCut',
    ],
  },
  { id: 'edicion', terms: ['edición', 'editing', 'editor'] },
  {
    id: 'fotografia',
    terms: ['fotografía', 'photography', 'fotógrafo', 'photographer'],
  },
  { id: 'contenido', terms: ['contenido', 'contenidos', 'content'] },

  // Educación.
  {
    id: 'educacion',
    terms: ['educación', 'education', 'educativo', 'educativa', 'educational'],
    related: [
      'pedagogía',
      'pedagógico',
      'pedagógica',
      'pedagogy',
      'docencia',
      'teaching',
      'enseñanza',
      'aprendizaje',
      'learning',
      'formación',
      'training',
      'instruccional',
      'instructional',
      'curricular',
      'currículo',
      'curriculum',
      'académico',
      'académica',
      'academic',
      'e-learning',
      'LMS',
    ],
  },
  // Calibrado con el catálogo real: «pedagogía» como equivalente de
  // «educación» traía 208 de 544 skills; ahora es su propia entrada.
  {
    id: 'pedagogia',
    terms: ['pedagogía', 'pedagógico', 'pedagógica', 'pedagogy', 'pedagogical'],
  },
  {
    id: 'docencia',
    terms: [
      'docencia',
      'docente',
      'teaching',
      'teacher',
      'profesor',
      'enseñanza',
      'facilitación',
      'facilitation',
    ],
  },
  { id: 'aprendizaje', terms: ['aprendizaje', 'learning'] },
  {
    id: 'formacion',
    terms: ['formación', 'training', 'capacitación', 'capacitar'],
  },
  { id: 'evaluacion', terms: ['evaluación', 'assessment', 'evaluation'] },
  {
    id: 'virtual',
    terms: [
      'virtual',
      'e-learning',
      'elearning',
      'aprendizaje virtual',
      'online learning',
    ],
    related: ['LMS', 'Moodle'],
  },
  { id: 'academico', terms: ['académico', 'académica', 'academic'] },
  {
    id: 'investigacion',
    terms: ['investigación', 'research', 'investigador', 'researcher'],
  },

  // Gestión.
  { id: 'gestion', terms: ['gestión', 'management'] },
  { id: 'liderazgo', terms: ['liderazgo', 'leadership', 'líder', 'leader'] },
  {
    id: 'proyectos',
    terms: [
      'proyectos',
      'proyecto',
      'project',
      'projects',
      'gestión de proyectos',
      'project management',
    ],
    related: ['PMO', 'Scrum', 'agile', 'ágil', 'Kanban'],
  },
  { id: 'procesos', terms: ['procesos', 'proceso', 'process', 'processes'] },
  {
    id: 'marketing',
    terms: ['marketing', 'mercadeo', 'mercadotecnia'],
    related: [
      'SEO',
      'SEM',
      'growth',
      'redes sociales',
      'social media',
      'campañas',
      'campaigns',
    ],
  },
  { id: 'redes-sociales', terms: ['redes sociales', 'social media'] },
  {
    id: 'comunicacion',
    terms: ['comunicación', 'communication', 'communications'],
  },
  {
    id: 'atencion-cliente',
    terms: [
      'servicio al cliente',
      'atención al cliente',
      'customer service',
      'customer success',
    ],
  },
  {
    id: 'finanzas',
    terms: ['finanzas', 'finance', 'financiero', 'financiera', 'financial'],
    related: ['contabilidad', 'accounting', 'presupuesto', 'budget'],
  },
  { id: 'contabilidad', terms: ['contabilidad', 'accounting', 'contable'] },
  { id: 'presupuesto', terms: ['presupuesto', 'budget', 'presupuestal'] },
  {
    id: 'juridico',
    terms: ['jurídico', 'jurídica', 'legal', 'derecho', 'law'],
  },
  {
    id: 'talento',
    terms: [
      'talento humano',
      'recursos humanos',
      'human resources',
      'RRHH',
      'HR',
    ],
    related: ['selección', 'recruiting', 'nómina', 'payroll'],
  },

  // Siglas que aparecen en los nombres del catálogo real (10-dic-2026) y su
  // significado. Las siglas se deducen solas de una frase de 3+ palabras, pero
  // no al revés: cada sigla con su significado se escribe aquí.
  {
    id: 'bi',
    terms: [
      'BI',
      'business intelligence',
      'inteligencia de negocios',
      'inteligencia empresarial',
    ],
    related: ['Power BI', 'Tableau', 'Looker Studio', 'Qlik'],
  },
  {
    id: 'ml',
    terms: ['ML', 'machine learning', 'aprendizaje automático'],
  },
  {
    id: 'api',
    terms: [
      'API',
      'APIs',
      'interfaz de programación',
      'interfaz de programación de aplicaciones',
    ],
  },
  {
    id: 'etl',
    terms: [
      'ETL',
      'extracción transformación y carga',
      'extract transform load',
    ],
  },
  {
    id: 'kpi',
    terms: [
      'KPI',
      'KPIs',
      'indicadores clave',
      'indicadores clave de desempeño',
      'indicadores de gestión',
      'indicadores de desempeño',
      'key performance indicators',
    ],
  },
  {
    id: 'sla',
    terms: [
      'SLA',
      'ANS',
      'acuerdos de nivel de servicio',
      'acuerdo de nivel de servicio',
      'niveles de servicio',
      'service level agreement',
    ],
  },
  {
    id: 'pqrs',
    terms: [
      'PQRS',
      'PQR',
      'PQRSF',
      'peticiones quejas y reclamos',
      'peticiones quejas reclamos y sugerencias',
      'quejas y reclamos',
    ],
  },
  {
    id: 'niif',
    terms: ['NIIF', 'IFRS', 'normas internacionales de información financiera'],
  },
  {
    id: 'ti',
    terms: [
      'TI',
      'IT',
      'tecnologías de la información',
      'tecnología de la información',
      'information technology',
    ],
  },
  {
    id: 'qa',
    terms: [
      'QA',
      'quality assurance',
      'aseguramiento de calidad',
      'aseguramiento de la calidad',
    ],
  },
  {
    id: 'rse',
    terms: [
      'RSE',
      'RSC',
      'responsabilidad social',
      'responsabilidad social empresarial',
      'responsabilidad social corporativa',
    ],
  },
  { id: 'pei', terms: ['PEI', 'proyecto educativo institucional'] },
  {
    id: 'siee',
    terms: [
      'SIEE',
      'sistema institucional de evaluación',
      'sistema institucional de evaluación de estudiantes',
    ],
  },
  {
    id: 'lms',
    terms: [
      'LMS',
      'learning management system',
      'sistema de gestión del aprendizaje',
      'plataforma de aprendizaje',
      'plataformas de aprendizaje',
    ],
    related: ['Moodle', 'Blackboard'],
  },
  {
    id: 'stem',
    terms: ['STEM', 'STEAM', 'ciencia tecnología ingeniería y matemáticas'],
  },
  {
    id: 'ci-cd',
    terms: [
      'CI',
      'CD',
      'integración continua',
      'despliegue continuo',
      'entrega continua',
      'continuous integration',
      'continuous deployment',
      'continuous delivery',
    ],
  },
  {
    id: 'ats',
    terms: [
      'ATS',
      'applicant tracking system',
      'sistema de seguimiento de candidatos',
    ],
  },
  {
    id: 'lan-wan',
    terms: [
      'LAN',
      'WAN',
      'red de área local',
      'red de área amplia',
      'local area network',
      'wide area network',
    ],
  },
  {
    id: 'sst',
    terms: [
      'SST',
      'SG-SST',
      'seguridad y salud en el trabajo',
      'seguridad y salud ocupacional',
    ],
  },
  {
    id: 'crm',
    // Solo la sigla: como frases del léxico, «gestión de la relación con el
    // cliente» o «customer relationship management» exigirían todas sus
    // palabras en un mismo texto y perderían resultados del catálogo.
    terms: ['CRM'],
    related: ['Salesforce', 'HubSpot', 'Zoho CRM'],
  },
];
