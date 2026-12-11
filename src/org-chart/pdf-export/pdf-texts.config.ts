/**
 * Textos explicativos del PDF, separados del código de diseño.
 *
 * Origen: primera propuesta del prototipo aprobado (30-nov-2026,
 * `_integracion/prototipo-pdf/TEXTOS-BORRADOR.md`).
 *
 * `aprobado: false` → el documento muestra la marca «Borrador · por validar»
 * junto al texto. Cuando la institución apruebe un texto, se reemplaza aquí y
 * se cambia a `true` (no hay que tocar la plantilla).
 *
 * Criterio de redacción: solo se afirma lo que se desprende de la estructura
 * o de los nombres oficiales (área, cargo y equipos); nada de funciones,
 * metas o procesos no documentados. Las cifras nunca van en el texto: las
 * ponen los indicadores, que se calculan de los datos.
 *
 * Clave = clave de sección (ver pdf-sections.config.ts). Una coordinación sin
 * texto configurado muestra «Descripción pendiente de redactar y validar.»
 */
export type PdfTextoConfigurado = {
  texto: string;
  aprobado: boolean;
  /** De dónde sale cada afirmación (documentación; no se imprime). */
  base: string;
};

export const PDF_TEXTOS: Readonly<Record<string, PdfTextoConfigurado>> = {
  direccion: {
    texto:
      'Dirección que encabeza la estructura de Operaciones y articula, a través de la Coordinación General, el trabajo de sus coordinaciones y equipos.',
    aprobado: true,
    base: 'Texto de la fase 8B (3-dic-2026), aprobado por el responsable del proyecto el 4-dic-2026 (fase 8E.2) para esta versión del documento.',
  },
  coordinacionGeneral: {
    texto:
      'Coordinación que articula el trabajo de las diferentes áreas de Operaciones y su relación con la Dirección General, con el apoyo de un equipo de analistas operativos.',
    aprobado: true,
    base: 'Texto de la fase 8B (3-dic-2026), aprobado por el responsable del proyecto el 4-dic-2026 (fase 8E.2) para esta versión del documento.',
  },
  b2b: {
    texto:
      'Coordinación orientada a la gestión de vinculaciones con organizaciones dentro del modelo B2B de la Dirección de Operaciones.',
    aprobado: true,
    base: 'Texto de la fase 8B (3-dic-2026), aprobado por el responsable del proyecto el 4-dic-2026 (fase 8E.2) para esta versión del documento.',
  },
  especializaciones: {
    texto:
      'Coordinación responsable de la operación de los programas de especialización, con un equipo de innovación y transformación educativa.',
    aprobado: true,
    base: 'Texto de la fase 8B (3-dic-2026), aprobado por el responsable del proyecto el 4-dic-2026 (fase 8E.2) para esta versión del documento.',
  },
  fabrica: {
    texto:
      'Coordinación orientada a la producción de contenidos y al desarrollo de soluciones digitales, integrando capacidades de diseño, creación de contenidos académicos, producción audiovisual y desarrollo de software.',
    aprobado: true,
    base: 'Texto de la fase 8B (3-dic-2026), aprobado por el responsable del proyecto el 4-dic-2026 (fase 8E.2) para esta versión del documento.',
  },
  homologaciones: {
    texto:
      'Coordinación encargada del servicio de homologaciones, con perfiles de apoyo al servicio y a la gestión académica.',
    aprobado: true,
    base: 'Texto de la fase 8B (3-dic-2026), aprobado por el responsable del proyecto el 4-dic-2026 (fase 8E.2) para esta versión del documento.',
  },
  operacionAcademica: {
    texto:
      'Coordinación responsable de la operación académica de las escuelas, integrada por coordinadores y equipos de innovación y transformación educativa.',
    aprobado: true,
    base: 'Texto de la fase 8B (3-dic-2026), aprobado por el responsable del proyecto el 4-dic-2026 (fase 8E.2) para esta versión del documento.',
  },
  practicas: {
    texto:
      'Coordinación responsable de la gestión de prácticas, integrada por perfiles de facilitación, gestión administrativa, apoyo laboral y psicología organizacional.',
    aprobado: true,
    base: 'Texto de la fase 8B (3-dic-2026), aprobado por el responsable del proyecto el 4-dic-2026 (fase 8E.2) para esta versión del documento.',
  },
  proyeccionSocial: {
    texto:
      'Coordinación orientada a la proyección social de la institución, con capacidades de innovación social, gestión de alianzas y relacionamiento.',
    aprobado: true,
    base: 'Texto de la fase 8B (3-dic-2026), aprobado por el responsable del proyecto el 4-dic-2026 (fase 8E.2) para esta versión del documento.',
  },
  saberPro: {
    texto:
      'Coordinación orientada a los procesos relacionados con las pruebas Saber Pro, con profesionales especializados en competencias, evaluación pedagógica y análisis de resultados.',
    aprobado: true,
    base: 'Texto de la fase 8B (3-dic-2026), aprobado por el responsable del proyecto el 4-dic-2026 (fase 8E.2) para esta versión del documento.',
  },
  anexo: {
    texto:
      'Personas activas de la versión vigente del organigrama que no dependen de la Dirección ni de una coordinación, por ejemplo porque su jefe registrado está inactivo. Se incluyen para que el documento esté completo.',
    aprobado: false,
    base: 'Regla del exportador: personas sin pestaña de coordinación en el Excel.',
  },
};

/**
 * Textos del PDF «Docentes por líder» (11-dic-2026). Aprobados por el
 * responsable del proyecto el 11-dic-2026 (sin marca «Borrador»).
 */
export const PDF_TEXTOS_DOCENTES: Readonly<Record<string, PdfTextoConfigurado>> = {
  docentesPortada: {
    texto:
      'Líderes y los docentes que dependen directamente de cada uno en la versión vigente del organigrama, con el cargo según su tipo de contrato.',
    aprobado: true,
    base: 'Decisiones del 11-dic-2026: un documento, solo docentes directos, cargo del contrato (jornada y modalidad).',
  },
  docentesSinLider: {
    texto:
      'Docentes activos que no dependen de ningún líder en la versión vigente del organigrama.',
    aprobado: true,
    base: 'Regla del exportador: docentes activos sin jefe efectivo en la versión vigente (incluye los que no están en el mapa).',
  },
};

export const PDF_TEXTO_PENDIENTE =
  'Descripción pendiente de redactar y validar.';
