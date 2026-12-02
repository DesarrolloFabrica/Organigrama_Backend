/**
 * Estructura del PDF a partir de los MISMOS datos que el Excel y el HTML.
 *
 * Entrada (sin consultas propias: la lectura la hace
 * OrgChartDirectoryExportService.loadActiveDirectoryPeople en su instantánea
 * REPEATABLE READ de solo lectura, con Planta de Orbit, overlays y
 * excepciones, igual que el mapa):
 *   - `personas`: las elegibles del informe (sin vacantes ni docentes de
 *     planta), con cargo resuelto;
 *   - `placements`: TODAS las ubicaciones efectivas persona → jefe (también de
 *     no elegibles), para no perder a quien cuelga de alguien que no sale.
 *
 * Reglas (las de las pestañas del Excel, `groupDirectoryByCoordination`):
 *   1. Región de Dirección = la raíz y quienes se conectan a ella con su misma
 *      área.
 *   2. Cabeza de coordinación = persona cuyo jefe está en la Dirección y cuya
 *      área es distinta. Dos cabezas con la misma área = una coordinación.
 *   3. Miembros = la cabeza y TODO su subárbol (manda la jerarquía, no el área).
 *
 * Reglas propias del PDF:
 *   4. Coordinación General = la persona de la Dirección (distinta de la raíz)
 *      de la que cuelgan más cabezas de coordinación. Su equipo = quienes, en
 *      la Dirección, dependen de ella.
 *   5. Árbol de cada coordinación SOLO con personas elegibles: si alguien no
 *      elegible está en medio (p. ej. un docente), sus subordinados se
 *      conectan a la persona elegible más cercana hacia arriba.
 *   6. Una persona con varios jefes DENTRO de una coordinación aparece una sola
 *      vez (el primer camino en orden de nombres). Con jefes en DOS
 *      coordinaciones aparece en ambas (como en el Excel), pero el total del
 *      documento la cuenta una sola vez.
 *   7. Equipo directo = subordinados directos SIN personas a cargo. Equipo con
 *      líder = subordinado directo CON personas a cargo (recursivo).
 *   8. Identidad y nombre del equipo: primero las reglas del aplicativo
 *      (identidadDeLider, las mismas del frontend vigente: escuelas por id y
 *      cargo, equipos de Fábrica por persona); si no, el agrupador core.school
 *      que el líder «abre» («Escuela de X» solo en Operación Académica); si no,
 *      su cargo sin «LÍDER DE»; si no, «Equipo de <nombre>».
 *   9. Indicadores contados aquí, sin duplicados:
 *        personas  = personas DISTINTAS de toda la estructura (responsable incl.);
 *        staff     = solo los directos sin equipo;
 *        numEquipos= equipos con líder en todos los niveles;
 *        niveles   = profundidad (responsable = 1).
 *  10. Anexo: elegibles que no quedan en la Dirección ni en una coordinación
 *      (p. ej. bajo un jefe inactivo). El Excel los deja solo en «Base
 *      general»; el PDF los incluye al final para estar completo.
 *
 * Función PURA: sin base de datos ni red (probada en pdf-structure.builder.spec.ts).
 */
import {
  groupDirectoryByCoordination,
  type CoordinationPlacement,
} from '../org-chart-directory-coordinations';
import type {
  PdfCoordinacion,
  PdfDocumentModel,
  PdfEquipo,
  PdfPersona,
} from './pdf-document.model';
import {
  PDF_SECCION_ANEXO,
  PDF_SECCION_COORDINACION_GENERAL,
  identidadDeEquipo,
  identidadDeLider,
  nombreVisible,
  seccionDeArea,
  seccionDireccion,
  tipoTitulo,
} from './pdf-sections.config';
import { PDF_TEXTOS, PDF_TEXTO_PENDIENTE } from './pdf-texts.config';

export type PdfFuentePersona = {
  personId: string;
  fullName: string;
  roleName: string;
  areaName: string;
  /** core.school.name de la persona ('' si no tiene). */
  schoolName: string;
};

export type PdfFuenteDatos = {
  personas: readonly PdfFuentePersona[];
  placements: readonly CoordinationPlacement[];
  rootPersonId: string;
  versionLabel: string;
  generadoEn: Date;
};

/** Nodo interno del árbol de elegibles de una coordinación. */
type Nodo = { id: string; hijos: Nodo[]; profundidad: number };

const MESES_CORTOS = [
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
];

/** Fechas en la zona de Colombia: «1 de diciembre de 2026» y «01-dic-2026». */
export function fechasDocumento(fecha: Date): {
  fecha: string;
  fechaCorta: string;
} {
  const partes = new Intl.DateTimeFormat('es-CO', {
    timeZone: 'America/Bogota',
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
  }).formatToParts(fecha);
  const valor = (tipo: string) =>
    Number(partes.find((p) => p.type === tipo)?.value ?? '0');
  const larga = new Intl.DateTimeFormat('es-CO', {
    timeZone: 'America/Bogota',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(fecha);
  const dia = String(valor('day')).padStart(2, '0');
  return {
    fecha: larga,
    fechaCorta: `${dia}-${MESES_CORTOS[valor('month') - 1]}-${valor('year')}`,
  };
}

function normalizar(texto: string): string {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

export function construirEstructuraPdf(
  datos: PdfFuenteDatos,
): PdfDocumentModel {
  const elegibles = new Map(datos.personas.map((p) => [p.personId, p]));
  const nombreDe = new Map<string, string>();
  const hijos = new Map<string, string[]>();
  const jefesDe = new Map<string, string[]>();
  for (const pl of datos.placements) {
    if (!nombreDe.has(pl.personId))
      nombreDe.set(pl.personId, pl.fullName ?? '');
    if (pl.bossId == null || pl.bossId === pl.personId) continue;
    const lista = hijos.get(pl.bossId) ?? [];
    if (!lista.includes(pl.personId)) lista.push(pl.personId);
    hijos.set(pl.bossId, lista);
    const jefes = jefesDe.get(pl.personId) ?? [];
    if (!jefes.includes(pl.bossId)) jefes.push(pl.bossId);
    jefesDe.set(pl.personId, jefes);
  }
  const porNombre = (a: string, b: string) =>
    (nombreDe.get(a) ?? '').localeCompare(nombreDe.get(b) ?? '', 'es') ||
    a.localeCompare(b);

  const persona = (id: string): PdfPersona => {
    const p = elegibles.get(id)!;
    return {
      id,
      nombre: nombreVisible(p.fullName),
      cargo: p.roleName.trim(),
      foto: false,
    };
  };

  /**
   * Subordinados ELEGIBLES más cercanos de `id`: atraviesa a los no elegibles
   * (regla 5). `admitido` limita el recorrido (región o coordinación).
   */
  const elegiblesBajo = (
    id: string,
    admitido: (x: string) => boolean,
  ): string[] => {
    const salida: string[] = [];
    const vistos = new Set<string>([id]);
    const visitar = (x: string) => {
      if (vistos.has(x) || !admitido(x)) return;
      vistos.add(x);
      if (elegibles.has(x)) {
        salida.push(x);
        return;
      }
      for (const h of [...(hijos.get(x) ?? [])].sort(porNombre)) visitar(h);
    };
    for (const h of [...(hijos.get(id) ?? [])].sort(porNombre)) visitar(h);
    return salida;
  };

  /** Árbol de elegibles desde `raizId`; `colocados` evita repetir personas (regla 6). */
  const arbol = (
    raizId: string,
    admitido: (x: string) => boolean,
    colocados: Set<string>,
    profundidad = 1,
  ): Nodo => {
    colocados.add(raizId);
    const nodo: Nodo = { id: raizId, hijos: [], profundidad };
    const directos = elegiblesBajo(raizId, admitido).filter(
      (h) => !colocados.has(h),
    );
    directos.forEach((h) => colocados.add(h)); // reservados: no los toma un hermano
    for (const h of directos) {
      colocados.delete(h);
      nodo.hijos.push(arbol(h, admitido, colocados, profundidad + 1));
    }
    return nodo;
  };

  const contar = (n: Nodo): number =>
    1 + n.hijos.reduce((s, h) => s + contar(h), 0);
  const profundidadMax = (n: Nodo): number =>
    Math.max(n.profundidad, ...n.hijos.map(profundidadMax));

  /**
   * Nombre del equipo (regla 8). Primero la identidad del aplicativo
   * (identidadDeLider: mismas reglas que el frontend vigente). Si no hay, el
   * agrupador de core.school del líder cuando él lo «abre»: «Escuela de X»
   * solo en Operación Académica o si ya se llama «Escuela…» (en otras
   * coordinaciones core.school agrupa equipos, p. ej. «DATOS» en Fábrica, y
   * no es una escuela). Después el cargo sin «LÍDER DE» y, por último,
   * «Equipo de <nombre>».
   */
  const nombreEquipo = (
    liderId: string,
    jefeId: string | null,
    claveCoord: string,
  ): string => {
    const lider = elegibles.get(liderId)!;
    const identidad = identidadDeLider({
      id: liderId,
      fullName: lider.fullName,
      roleName: lider.roleName,
    });
    if (identidad) return identidad.nombre;
    const escuela = lider.schoolName?.trim() ?? '';
    const escuelaJefe = jefeId
      ? (elegibles.get(jefeId)?.schoolName?.trim() ?? '')
      : '';
    if (escuela && normalizar(escuela) !== normalizar(escuelaJefe)) {
      if (normalizar(escuela).startsWith('ESCUELA')) return tipoTitulo(escuela);
      if (claveCoord === 'operacionAcademica') {
        return `Escuela de ${tipoTitulo(escuela)}`;
      }
      return tipoTitulo(escuela);
    }
    const m = /^L[IÍ]DER\s+(?:(?:DE|DEL)\s+)?(.+)$/i.exec(
      lider.roleName.trim(),
    );
    if (m) return tipoTitulo(m[1]);
    return `Equipo de ${nombreVisible(lider.fullName).split(' ')[0]}`;
  };

  /** Equipo (regla 7) a partir de un nodo con hijos; sub-equipos recursivos. */
  const equipo = (
    n: Nodo,
    jefeId: string | null,
    claveCoord: string,
    nivel: number,
  ): PdfEquipo => {
    const nombre = nombreEquipo(n.id, jefeId, claveCoord);
    const lider = elegibles.get(n.id)!;
    const identidad =
      identidadDeLider({
        id: n.id,
        fullName: lider.fullName,
        roleName: lider.roleName,
      }) ?? identidadDeEquipo(claveCoord, nombre);
    return {
      lider: persona(n.id),
      nombre,
      icono: identidad.icono,
      color: identidad.color,
      miembros: n.hijos
        .filter((h) => h.hijos.length === 0)
        .map((h) => persona(h.id))
        .sort(porNombrePersona),
      subequipos: n.hijos
        .filter((h) => h.hijos.length > 0)
        .map((h) => equipo(h, n.id, claveCoord, nivel + 1))
        .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
      total: contar(n),
      nivel,
    };
  };
  const contarEquipos = (lista: PdfEquipo[]): number =>
    lista.reduce((s, e) => s + 1 + contarEquipos(e.subequipos), 0);
  const porNombrePersona = (a: PdfPersona, b: PdfPersona) =>
    a.nombre.localeCompare(b.nombre, 'es');

  // ── Dirección y coordinaciones (reglas 1–3, idénticas al Excel) ─────────
  const agrupacion = groupDirectoryByCoordination(
    datos.placements,
    datos.rootPersonId,
  );
  const direccionGrupo =
    agrupacion.directions.find((d) => d.headIds.includes(datos.rootPersonId)) ??
    agrupacion.directions[0];
  const raizId = direccionGrupo?.headIds[0] ?? null;
  const enDireccion = new Set(direccionGrupo?.memberIds ?? []);
  const incluidos = new Set<string>(); // total del documento (sin duplicados)

  // ── Coordinación General (regla 4) ──────────────────────────────────────
  const cabezas = agrupacion.coordinations.flatMap((c) => c.headIds);
  const cabezasPorJefe = new Map<string, number>();
  for (const c of cabezas) {
    for (const j of jefesDe.get(c) ?? []) {
      if (enDireccion.has(j) && j !== raizId)
        cabezasPorJefe.set(j, (cabezasPorJefe.get(j) ?? 0) + 1);
    }
  }
  let cgId: string | null = null;
  for (const [id, n] of [...cabezasPorJefe.entries()].sort((a, b) =>
    porNombre(a[0], b[0]),
  )) {
    if (!elegibles.has(id)) continue;
    if (!cgId || n > (cabezasPorJefe.get(cgId) ?? 0)) cgId = id;
  }

  let coordinacionGeneral: PdfDocumentModel['coordinacionGeneral'] = null;
  const otrosDireccion: string[] = [];
  if (raizId && elegibles.has(raizId)) incluidos.add(raizId);
  if (cgId) {
    const colocados = new Set<string>(raizId ? [raizId] : []);
    const arbolCg = arbol(cgId, (x) => enDireccion.has(x), colocados);
    const equipoCg: string[] = [];
    const aplanar = (n: Nodo) =>
      n.hijos.forEach((h) => (equipoCg.push(h.id), aplanar(h)));
    aplanar(arbolCg);
    for (const id of direccionGrupo?.memberIds ?? []) {
      if (
        elegibles.has(id) &&
        id !== raizId &&
        id !== cgId &&
        !equipoCg.includes(id)
      )
        otrosDireccion.push(id);
    }
    [cgId, ...equipoCg, ...otrosDireccion].forEach((id) => incluidos.add(id));
    coordinacionGeneral = {
      clave: 'coordinacionGeneral',
      seccion: PDF_SECCION_COORDINACION_GENERAL,
      responsable: persona(cgId),
      equipo: equipoCg.map(persona),
      directosDireccion: otrosDireccion.sort(porNombre).map(persona),
      personas: 1 + equipoCg.length,
      personasCoordinaciones: 0, // se completa después de recorrer las coordinaciones
    };
  }

  // ── Coordinaciones (reglas 5–9) ─────────────────────────────────────────
  const coordinaciones: PdfCoordinacion[] = [];
  /** Personas distintas en coordinaciones (sin duplicar a quien está en dos). */
  const enCoordinaciones = new Set<string>();
  for (const grupo of agrupacion.coordinations) {
    const miembros = new Set(grupo.memberIds);
    const admitido = (x: string) => miembros.has(x);
    const { clave, seccion } = seccionDeArea(grupo.areaName);
    const colocados = new Set<string>();
    const cabezasElegibles = grupo.headIds.filter((h) => elegibles.has(h));
    const principal = cabezasElegibles[0] ?? null;

    // Raíz del árbol: la cabeza principal. Otras cabezas con la misma área
    // cuelgan de ella como equipos; cabezas no elegibles aportan a sus
    // subordinados elegibles más cercanos.
    const raiz: Nodo = principal
      ? arbol(principal, admitido, colocados)
      : { id: '', hijos: [], profundidad: 0 };
    for (const otra of grupo.headIds) {
      if (otra === principal) continue;
      const entradas = elegibles.has(otra)
        ? [otra]
        : elegiblesBajo(otra, admitido);
      for (const id of entradas) {
        if (colocados.has(id)) continue;
        raiz.hijos.push(arbol(id, admitido, colocados, raiz.profundidad + 1));
      }
    }
    if (colocados.size === 0) continue; // sin ninguna persona elegible: no genera página

    const directos = raiz.hijos;
    const equipos = directos
      .filter((h) => h.hijos.length > 0)
      .map((h) => equipo(h, principal, clave, 1))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    colocados.forEach((id) => (incluidos.add(id), enCoordinaciones.add(id)));
    coordinaciones.push({
      clave,
      seccion,
      area: grupo.areaName,
      responsable: principal ? persona(principal) : null,
      staff: directos
        .filter((h) => h.hijos.length === 0)
        .map((h) => persona(h.id))
        .sort(porNombrePersona),
      equipos,
      personas: colocados.size,
      numEquipos: contarEquipos(equipos),
      niveles: principal
        ? profundidadMax(raiz)
        : Math.max(0, ...directos.map(profundidadMax)) - raiz.profundidad,
    });
  }
  coordinaciones.sort((a, b) =>
    a.seccion.nombre.localeCompare(b.seccion.nombre, 'es'),
  );
  if (coordinacionGeneral)
    coordinacionGeneral.personasCoordinaciones = enCoordinaciones.size;

  // ── Anexo (regla 10) ────────────────────────────────────────────────────
  const restantes = datos.personas
    .map((p) => p.personId)
    .filter((id) => !incluidos.has(id) && id !== raizId);
  const anexo: PdfCoordinacion | null = restantes.length
    ? {
        clave: 'anexo',
        seccion: PDF_SECCION_ANEXO,
        area: '',
        responsable: null,
        staff: restantes.map(persona).sort(porNombrePersona),
        equipos: [],
        personas: restantes.length,
        numEquipos: 0,
        niveles: 1,
      }
    : null;
  restantes.forEach((id) => incluidos.add(id));

  // ── Totales y textos ────────────────────────────────────────────────────
  const nivelBaseCoord = cgId ? 2 : 1; // raíz (1) → CG (2) → cabeza (3)
  const niveles = Math.max(
    raizId ? 1 : 0,
    cgId ? 2 : 0,
    ...coordinaciones.map((c) => nivelBaseCoord + c.niveles),
  );
  const claves = [
    'direccion',
    'coordinacionGeneral',
    ...coordinaciones.map((c) => c.clave),
    ...(anexo ? ['anexo'] : []),
  ];
  const textos: PdfDocumentModel['textos'] = {};
  for (const clave of claves) {
    const t = PDF_TEXTOS[clave];
    textos[clave] = t
      ? { texto: t.texto, aprobado: t.aprobado }
      : { texto: PDF_TEXTO_PENDIENTE, aprobado: false };
  }

  const raizArea = raizId
    ? (datos.placements.find((p) => p.personId === raizId)?.areaName ?? '')
    : '';
  return {
    version: datos.versionLabel,
    ...fechasDocumento(datos.generadoEn),
    total: incluidos.size,
    niveles,
    equiposTotal: coordinaciones.reduce((s, c) => s + c.numEquipos, 0),
    direccion: {
      clave: 'direccion',
      seccion: seccionDireccion(raizArea),
      responsable: raizId && elegibles.has(raizId) ? persona(raizId) : null,
      personas: incluidos.size,
    },
    coordinacionGeneral,
    coordinaciones,
    anexo,
    textos,
  };
}

/** Personas distintas del documento (para pedir sus fotos una sola vez). */
export function personasDelDocumento(m: PdfDocumentModel): PdfPersona[] {
  const vistas = new Map<string, PdfPersona>();
  const agregar = (p: PdfPersona | null | undefined) =>
    p && !vistas.has(p.id) && vistas.set(p.id, p);
  const equipo = (e: PdfEquipo): void => {
    agregar(e.lider);
    e.miembros.forEach(agregar);
    e.subequipos.forEach(equipo);
  };
  agregar(m.direccion.responsable);
  if (m.coordinacionGeneral) {
    agregar(m.coordinacionGeneral.responsable);
    m.coordinacionGeneral.equipo.forEach(agregar);
    m.coordinacionGeneral.directosDireccion.forEach(agregar);
  }
  for (const c of [...m.coordinaciones, ...(m.anexo ? [m.anexo] : [])]) {
    agregar(c.responsable);
    c.staff.forEach(agregar);
    c.equipos.forEach(equipo);
  }
  return [...vistas.values()];
}

/** Ids de quienes aparecen en grande (retrato): fotos con más resolución. */
export function idsRetratoGrande(m: PdfDocumentModel): Set<string> {
  return new Set(
    [
      m.direccion.responsable?.id,
      m.coordinacionGeneral?.responsable.id,
      ...m.coordinaciones.map((c) => c.responsable?.id),
      ...(m.coordinacionGeneral?.equipo.map((p) => p.id) ?? []),
    ].filter((x): x is string => Boolean(x)),
  );
}

/** Marca `foto: true` en todas las apariciones de las personas con foto incrustada. */
export function marcarFotos(
  m: PdfDocumentModel,
  conFoto: ReadonlySet<string>,
): void {
  const marcar = (p: PdfPersona | null | undefined) => {
    if (p) p.foto = conFoto.has(p.id);
  };
  const equipo = (e: PdfEquipo): void => {
    marcar(e.lider);
    e.miembros.forEach(marcar);
    e.subequipos.forEach(equipo);
  };
  marcar(m.direccion.responsable);
  if (m.coordinacionGeneral) {
    marcar(m.coordinacionGeneral.responsable);
    m.coordinacionGeneral.equipo.forEach(marcar);
    m.coordinacionGeneral.directosDireccion.forEach(marcar);
  }
  for (const c of [...m.coordinaciones, ...(m.anexo ? [m.anexo] : [])]) {
    marcar(c.responsable);
    c.staff.forEach(marcar);
    c.equipos.forEach(equipo);
  }
}
