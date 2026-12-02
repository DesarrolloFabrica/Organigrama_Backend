/**
 * QA del exportador PDF · Organigrama SINTÉTICO (sin datos reales).
 *
 * Misma FORMA que el prototipo visual aprobado (30-nov-2026) y que el
 * organigrama vigente, con cifras agregadas parecidas a producción:
 *   Dirección: Director (raíz 1144) → Coordinador General + 4 analistas.
 *   8 coordinaciones: Operación Académica (escuelas + sub-equipo Laboratorios),
 *   Fábrica (4 equipos), Prácticas (2), Homologaciones (2), Especializaciones,
 *   Proyección Social, Saber Pro y B2B.
 *
 * Casos borde que el PDF debe resolver (todos sintéticos):
 *   - DOCENTE intermedio (no elegible) con un monitor debajo → el monitor sale
 *     colgado del responsable (regla 5 del constructor).
 *   - Analista con DOS jefes en dos coordinaciones (B2B y Fábrica) → aparece en
 *     ambas; el total del documento la cuenta una vez.
 *   - Persona bajo un jefe INACTIVO → anexo «Otras personas».
 *   - Nombres en MAYÚSCULAS (como Core) y nombres/cargos muy largos.
 *   - Fotos: correctas, ausentes, lenta (tiempo agotado), dañada, inexistente
 *     (404), demasiado grande y en un destino NO autorizado.
 *
 * Determinista: semilla fija → siempre las mismas personas.
 * Lo usan: generar-seed.cjs (SQL de QA) y las pruebas de integración.
 */
'use strict';

const NOMBRES_F = ['LAURA', 'VALENTINA', 'DANIELA', 'CAMILA', 'NATALIA', 'PAULA', 'ANDREA', 'CAROLINA', 'JULIANA', 'SOFÍA', 'MARIANA', 'DIANA', 'CATALINA', 'LORENA', 'ADRIANA', 'VIVIANA', 'TATIANA', 'ANGÉLICA', 'MARCELA', 'LILIANA', 'SANDRA', 'XIMENA', 'MANUELA', 'ISABEL', 'GABRIELA', 'LUISA', 'ALEJANDRA', 'JOHANA', 'YULIANA', 'ESTEFANÍA'];
const NOMBRES_M = ['ANDRÉS', 'FELIPE', 'SANTIAGO', 'JUAN', 'CARLOS', 'SEBASTIÁN', 'DIEGO', 'MAURICIO', 'ÓSCAR', 'JULIÁN', 'CAMILO', 'DAVID', 'NICOLÁS', 'ESTEBAN', 'RICARDO', 'JAVIER', 'HERNÁN', 'FABIÁN', 'IVÁN', 'MATEO', 'ALEJANDRO', 'GERMÁN', 'LEONARDO', 'MIGUEL', 'DANIEL', 'JORGE', 'TOMÁS', 'CRISTIAN', 'WILSON', 'EDWIN'];
const SEGUNDOS_F = ['MARÍA', 'FERNANDA', 'LUCÍA', 'ALEJANDRA', 'PATRICIA'];
const SEGUNDOS_M = ['JOSÉ', 'EDUARDO', 'ANTONIO', 'FELIPE', 'ANDRÉS'];
const APELLIDOS = ['RODRÍGUEZ', 'GÓMEZ', 'MARTÍNEZ', 'HERRERA', 'CASTRO', 'ROJAS', 'VARGAS', 'MORENO', 'JIMÉNEZ', 'ORTIZ', 'RAMÍREZ', 'SUÁREZ', 'CÁRDENAS', 'MEJÍA', 'PINEDA', 'SALAZAR', 'QUINTERO', 'RESTREPO', 'OSPINA', 'ARANGO', 'VILLAMIZAR', 'BENAVIDES', 'MONTOYA', 'CIFUENTES', 'BARRERA', 'LONDOÑO', 'ZULUAGA', 'BERMÚDEZ', 'GALVIS', 'DUARTE', 'PALACIOS', 'NAVARRO', 'ACOSTA', 'PEÑALOZA', 'VALDERRAMA', 'RÍOS'];

function azar(semilla) {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Áreas: las ya creadas por el seed 07 de directory-export + la de Dirección oficial. */
const AREAS = {
  direccion: { id: 9020, nombre: 'DIRECCION GENERAL DE OPERACIONES' },
  b2b: { id: 9003, nombre: 'B2B' },
  fabrica: { id: 9004, nombre: 'FABRICA Y DESARROLLO' },
  especializaciones: { id: 9005, nombre: 'ESPECIALIZACIONES' },
  proyeccion: { id: 9006, nombre: 'PROYECCION SOCIAL' },
  saberPro: { id: 9007, nombre: 'SABER PRO' },
  practicas: { id: 9008, nombre: 'PRACTICAS' },
  homologaciones: { id: 9009, nombre: 'HOMOLOGACIONES' },
  oa: { id: 9010, nombre: 'OPERACION ACADEMICA' },
};

const ESCUELAS = {
  ingenierias: { id: 9531, nombre: 'ESCUELA DE INGENIERÍAS' },
  negocios: { id: 9532, nombre: 'ESCUELA DE NEGOCIOS' },
  transversales: { id: 9533, nombre: 'ESCUELA DE TRANSVERSALES' },
  bellasArtes: { id: 9534, nombre: 'ESCUELA DE BELLAS ARTES' },
  transformacion: { id: 9535, nombre: 'ESCUELA DE TRANSFORMACIÓN EMPRESARIAL' },
};

/**
 * @returns {{
 *   personas: Array<{id:number,nombre:string,cargo:string,area:keyof AREAS,escuela:keyof ESCUELAS|null,
 *                    jefes:number[],activo:boolean,foto:'ok'|'ninguna'|'lenta'|'danada'|'inexistente'|'grande'|'no-autorizada'}>,
 *   areas: typeof AREAS, escuelas: typeof ESCUELAS, raizId: number
 * }}
 */
function organigramaSintetico() {
  const r = azar(20261201);
  const elegir = (l) => l[Math.floor(r() * l.length)];
  const usados = new Set();
  const personas = [];
  let siguiente = 910001;

  const nombre = () => {
    for (;;) {
      const f = r() < 0.55;
      const pila = elegir(f ? NOMBRES_F : NOMBRES_M);
      const segundo = r() < 0.28 ? ` ${elegir(f ? SEGUNDOS_F : SEGUNDOS_M)}` : '';
      const n = `${pila}${segundo} ${elegir(APELLIDOS)} ${elegir(APELLIDOS)}`;
      if (!usados.has(n) && pila !== segundo.trim()) {
        usados.add(n);
        return n;
      }
    }
  };
  const crear = (cargo, area, jefe, extra = {}) => {
    const p = {
      id: extra.id ?? siguiente++,
      nombre: extra.nombre ?? nombre(),
      cargo,
      area,
      escuela: extra.escuela ?? null,
      jefes: jefe == null ? [] : [jefe],
      activo: extra.activo ?? true,
      foto: extra.foto ?? (r() < 0.12 ? 'ninguna' : 'ok'),
    };
    personas.push(p);
    return p;
  };
  const varios = (lista, area, jefe, extra) => {
    for (const [cargo, n] of lista) for (let i = 0; i < n; i++) crear(cargo, area, jefe, extra);
  };
  const equipo = (spec, area, jefe) => {
    const lider = crear(spec.lider, area, jefe, { escuela: spec.escuela ?? null });
    varios(spec.miembros, area, lider.id, { escuela: spec.escuela ?? null });
    for (const sub of spec.subequipos ?? []) equipo({ ...sub, escuela: spec.escuela }, area, lider.id);
    return lider;
  };

  // Dirección
  const raiz = crear('DIRECTOR DE OPERACIONES', 'direccion', null, { id: 1144, foto: 'ok' });
  const cg = crear('COORDINADOR GENERAL DE OPERACIONES', 'direccion', raiz.id, { foto: 'ok' });
  varios([['ANALISTA OPERATIVO', 4]], 'direccion', cg.id);

  // B2B (pequeña: Foco)
  const b2b = crear('SUPERVISOR B2B', 'b2b', cg.id);
  const b2bEquipo = [crear('EJECUTIVO DE CUENTA B2B', 'b2b', b2b.id, { nombre: 'MARÍA ALEJANDRA VALDERRAMA PEÑALOZA' }), crear('EJECUTIVO DE CUENTA B2B', 'b2b', b2b.id, { foto: 'ninguna' }), crear('ANALISTA B2B', 'b2b', b2b.id)];

  // Especializaciones (plana) + docente intermedio con monitor
  const esp = crear('COORDINADOR DE ESPECIALIZACIONES', 'especializaciones', cg.id);
  varios([['GESTOR ACADÉMICO DE POSGRADO', 6], ['AUXILIAR ACADÉMICO', 4], ['ANALISTA OPERATIVO', 2]], 'especializaciones', esp.id);
  const docente = crear('DOCENTE TIEMPO COMPLETO', 'especializaciones', esp.id); // no elegible
  crear('MONITOR ACADÉMICO DE POSGRADOS', 'especializaciones', docente.id);

  // Fábrica (4 equipos)
  const fab = crear('COORDINADOR DE FÁBRICA DE CONTENIDO Y DESARROLLO', 'fabrica', cg.id, { foto: 'ok' });
  varios([['ANALISTA OPERATIVO', 2]], 'fabrica', fab.id);
  equipo({ lider: 'LÍDER DE DESARROLLO', miembros: [['DESARROLLADOR DE SOFTWARE', 7], ['DISEÑADOR UX/UI', 4]] }, 'fabrica', fab.id);
  equipo({ lider: 'LÍDER DE ANALISTAS DE CONTENIDO', miembros: [['ANALISTA DE CONTENIDO', 9]] }, 'fabrica', fab.id);
  const marketing = equipo({ lider: 'LÍDER DE MARKETING', miembros: [['DISEÑADOR GRÁFICO', 4], ['GESTOR DE CONTENIDO DIGITAL', 2]] }, 'fabrica', fab.id);
  equipo({ lider: 'LÍDER GIF', miembros: [['PRODUCTOR AUDIOVISUAL', 4], ['ANIMADOR 2D', 3]] }, 'fabrica', fab.id);
  // Analista con DOS jefes (B2B y Marketing de Fábrica)
  const compartida = crear('ANALISTA DE VINCULACIÓN EMPRESARIAL Y MERCADEO DIGITAL', 'fabrica', marketing.id);
  compartida.jefes.push(b2b.id);

  // Homologaciones (2 equipos)
  const hom = crear('LÍDER DE SERVICIO', 'homologaciones', cg.id);
  varios([['ANALISTA OPERATIVO', 1]], 'homologaciones', hom.id);
  equipo({ lider: 'LÍDER DE HOMOLOGACIONES EXTERNAS', miembros: [['ANALISTA DE HOMOLOGACIONES', 5]] }, 'homologaciones', hom.id);
  equipo({ lider: 'LÍDER DE TRANSFERENCIAS INTERNAS', miembros: [['ANALISTA DE TRANSFERENCIAS', 5]] }, 'homologaciones', hom.id);

  // Operación Académica (escuelas + sub-equipo)
  const oa = crear('COORDINADOR DE OPERACIÓN ACADÉMICA', 'oa', cg.id, { foto: 'ok' });
  varios([['ANALISTA OPERATIVO', 4]], 'oa', oa.id);
  equipo({ lider: 'LÍDER DE ESCUELA', escuela: 'ingenierias', miembros: [['GESTOR ACADÉMICO', 5], ['ANALISTA DE PROGRAMACIÓN ACADÉMICA', 3]], subequipos: [{ lider: 'LÍDER DE LABORATORIOS', miembros: [['AUXILIAR DE LABORATORIO', 3]] }] }, 'oa', oa.id);
  equipo({ lider: 'LÍDER DE ESCUELA', escuela: 'negocios', miembros: [['GESTOR ACADÉMICO', 7], ['AUXILIAR ACADÉMICO', 4]] }, 'oa', oa.id);
  equipo({ lider: 'LÍDER DE ESCUELA', escuela: 'transversales', miembros: [['GESTOR ACADÉMICO', 6], ['AUXILIAR ACADÉMICO', 4]] }, 'oa', oa.id);
  equipo({ lider: 'LÍDER DE ESCUELA', escuela: 'bellasArtes', miembros: [['GESTOR ACADÉMICO', 6], ['AUXILIAR ACADÉMICO', 4]] }, 'oa', oa.id);
  equipo({ lider: 'LÍDER DE ESCUELA', escuela: 'transformacion', miembros: [['GESTOR ACADÉMICO', 6], ['ANALISTA DE PROGRAMACIÓN ACADÉMICA', 4]] }, 'oa', oa.id);

  // Prácticas (2 equipos)
  const pra = crear('COORDINADOR DESARROLLO PROFESIONAL', 'practicas', cg.id);
  varios([['ANALISTA OPERATIVO', 2]], 'practicas', pra.id);
  equipo({ lider: 'LÍDER DE PRÁCTICAS EMPRESARIALES', miembros: [['GESTOR DE PRÁCTICAS', 9], ['AUXILIAR DE PRÁCTICAS', 4]] }, 'practicas', pra.id);
  equipo({ lider: 'LÍDER DE SEGUIMIENTO A EGRESADOS', miembros: [['GESTOR DE EGRESADOS', 8], ['AUXILIAR DE EGRESADOS', 5]] }, 'practicas', pra.id);

  // Proyección Social y Saber Pro (planas)
  const ps = crear('COORDINADOR PROYECCIÓN SOCIAL', 'proyeccion', cg.id);
  varios([['PROFESIONAL DE PROYECCIÓN SOCIAL', 6], ['AUXILIAR DE PROYECCIÓN SOCIAL', 3], ['ANALISTA OPERATIVO', 2]], 'proyeccion', ps.id);
  const sp = crear('COORDINADOR PRUEBAS SABER', 'saberPro', cg.id);
  varios([['ANALISTA DE PRUEBAS', 6], ['AUXILIAR DE PRUEBAS', 4]], 'saberPro', sp.id);

  // Jefe INACTIVO (no sale) con una persona activa debajo → anexo
  const inactivo = crear('LÍDER DE PROYECTOS ESPECIALES', 'direccion', null, { activo: false, foto: 'ninguna' });
  crear('ANALISTA DE PROYECTOS ESPECIALES', 'direccion', inactivo.id);

  // Fotos con problemas (personas fijas por posición, deterministas)
  const enEquipos = personas.filter((p) => p.activo && p.jefes.length && p.cargo !== 'DOCENTE TIEMPO COMPLETO');
  const casos = ['lenta', 'danada', 'danada', 'inexistente', 'grande', 'no-autorizada', 'no-autorizada'];
  casos.forEach((caso, i) => {
    enEquipos[30 + i * 17].foto = caso;
  });
  // Nombre larguísimo en Operación Académica
  const gestorOa = personas.find((p) => p.area === 'oa' && p.cargo === 'GESTOR ACADÉMICO');
  gestorOa.nombre = 'JUAN SEBASTIÁN BENAVIDES VILLAMIZAR DE LA CRUZ';

  void b2bEquipo;
  return { personas, areas: AREAS, escuelas: ESCUELAS, raizId: raiz.id };
}

module.exports = { organigramaSintetico, AREAS, ESCUELAS };
