/**
 * PRESENTACIÓN de la agrupación funcional del PDF (fase 7.2).
 *
 * Es solo un recurso de lectura del documento. No cambia la clasificación de
 * pdf-functional-groups.config.ts (agrupador oficial `core.school` → id de
 * cargo → por confirmar / por clasificar) ni la jerarquía, y no se guarda en
 * la base de datos.
 *
 * Contiene dos cosas, ambas por ids de CATÁLOGO (nunca nombres ni ids de
 * personas):
 *
 *  1. `denominaciones`: nombre CORTO con el que se muestra cada agrupador
 *     oficial en el PDF. El nombre oficial de la base se conserva en el
 *     modelo (`PdfGrupoFuncional.nombre`); el corto viaja aparte
 *     (`nombreVisible`). Un agrupador sin denominación aquí se muestra con su
 *     nombre oficial.
 *
 *  2. `subdivisiones`: dentro de cada agrupación oficial, las personas con
 *     cargos afines aparecen juntas bajo un subtítulo discreto. Cada
 *     subdivisión reúne uno o varios ids de cargo (`core.role.id`). NO son
 *     equipos, niveles ni unidades oficiales: no tienen líder, no cuentan en
 *     los indicadores y no tienen emblema.
 *     - Orden: el de esta lista.
 *     - Un cargo que no esté en ninguna subdivisión (p. ej. un cargo nuevo)
 *       forma su propia subdivisión con el NOMBRE OFICIAL del cargo, después
 *       de las configuradas. Así una persona nueva nunca requiere cambiar el
 *       código y nunca se le asigna una etiqueta inventada.
 *     - Los grupos «Clasificación por confirmar» y «Por clasificar» no se
 *       subdividen: cada tarjeta ya muestra el cargo oficial.
 *
 * Aprobado por la dirección del proyecto el 2-dic-2026 (fase 7.2). Ver
 * docs/EXPORTADOR-PDF.md §18.
 */

export type PdfSubdivisionCargo = {
  /** Clave estable (minúsculas, números y guiones). */
  clave: string;
  /** Subtítulo visible. */
  nombre: string;
  /** Ids de cargo (`core.role.id`) que reúne. */
  cargos: readonly string[];
};

export type PdfPresentacionFuncional = {
  /** `core.school.id` del agrupador → denominación visible corta. */
  denominaciones: Readonly<Record<string, string>>;
  subdivisiones: readonly PdfSubdivisionCargo[];
};

/** Por clave de coordinación, la misma de PDF_AGRUPACION_FUNCIONAL. */
export const PDF_PRESENTACION_FUNCIONAL: Readonly<
  Record<string, PdfPresentacionFuncional>
> = {
  fabrica: {
    denominaciones: {
      // DESARROLLO
      '1': 'Desarrollo',
      // PRODUCCION AUDIOVISUAL DE CONTENIDO (EDITORES Y PRESENTADORAS)
      '4': 'Producción Audiovisual',
      // DISEÑADORES DE CONTENIDO (ANALISTAS)
      '3': 'Diseño de Contenido',
      // CREACION DE CONTENIDOS ACADEMICOS
      '2': 'Contenidos Académicos',
    },
    subdivisiones: [
      // Desarrollo
      { clave: 'fullstack', nombre: 'Desarrollo fullstack', cargos: ['1'] },
      {
        clave: 'ia',
        nombre: 'Desarrollo de inteligencia artificial',
        cargos: ['46'],
      },
      {
        clave: 'qa',
        nombre: 'Desarrollo QA y automatizaciones',
        // DESARROLLADOR QA AUTOMATIZACION (214) y …AUTOMATIZACIONES (45).
        cargos: ['214', '45'],
      },
      // Producción audiovisual
      { clave: 'edicion', nombre: 'Edición de video', cargos: ['217'] },
      {
        clave: 'realizacion',
        nombre: 'Realización audiovisual',
        cargos: ['76'],
      },
      {
        clave: 'presentacion',
        nombre: 'Presentación de contenido',
        // PRESENTADOR DE CONTENIDO (27) y COORDINADOR FABRICA DE CONTENIDOS - PRESENTADOR… (73).
        cargos: ['27', '73'],
      },
      // Diseño de contenido
      { clave: 'analistas', nombre: 'Analistas de diseño', cargos: ['17'] },
      { clave: 'ux', nombre: 'Diseñadores UX/UI', cargos: ['44'] },
      // Contenidos académicos: los cinco cargos GIF (cada tarjeta conserva su cargo oficial).
      {
        clave: 'gif',
        nombre: 'Perfiles GIF',
        cargos: ['69', '71', '72', '74', '215'],
      },
    ],
  },
};
