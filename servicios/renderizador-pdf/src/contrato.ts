/**
 * Contrato interno backend → renderizador, versión `organigrama-pdf/1`.
 *
 * POST /v1/render · multipart/form-data:
 *   - parte `solicitud` (application/json):
 *       { "contrato": "organigrama-pdf/1",
 *         "modelo": <PdfDocumentModel>,          // estructura ya calculada por el backend
 *         "fotos": { "<personId>": { "grande": bool } } }   // qué fotos vienen y su uso
 *   - una parte binaria `foto` por persona, con nombre de archivo = personId
 *     (bytes originales de la imagen, ya validados por el backend).
 * Respuesta 200: application/pdf (+ cabeceras X-Pdf-*: páginas, fotos, avisos, tiempos).
 * Errores: application/json { codigo, mensaje, solicitud } con el estado HTTP.
 *
 * Por qué modelo estructurado y no HTML preparado:
 *  - El renderizador acepta DATOS validados contra este esquema, no marcado
 *    arbitrario: menor superficie de ataque (nada de HTML/JS/URL ajenos).
 *  - La plantilla (fuentes, iconos, ~1,6 MB) vive en el renderizador: no viaja
 *    en cada solicitud; el backend envía ~100 KB de modelo + las fotos.
 *  - Las fotos viajan en BINARIO (multipart): sin base64 en el backend (menos
 *    CPU y memoria en su event loop) y se decodifican en el renderizador, el
 *    proceso aislado (las imágenes de terceros son la entrada más riesgosa).
 *  - Los textos institucionales son parte del modelo (configuración del
 *    backend): cambiarlos no toca el renderizador.
 *
 * Este archivo es la ÚNICA definición del contrato del lado del renderizador;
 * el backend lo verifica con una prueba de contrato (pdf-render.contrato.spec.ts)
 * que valida un modelo real con esta misma función.
 */

export const CONTRATO = 'organigrama-pdf/1';

export type PdfPersona = { id: string; nombre: string; cargo: string; foto: boolean };
export type PdfSeccion = { nombre: string; corto: string; icono: string; color: string };
export type PdfEquipo = {
  lider: PdfPersona;
  nombre: string;
  icono: string;
  color: string;
  miembros: PdfPersona[];
  subequipos: PdfEquipo[];
  total: number;
  nivel: number;
  /**
   * Agrupación FUNCIONAL de `miembros` (extensión compatible de
   * organigrama-pdf/1, fase 7.1). Partición exacta por id: no es un nivel
   * jerárquico ni crea líderes. Ausente = sin agrupación.
   */
  grupos?: PdfGrupoFuncional[];
};
export type PdfGrupoFuncional = {
  clave: string;
  /** Nombre oficial (agrupador de la base). */
  nombre: string;
  /** Denominación visual corta (fase 7.2); ausente = se muestra `nombre`. */
  nombreVisible?: string;
  tipo: 'funcional' | 'por-confirmar' | 'por-clasificar';
  ids: string[];
  /** Subdivisiones VISUALES por cargo (fase 7.2): partición de `ids` en el mismo orden. */
  subgrupos?: Array<{ clave: string; nombre: string; ids: string[] }>;
};
export type PdfCoordinacion = {
  clave: string;
  seccion: PdfSeccion;
  area: string;
  responsable: PdfPersona | null;
  staff: PdfPersona[];
  equipos: PdfEquipo[];
  personas: number;
  numEquipos: number;
  niveles: number;
};
export type PdfDocumentModel = {
  version: string;
  fecha: string;
  fechaCorta: string;
  total: number;
  niveles: number;
  equiposTotal: number;
  direccion: { clave: 'direccion'; seccion: PdfSeccion; responsable: PdfPersona | null; personas: number };
  coordinacionGeneral: {
    clave: 'coordinacionGeneral';
    seccion: PdfSeccion;
    responsable: PdfPersona;
    equipo: PdfPersona[];
    directosDireccion: PdfPersona[];
    personas: number;
    personasCoordinaciones: number;
  } | null;
  coordinaciones: PdfCoordinacion[];
  anexo: PdfCoordinacion | null;
  textos: Record<string, { texto: string; aprobado: boolean }>;
};
/**
 * Contrato `organigrama-pdf-docentes/1` (11-dic-2026): docentes por líder.
 *
 * Documento propio (portada, índice de líderes y listas), no una variante del
 * organigrama. Por decisión institucional los docentes NO llevan foto: el
 * contrato no admite fotos (`fotos` debe ser {} y no se aceptan partes `foto`).
 * Cada docente: nombre y cargo (derivado del contrato por el backend).
 */
export const CONTRATO_DOCENTES = 'organigrama-pdf-docentes/1';

export type PdfDocente = { id: string; nombre: string; cargo: string };
export type PdfLiderDocentes = {
  id: string;
  nombre: string;
  cargo: string;
  /** Escuela o área del líder (agrupa el índice); '' si no se conoce. */
  grupo: string;
  /** Clave de su coordinación en `modelo.coordinaciones` ('' = fuera de las coordinaciones). */
  coordinacion: string;
  /**
   * Clave de su subcoordinación en `modelo.subcoordinaciones` ('' = ninguna):
   * equipo con identidad propia dentro de su coordinación (escuelas de
   * Operación Académica). Debe pertenecer a la coordinación del líder.
   */
  subcoordinacion: string;
  /** El líder está inactivo en Orbit pero sus docentes aún cuelgan de él. */
  inactivo: boolean;
  docentes: PdfDocente[];
};
export type PdfDocentesModel = {
  tipo: 'docentes';
  version: string;
  fecha: string;
  fechaCorta: string;
  /** Docentes distintos del documento (uno con dos líderes cuenta una vez). */
  totalDocentes: number;
  /** Identidad de las coordinaciones de los líderes (marca de agua y acentos). */
  coordinaciones: Array<{ clave: string; seccion: PdfSeccion }>;
  /** Identidad de las subcoordinaciones (icono y color propios dentro de una coordinación). */
  subcoordinaciones: Array<{ clave: string; coordinacion: string; seccion: PdfSeccion }>;
  lideres: PdfLiderDocentes[];
  /** Docentes sin líder en la versión vigente. */
  sinLider: PdfDocente[];
  textos: Record<string, { texto: string; aprobado: boolean }>;
};

export type SolicitudRender =
  | { contrato: typeof CONTRATO; modelo: PdfDocumentModel; fotos: Record<string, { grande: boolean }> }
  | { contrato: typeof CONTRATO_DOCENTES; modelo: PdfDocentesModel; fotos: Record<string, never> };

/** Modelo que acepta el motor (organigrama o docentes). */
export type ModeloPdf = PdfDocumentModel | PdfDocentesModel;
export const esModeloDocentes = (m: ModeloPdf): m is PdfDocentesModel =>
  (m as PdfDocentesModel).tipo === 'docentes';

export const LIMITES_DOCENTES = {
  lideres: 1000,
  /** Ubicaciones (un docente con dos líderes aparece dos veces). */
  ubicaciones: 6000,
};

export const LIMITES_MODELO = {
  personas: 5000,
  coordinaciones: 80,
  profundidadEquipos: 12,
  grupos: 40,
  subgrupos: 40,
  texto: 2000,
  nombre: 200,
  cargo: 300,
  corto: 120,
  textos: 200,
};

export class ErrorContrato extends Error {
  constructor(readonly ruta: string, motivo: string) {
    super(`${ruta}: ${motivo}`);
  }
}

const ID = /^[0-9]{1,15}$/;
const COLOR = /^(#[0-9a-fA-F]{6})?$/;
const CLAVE = /^[A-Za-z0-9-]{1,80}$/;

/**
 * Valida la parte `solicitud`. `iconos` = claves de icono de la plantilla
 * (lista blanca). Devuelve la solicitud tipada o lanza ErrorContrato.
 * Además cuenta las personas distintas (límite de tamaño).
 */
const TIPOS_GRUPO = new Set(['funcional', 'por-confirmar', 'por-clasificar']);

export function validarSolicitud(dato: unknown, iconos: ReadonlySet<string>): SolicitudRender {
  const personas = new Set<string>();
  const obj = (v: unknown, r: string): Record<string, unknown> => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ErrorContrato(r, 'se esperaba un objeto');
    return v as Record<string, unknown>;
  };
  const txt = (v: unknown, r: string, max: number, patron?: RegExp): string => {
    if (typeof v !== 'string') throw new ErrorContrato(r, 'se esperaba texto');
    if (v.length > max) throw new ErrorContrato(r, `texto de más de ${max} caracteres`);
    if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(v)) throw new ErrorContrato(r, 'caracteres de control');
    if (patron && !patron.test(v)) throw new ErrorContrato(r, 'formato no admitido');
    return v;
  };
  const ent = (v: unknown, r: string, max = 1_000_000): number => {
    if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > max) throw new ErrorContrato(r, 'entero fuera de rango');
    return v as number;
  };
  const bool = (v: unknown, r: string): boolean => {
    if (typeof v !== 'boolean') throw new ErrorContrato(r, 'se esperaba booleano');
    return v;
  };
  const arr = (v: unknown, r: string, max: number): unknown[] => {
    if (!Array.isArray(v)) throw new ErrorContrato(r, 'se esperaba una lista');
    if (v.length > max) throw new ErrorContrato(r, `más de ${max} elementos`);
    return v;
  };
  const icono = (v: unknown, r: string) => {
    const s = txt(v, r, 80);
    if (s && !iconos.has(s)) throw new ErrorContrato(r, 'icono desconocido');
  };
  const persona = (v: unknown, r: string) => {
    const p = obj(v, r);
    personas.add(txt(p.id, `${r}.id`, 15, ID));
    if (personas.size > LIMITES_MODELO.personas) throw new ErrorContrato(r, 'demasiadas personas');
    txt(p.nombre, `${r}.nombre`, LIMITES_MODELO.nombre);
    txt(p.cargo, `${r}.cargo`, LIMITES_MODELO.cargo);
    bool(p.foto, `${r}.foto`);
  };
  const personaONulo = (v: unknown, r: string) => (v === null ? null : persona(v, r));
  const seccion = (v: unknown, r: string) => {
    const s = obj(v, r);
    txt(s.nombre, `${r}.nombre`, LIMITES_MODELO.corto);
    txt(s.corto, `${r}.corto`, LIMITES_MODELO.corto);
    icono(s.icono, `${r}.icono`);
    txt(s.color, `${r}.color`, 7, COLOR);
  };
  /**
   * Grupos funcionales: deben ser una PARTICIÓN EXACTA de los miembros del
   * equipo (cada miembro en un grupo, nadie repetido, nadie ajeno).
   */
  /**
   * Subdivisiones visuales de un grupo (fase 7.2): PARTICIÓN EXACTA de los ids
   * del grupo y en el MISMO orden (la plantilla las dibuja consecutivas).
   */
  const subgrupos = (v: unknown, idsGrupo: string[], r: string) => {
    const lista = arr(v, r, LIMITES_MODELO.subgrupos);
    const claves = new Set<string>();
    const orden: string[] = [];
    lista.forEach((x, i) => {
      const sg = obj(x, `${r}[${i}]`);
      const clave = txt(sg.clave, `${r}[${i}].clave`, 80, CLAVE);
      if (claves.has(clave)) throw new ErrorContrato(`${r}[${i}].clave`, 'clave repetida');
      claves.add(clave);
      txt(sg.nombre, `${r}[${i}].nombre`, LIMITES_MODELO.corto);
      const ids = arr(sg.ids, `${r}[${i}].ids`, LIMITES_MODELO.personas);
      if (!ids.length) throw new ErrorContrato(`${r}[${i}].ids`, 'subdivisión vacía');
      ids.forEach((id, j) => orden.push(txt(id, `${r}[${i}].ids[${j}]`, 15, ID)));
    });
    if (orden.length !== idsGrupo.length || orden.some((id, k) => id !== idsGrupo[k])) {
      throw new ErrorContrato(r, 'las subdivisiones no son una partición ordenada del grupo');
    }
  };
  const grupos = (v: unknown, miembros: Array<{ id: string }>, r: string) => {
    const lista = arr(v, r, LIMITES_MODELO.grupos);
    const esperados = new Set(miembros.map((m) => m.id));
    const vistos = new Set<string>();
    const claves = new Set<string>();
    lista.forEach((x, i) => {
      const g = obj(x, `${r}[${i}]`);
      const clave = txt(g.clave, `${r}[${i}].clave`, 80, CLAVE);
      if (claves.has(clave)) throw new ErrorContrato(`${r}[${i}].clave`, 'clave repetida');
      claves.add(clave);
      txt(g.nombre, `${r}[${i}].nombre`, LIMITES_MODELO.corto * 2);
      if (g.nombreVisible !== undefined) txt(g.nombreVisible, `${r}[${i}].nombreVisible`, LIMITES_MODELO.corto);
      if (!TIPOS_GRUPO.has(g.tipo as string)) throw new ErrorContrato(`${r}[${i}].tipo`, 'tipo no admitido');
      const ids = arr(g.ids, `${r}[${i}].ids`, LIMITES_MODELO.personas);
      if (!ids.length) throw new ErrorContrato(`${r}[${i}].ids`, 'grupo vacío');
      ids.forEach((id, j) => {
        const s = txt(id, `${r}[${i}].ids[${j}]`, 15, ID);
        if (!esperados.has(s)) throw new ErrorContrato(`${r}[${i}].ids[${j}]`, 'no es miembro del equipo');
        if (vistos.has(s)) throw new ErrorContrato(`${r}[${i}].ids[${j}]`, 'persona repetida en grupos');
        vistos.add(s);
      });
      if (g.subgrupos !== undefined) subgrupos(g.subgrupos, ids as string[], `${r}[${i}].subgrupos`);
    });
    if (vistos.size !== esperados.size) throw new ErrorContrato(r, 'los grupos no incluyen a todos los miembros');
  };
  const equipo = (v: unknown, r: string, prof: number) => {
    if (prof > LIMITES_MODELO.profundidadEquipos) throw new ErrorContrato(r, 'equipos demasiado anidados');
    const e = obj(v, r);
    persona(e.lider, `${r}.lider`);
    txt(e.nombre, `${r}.nombre`, LIMITES_MODELO.corto * 2);
    icono(e.icono, `${r}.icono`);
    txt(e.color, `${r}.color`, 7, COLOR);
    arr(e.miembros, `${r}.miembros`, LIMITES_MODELO.personas).forEach((m, i) => persona(m, `${r}.miembros[${i}]`));
    arr(e.subequipos, `${r}.subequipos`, LIMITES_MODELO.personas).forEach((s, i) => equipo(s, `${r}.subequipos[${i}]`, prof + 1));
    if (e.grupos !== undefined) grupos(e.grupos, e.miembros as Array<{ id: string }>, `${r}.grupos`);
    ent(e.total, `${r}.total`);
    ent(e.nivel, `${r}.nivel`, 50);
  };
  const coordinacion = (v: unknown, r: string) => {
    const c = obj(v, r);
    txt(c.clave, `${r}.clave`, 80, CLAVE);
    seccion(c.seccion, `${r}.seccion`);
    txt(c.area, `${r}.area`, LIMITES_MODELO.corto * 2);
    personaONulo(c.responsable, `${r}.responsable`);
    arr(c.staff, `${r}.staff`, LIMITES_MODELO.personas).forEach((p, i) => persona(p, `${r}.staff[${i}]`));
    arr(c.equipos, `${r}.equipos`, LIMITES_MODELO.personas).forEach((e, i) => equipo(e, `${r}.equipos[${i}]`, 1));
    ent(c.personas, `${r}.personas`);
    ent(c.numEquipos, `${r}.numEquipos`);
    ent(c.niveles, `${r}.niveles`, 100);
  };

  const textosDe = (v: unknown, r: string) => {
    const textos = obj(v, r);
    const claves = Object.keys(textos);
    if (claves.length > LIMITES_MODELO.textos) throw new ErrorContrato(r, 'demasiados textos');
    for (const k of claves) {
      txt(k, `${r}[${k}]`, 80, CLAVE);
      const t = obj(textos[k], `${r}.${k}`);
      txt(t.texto, `${r}.${k}.texto`, LIMITES_MODELO.texto);
      bool(t.aprobado, `${r}.${k}.aprobado`);
    }
  };

  /** organigrama-pdf-docentes/1: sin fotos; cada docente con id, nombre y cargo. */
  const validarDocentes = (s: Record<string, unknown>): SolicitudRender => {
    const m = obj(s.modelo, 'modelo');
    if (m.tipo !== 'docentes') throw new ErrorContrato('modelo.tipo', 'se esperaba «docentes»');
    txt(m.version, 'modelo.version', LIMITES_MODELO.corto * 2);
    txt(m.fecha, 'modelo.fecha', 60);
    txt(m.fechaCorta, 'modelo.fechaCorta', 30);
    const total = ent(m.totalDocentes, 'modelo.totalDocentes');
    let ubicaciones = 0;
    const distintos = new Set<string>();
    const docente = (v: unknown, r: string) => {
      const d = obj(v, r);
      distintos.add(txt(d.id, `${r}.id`, 15, ID));
      txt(d.nombre, `${r}.nombre`, LIMITES_MODELO.nombre);
      txt(d.cargo, `${r}.cargo`, LIMITES_MODELO.cargo);
      ubicaciones += 1;
      if (ubicaciones > LIMITES_DOCENTES.ubicaciones) throw new ErrorContrato(r, 'demasiados docentes');
    };
    const coordinaciones = new Set<string>();
    arr(m.coordinaciones, 'modelo.coordinaciones', LIMITES_MODELO.coordinaciones).forEach((v, i) => {
      const r = `modelo.coordinaciones[${i}]`;
      const c = obj(v, r);
      const clave = txt(c.clave, `${r}.clave`, 80, CLAVE);
      if (coordinaciones.has(clave)) throw new ErrorContrato(`${r}.clave`, 'coordinación repetida');
      coordinaciones.add(clave);
      seccion(c.seccion, `${r}.seccion`);
    });
    const subcoordinaciones = new Map<string, string>();
    arr(m.subcoordinaciones, 'modelo.subcoordinaciones', LIMITES_MODELO.coordinaciones).forEach((v, i) => {
      const r = `modelo.subcoordinaciones[${i}]`;
      const c = obj(v, r);
      const clave = txt(c.clave, `${r}.clave`, 80, CLAVE);
      if (subcoordinaciones.has(clave) || coordinaciones.has(clave)) throw new ErrorContrato(`${r}.clave`, 'subcoordinación repetida');
      const coord = txt(c.coordinacion, `${r}.coordinacion`, 80, CLAVE);
      if (!coordinaciones.has(coord)) throw new ErrorContrato(`${r}.coordinacion`, 'coordinación no declarada');
      subcoordinaciones.set(clave, coord);
      seccion(c.seccion, `${r}.seccion`);
    });
    const lideres = new Set<string>();
    arr(m.lideres, 'modelo.lideres', LIMITES_DOCENTES.lideres).forEach((v, i) => {
      const r = `modelo.lideres[${i}]`;
      const l = obj(v, r);
      const id = txt(l.id, `${r}.id`, 15, ID);
      if (lideres.has(id)) throw new ErrorContrato(`${r}.id`, 'líder repetido');
      lideres.add(id);
      txt(l.nombre, `${r}.nombre`, LIMITES_MODELO.nombre);
      txt(l.cargo, `${r}.cargo`, LIMITES_MODELO.cargo);
      txt(l.grupo, `${r}.grupo`, LIMITES_MODELO.corto * 2);
      const coord = txt(l.coordinacion, `${r}.coordinacion`, 80);
      if (coord && !coordinaciones.has(coord)) throw new ErrorContrato(`${r}.coordinacion`, 'coordinación no declarada');
      const sub = txt(l.subcoordinacion, `${r}.subcoordinacion`, 80);
      if (sub && !subcoordinaciones.has(sub)) throw new ErrorContrato(`${r}.subcoordinacion`, 'subcoordinación no declarada');
      if (sub && subcoordinaciones.get(sub) !== coord) throw new ErrorContrato(`${r}.subcoordinacion`, 'no pertenece a la coordinación del líder');
      bool(l.inactivo, `${r}.inactivo`);
      const lista = arr(l.docentes, `${r}.docentes`, LIMITES_DOCENTES.ubicaciones);
      if (!lista.length) throw new ErrorContrato(`${r}.docentes`, 'líder sin docentes');
      const propios = new Set<string>();
      lista.forEach((d, j) => {
        docente(d, `${r}.docentes[${j}]`);
        const did = (d as { id: string }).id;
        if (propios.has(did)) throw new ErrorContrato(`${r}.docentes[${j}].id`, 'docente repetido en el mismo líder');
        propios.add(did);
      });
    });
    const sinLider = new Set<string>();
    arr(m.sinLider, 'modelo.sinLider', LIMITES_DOCENTES.ubicaciones).forEach((d, i) => {
      docente(d, `modelo.sinLider[${i}]`);
      const did = (d as { id: string }).id;
      if (sinLider.has(did)) throw new ErrorContrato(`modelo.sinLider[${i}].id`, 'docente repetido');
      sinLider.add(did);
    });
    if (total !== distintos.size) throw new ErrorContrato('modelo.totalDocentes', 'no coincide con los docentes del documento');
    textosDe(m.textos, 'modelo.textos');
    const f = obj(s.fotos, 'fotos');
    if (Object.keys(f).length) throw new ErrorContrato('fotos', 'el documento de docentes no admite fotos');
    return s as unknown as SolicitudRender;
  };

  const s = obj(dato, 'solicitud');
  if (s.contrato === CONTRATO_DOCENTES) return validarDocentes(s);
  if (s.contrato !== CONTRATO) throw new ErrorContrato('solicitud.contrato', `se esperaba ${CONTRATO} o ${CONTRATO_DOCENTES}`);
  const m = obj(s.modelo, 'modelo');
  txt(m.version, 'modelo.version', LIMITES_MODELO.corto * 2);
  txt(m.fecha, 'modelo.fecha', 60);
  txt(m.fechaCorta, 'modelo.fechaCorta', 30);
  ent(m.total, 'modelo.total');
  ent(m.niveles, 'modelo.niveles', 100);
  ent(m.equiposTotal, 'modelo.equiposTotal');
  const d = obj(m.direccion, 'modelo.direccion');
  if (d.clave !== 'direccion') throw new ErrorContrato('modelo.direccion.clave', 'se esperaba «direccion»');
  seccion(d.seccion, 'modelo.direccion.seccion');
  personaONulo(d.responsable, 'modelo.direccion.responsable');
  ent(d.personas, 'modelo.direccion.personas');
  if (m.coordinacionGeneral !== null) {
    const cg = obj(m.coordinacionGeneral, 'modelo.coordinacionGeneral');
    if (cg.clave !== 'coordinacionGeneral') throw new ErrorContrato('modelo.coordinacionGeneral.clave', 'clave inválida');
    seccion(cg.seccion, 'modelo.coordinacionGeneral.seccion');
    persona(cg.responsable, 'modelo.coordinacionGeneral.responsable');
    arr(cg.equipo, 'modelo.coordinacionGeneral.equipo', LIMITES_MODELO.personas).forEach((p, i) => persona(p, `modelo.coordinacionGeneral.equipo[${i}]`));
    arr(cg.directosDireccion, 'modelo.coordinacionGeneral.directosDireccion', LIMITES_MODELO.personas).forEach((p, i) =>
      persona(p, `modelo.coordinacionGeneral.directosDireccion[${i}]`),
    );
    ent(cg.personas, 'modelo.coordinacionGeneral.personas');
    ent(cg.personasCoordinaciones, 'modelo.coordinacionGeneral.personasCoordinaciones');
  }
  arr(m.coordinaciones, 'modelo.coordinaciones', LIMITES_MODELO.coordinaciones).forEach((c, i) => coordinacion(c, `modelo.coordinaciones[${i}]`));
  if (m.anexo !== null) coordinacion(m.anexo, 'modelo.anexo');
  const textos = obj(m.textos, 'modelo.textos');
  const claves = Object.keys(textos);
  if (claves.length > LIMITES_MODELO.textos) throw new ErrorContrato('modelo.textos', 'demasiados textos');
  for (const k of claves) {
    txt(k, `modelo.textos[${k}]`, 80, CLAVE);
    const t = obj(textos[k], `modelo.textos.${k}`);
    txt(t.texto, `modelo.textos.${k}.texto`, LIMITES_MODELO.texto);
    bool(t.aprobado, `modelo.textos.${k}.aprobado`);
  }

  const f = obj(s.fotos, 'fotos');
  for (const [id, v] of Object.entries(f)) {
    if (!ID.test(id)) throw new ErrorContrato(`fotos[${id.slice(0, 20)}]`, 'id inválido');
    if (!personas.has(id)) throw new ErrorContrato(`fotos[${id}]`, 'foto de una persona que no está en el modelo');
    bool(obj(v, `fotos[${id}]`).grande, `fotos[${id}].grande`);
  }
  return s as unknown as SolicitudRender;
}

/** Tipo real de la imagen por su firma (no por la cabecera declarada). */
export function tipoImagen(b: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif' | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (b.length >= 6 && /^GIF8[79]a$/.test(b.toString('ascii', 0, 6))) return 'image/gif';
  return null;
}

/**
 * Dimensiones declaradas en la CABECERA de la imagen, leídas sin decodificar
 * (JPEG SOFn, PNG IHDR, WebP VP8/VP8L/VP8X, GIF). null si no se pueden leer:
 * la imagen se rechaza (protección ante imágenes enormes o malformadas).
 */
export function dimensiones(b: Buffer): { ancho: number; alto: number } | null {
  try {
    if (b[0] === 0xff && b[1] === 0xd8) {
      let o = 2;
      while (o + 9 < b.length) {
        if (b[o] !== 0xff) return null;
        const marca = b[o + 1];
        if (marca === 0xd8 || (marca >= 0xd0 && marca <= 0xd7) || marca === 0x01) {
          o += 2;
          continue;
        }
        const largo = b.readUInt16BE(o + 2);
        if (marca >= 0xc0 && marca <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marca)) {
          return { alto: b.readUInt16BE(o + 5), ancho: b.readUInt16BE(o + 7) };
        }
        if (largo < 2) return null;
        o += 2 + largo;
      }
      return null;
    }
    if (tipoImagen(b) === 'image/png') return { ancho: b.readUInt32BE(16), alto: b.readUInt32BE(20) };
    if (tipoImagen(b) === 'image/webp') {
      const f = b.toString('ascii', 12, 16);
      if (f === 'VP8X') return { ancho: 1 + b.readUIntLE(24, 3), alto: 1 + b.readUIntLE(27, 3) };
      if (f === 'VP8 ') return { ancho: b.readUInt16LE(26) & 0x3fff, alto: b.readUInt16LE(28) & 0x3fff };
      if (f === 'VP8L') {
        const v = b.readUInt32LE(21);
        return { ancho: (v & 0x3fff) + 1, alto: ((v >> 14) & 0x3fff) + 1 };
      }
      return null;
    }
    if (tipoImagen(b) === 'image/gif') return { ancho: b.readUInt16LE(6), alto: b.readUInt16LE(8) };
  } catch {
    return null;
  }
  return null;
}
