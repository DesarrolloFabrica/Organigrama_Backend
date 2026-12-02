/**
 * Modelo del documento PDF: lo que el servidor entrega a la plantilla.
 *
 * Frontera entre DATOS y DISEÑO:
 * - El servidor (pdf-structure.builder.ts) calcula la estructura completa:
 *   Dirección, Coordinación General, coordinaciones, equipos, sub-equipos e
 *   indicadores. Nada de esto se calcula en el navegador.
 * - La plantilla (servicios/renderizador-pdf/plantilla, ejecutada por
 *   Chromium en el RENDERIZADOR INDEPENDIENTE) solo compone páginas, mide y
 *   pagina. Su forma de datos es la del prototipo aprobado
 *   (`_integracion/prototipo-pdf/js/estructura.js`).
 *
 * Este modelo es la parte `modelo` del contrato interno organigrama-pdf/1.
 * El renderizador lo valida con su propia copia de los tipos
 * (servicios/renderizador-pdf/src/contrato.ts); la prueba
 * pdf-render.contract.spec.ts comprueba que un modelo real del backend la cumple.
 *
 * Sin datos personales innecesarios: solo id interno, nombre, cargo y si tiene
 * fotografía. Ni cédula, ni correos, ni teléfonos.
 */

/** Persona tal como aparece en el documento. */
export type PdfPersona = {
  /** core.person.id; también es la clave de su foto en `fotos`. */
  id: string;
  nombre: string;
  /** Cargo vigente resuelto (overrides incluidos), en el texto de la BD. */
  cargo: string;
  /** El backend envía false; el renderizador lo pone en true al incrustar su foto. */
  foto: boolean;
};

/** Identidad visual de una sección (Dirección, CG, coordinación o anexo). */
export type PdfSeccion = {
  nombre: string;
  corto: string;
  /** Clave de `recursos.iconos` ('' = sin icono: monograma). */
  icono: string;
  /** Color oficial #rrggbb (medido en el icono). */
  color: string;
};

/** Equipo con líder (recursivo: sub-equipos). */
export type PdfEquipo = {
  lider: PdfPersona;
  nombre: string;
  icono: string;
  color: string;
  /** Subordinados directos del líder SIN personas a cargo. */
  miembros: PdfPersona[];
  /** Subordinados directos del líder CON personas a cargo. */
  subequipos: PdfEquipo[];
  /** Personas del equipo completo (líder + toda su estructura), sin repetir. */
  total: number;
  /** 1 = equipo de la coordinación, 2 = sub-equipo, … */
  nivel: number;
  /**
   * Agrupación FUNCIONAL de `miembros` (fase 7.1; solo en las coordinaciones
   * de pdf-functional-groups.config.ts). Partición exacta de los miembros por
   * id: cada miembro está en un solo grupo y no se repite a nadie. No cambia
   * la jerarquía: todos siguen a cargo de `lider`. Ausente = sin agrupación.
   */
  grupos?: PdfGrupoFuncional[];
};

/** Grupo funcional dentro de un equipo (no es un nivel jerárquico). */
export type PdfGrupoFuncional = {
  /** Clave estable dentro del equipo (p. ej. «agrupador-3», «por-confirmar»). */
  clave: string;
  /** Nombre OFICIAL: el del agrupador en la base (core.school.name) o «Por clasificar» / «Clasificación por confirmar». */
  nombre: string;
  /**
   * Denominación visual corta (fase 7.2, pdf-functional-presentation.config.ts).
   * Solo presentación; ausente = se muestra `nombre`.
   */
  nombreVisible?: string;
  tipo: 'funcional' | 'por-confirmar' | 'por-clasificar';
  /** Ids de los miembros del equipo que pertenecen al grupo, en orden de presentación. */
  ids: string[];
  /**
   * Subdivisiones VISUALES por cargo (fase 7.2): partición exacta de `ids`, en
   * el mismo orden. No son equipos ni niveles ni cuentan en los indicadores.
   * Ausente = sin subdivisión (grupos pendientes).
   */
  subgrupos?: PdfSubgrupoCargo[];
};

/** Subdivisión visual de un grupo funcional: personas con cargos afines. */
export type PdfSubgrupoCargo = {
  /** Clave estable dentro del grupo (p. ej. «fullstack», «cargo-27»). */
  clave: string;
  /** Subtítulo visible (configurado o, si el cargo no está configurado, el cargo oficial). */
  nombre: string;
  ids: string[];
};

export type PdfCoordinacion = {
  /** Clave estable de la sección (p. ej. «operacionAcademica»). */
  clave: string;
  seccion: PdfSeccion;
  area: string;
  /** Responsable (cabeza); null si la cabeza no es una persona elegible. */
  responsable: PdfPersona | null;
  /** Subordinados directos del responsable sin personas a cargo. */
  staff: PdfPersona[];
  equipos: PdfEquipo[];
  /** Personas de TODA la estructura (responsable incluido), sin repetir. */
  personas: number;
  /** Equipos con líder en todos los niveles (equipos + sub-equipos). */
  numEquipos: number;
  /** Profundidad de la estructura (responsable = 1). */
  niveles: number;
};

export type PdfDocumentModel = {
  version: string;
  /** Fecha de generación en palabras («1 de diciembre de 2026»). */
  fecha: string;
  /** Fecha corta para el pie («01-dic-2026»). */
  fechaCorta: string;
  /** Personas distintas que aparecen en el documento. */
  total: number;
  /** Profundidad máxima del organigrama desde la raíz. */
  niveles: number;
  /** Equipos con líder de todas las coordinaciones. */
  equiposTotal: number;
  direccion: {
    clave: 'direccion';
    seccion: PdfSeccion;
    responsable: PdfPersona | null;
    personas: number;
  };
  coordinacionGeneral: {
    clave: 'coordinacionGeneral';
    seccion: PdfSeccion;
    responsable: PdfPersona;
    /** Equipo de la Coordinación General (región de Dirección bajo la CG). */
    equipo: PdfPersona[];
    /** Personas de la Dirección que no dependen de la CG ni son la raíz. */
    directosDireccion: PdfPersona[];
    personas: number;
    /**
     * Personas DISTINTAS en todas las coordinaciones: quien tiene jefes en dos
     * coordinaciones aparece en ambas páginas, pero aquí cuenta una vez.
     */
    personasCoordinaciones: number;
  } | null;
  coordinaciones: PdfCoordinacion[];
  /**
   * Personas activas que no cuelgan de la Dirección ni de una coordinación
   * (p. ej. bajo un jefe inactivo). null si no hay ninguna.
   */
  anexo: PdfCoordinacion | null;
  /** Textos explicativos por clave de sección (aprobado = sin sello de borrador). */
  textos: Record<string, { texto: string; aprobado: boolean }>;
};

/** Estadísticas de una generación (para el log y las pruebas; sin datos personales). */
export type PdfGenerationStats = {
  paginas: number;
  bytes: number;
  personas: number;
  fotosIncrustadas: number;
  fotosOmitidas: Record<string, number>;
  msDatos: number;
  msFotos: number;
  msRender: number;
  /** Fotos de Google en mayor resolución (PDF_PHOTO_GOOGLE_VARIANTES; 0 si está desactivado). */
  variantesGoogle: { usadas: number; fallidas: number };
  /** Tiempo total de la llamada al renderizador (envío + render + recepción). */
  msLlamada: number;
  /** Bytes enviados al renderizador (modelo + fotos). */
  bytesEnviados: number;
  /** Textos que no caben en su caja (control de calidad; debería ser 0). */
  avisosMaquetacion: number;
  /** Peticiones de red que intentó el documento y Chromium bloqueó (debería ser 0). */
  solicitudesBloqueadas: number;
  /** Solo QA (PDF_RENDER_DIAGNOSTICO): detalle de avisos; contiene textos, no se registra. */
  avisosDetalle?: Array<{ pagina: number; clase: string; texto: string }>;
};
