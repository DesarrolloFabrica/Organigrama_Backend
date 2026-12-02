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
      'Encabeza la estructura de Operaciones. De ella depende la Coordinación General, que articula las coordinaciones de la dirección y sus equipos. Este documento presenta su organización vigente y las personas que la integran.',
    aprobado: false,
    base: 'Posición raíz del organigrama.',
  },
  coordinacionGeneral: {
    texto:
      'Enlace entre la Dirección General y las coordinaciones de Operaciones. Reúne en un solo punto la articulación de los equipos y cuenta con un equipo directo de apoyo a la gestión operativa.',
    aprobado: false,
    base: 'Depende de la Dirección; de ella cuelgan las cabezas de coordinación.',
  },
  b2b: {
    texto:
      'Coordinación orientada a la atención de clientes institucionales y empresariales (modelo B2B, de organización a organización) dentro de la Dirección de Operaciones.',
    aprobado: false,
    base: 'Sigla del área y cargo «Supervisor B2B». El alcance real debe confirmarse.',
  },
  especializaciones: {
    texto:
      'Coordinación a cargo de la operación de los programas de especialización dentro de la Dirección de Operaciones.',
    aprobado: false,
    base: 'Nombre del área y cargo del responsable.',
  },
  fabrica: {
    texto:
      'Coordinación de la fábrica de contenidos y del desarrollo. Agrupa equipos especializados de desarrollo, análisis de contenido, marketing y producción.',
    aprobado: false,
    base: 'Cargo «Coordinador de Fábrica de Contenido y Desarrollo» e iconos de equipos del frontend. Falta confirmar el significado de GIF.',
  },
  homologaciones: {
    texto:
      'Coordinación del servicio de homologaciones. Organiza su trabajo en equipos de homologaciones externas y de transferencias internas.',
    aprobado: false,
    base: 'Nombre del área, cargo «Líder de Servicio» e iconos de equipos del frontend.',
  },
  operacionAcademica: {
    texto:
      'Coordinación de la operación académica de las escuelas. Cada escuela cuenta con un líder y un equipo propio; la coordinación dispone además de un equipo directo de análisis operativo.',
    aprobado: false,
    base: 'Nombre del área, cargo del responsable y escuelas que cuelgan de ella.',
  },
  practicas: {
    texto:
      'Coordinación de Desarrollo Profesional, responsable del área de Prácticas dentro de la Dirección de Operaciones.',
    aprobado: false,
    base: 'Área «PRACTICAS» y cargo «Coordinador Desarrollo Profesional». Falta decidir el nombre visible.',
  },
  proyeccionSocial: {
    texto:
      'Coordinación de Proyección Social dentro de la Dirección de Operaciones.',
    aprobado: false,
    base: 'Solo el nombre del área. Falta la descripción de su alcance.',
  },
  saberPro: {
    texto:
      'Coordinación encargada de los asuntos relacionados con las pruebas Saber Pro dentro de la Dirección de Operaciones.',
    aprobado: false,
    base: 'Área «SABER PRO» y cargo «Coordinador Pruebas Saber».',
  },
  anexo: {
    texto:
      'Personas activas de la versión vigente del organigrama que no dependen de la Dirección ni de una coordinación, por ejemplo porque su jefe registrado está inactivo. Se incluyen para que el documento esté completo.',
    aprobado: false,
    base: 'Regla del exportador: personas sin pestaña de coordinación en el Excel.',
  },
};

export const PDF_TEXTO_PENDIENTE =
  'Descripción pendiente de redactar y validar.';
