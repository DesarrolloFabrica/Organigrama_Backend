/**
 * Estructura del PDF (función pura). Organigrama sintético mínimo que ejercita
 * las reglas documentadas en pdf-structure.builder.ts. Nombres ficticios.
 *
 *   1 Raíz (Dirección)
 *   ├─ 2 Coordinación General (Dirección)
 *   │  ├─ 3 Apoyo de la CG (Dirección)
 *   │  ├─ 10 Cabeza Operación Académica
 *   │  │  ├─ 11 Líder con escuela «ESCUELA DE INGENIERIAS» → 12, 16, 25
 *   │  │  ├─ 13 NO elegible (docente) → 14
 *   │  │  ├─ 15 staff
 *   │  │  └─ 16 staff (también cuelga de 11: aparece una sola vez)
 *   │  ├─ 20 Cabeza Fábrica
 *   │  │  ├─ 21 «LÍDER DE DESARROLLO» → 22, 25 (25 también en Operación Académica)
 *   │  │  └─ 23 sin escuela ni «LÍDER DE» → 24
 *   │  ├─ 30 Cabeza de un área sin icono («BIENESTAR») → 31
 *   │  └─ 40 NO elegible, área «SABER PRO», sin subordinados → sin página
 *   ├─ 4 Directo de la Dirección (no cuelga de la CG)
 *   └─ 50 Cabeza B2B (cuelga de la raíz)
 *   60 cuelga de 61, que no está en el grafo (jefe inactivo) → anexo
 */
import type { CoordinationPlacement } from '../org-chart-directory-coordinations';
import {
  construirEstructuraPdf,
  fechasDocumento,
  idsRetratoGrande,
  marcarFotos,
  personasDelDocumento,
  type PdfFuentePersona,
} from './pdf-structure.builder';
import {
  identidadDeLider,
  nombreVisible,
  seccionDeArea,
  tipoTitulo,
} from './pdf-sections.config';
import type { PdfEquipo, PdfPersona } from './pdf-document.model';

const DGO = 'DIRECCION GENERAL DE OPERACIONES';
const OA = 'OPERACION ACADEMICA';
const FAB = 'FABRICA Y DESARROLLO';

type Fila = [
  id: string,
  jefes: string[],
  area: string,
  nombre: string,
  cargo: string,
  escuela?: string,
  elegible?: boolean,
];

const FILAS: Fila[] = [
  ['1', [], DGO, 'RAÚL RAÍZ SINTÉTICO', 'DIRECTOR GENERAL DE OPERACIONES'],
  [
    '2',
    ['1'],
    DGO,
    'Carla Coordinadora Sintética',
    'COORDINADOR GENERAL DE OPERACIONES',
  ],
  ['3', ['2'], DGO, 'Ana Apoyo', 'ANALISTA OPERATIVO'],
  ['4', ['1'], DGO, 'Diego Directo', 'ASISTENTE DE DIRECCIÓN'],
  ['10', ['2'], OA, 'Helena Académica', 'COORDINADOR DE OPERACIÓN ACADÉMICA'],
  [
    '11',
    ['10'],
    OA,
    'Luis Escuela',
    'LÍDER DE ESCUELA',
    'ESCUELA DE INGENIERIAS',
  ],
  ['12', ['11'], OA, 'Mario Miembro', 'ANALISTA', 'ESCUELA DE INGENIERIAS'],
  ['13', ['10'], OA, 'Tomás Docente', 'DOCENTE', '', false],
  ['14', ['13'], OA, 'Elsa Bajo Docente', 'AUXILIAR'],
  ['15', ['10'], OA, 'Sara Staff', 'PROFESIONAL'],
  ['16', ['10', '11'], OA, 'Pablo Doble Jefe', 'PROFESIONAL'],
  ['20', ['2'], FAB, 'Hugo Fábrica', 'COORDINADOR DE FÁBRICA'],
  ['21', ['20'], FAB, 'Lina Desarrollo', 'LÍDER DE DESARROLLO'],
  ['22', ['21'], FAB, 'Iván Desarrollador', 'DESARROLLADOR'],
  ['23', ['20'], FAB, 'Óscar Sin Título', 'ANALISTA SENIOR'],
  ['24', ['23'], FAB, 'Rosa Analista', 'ANALISTA'],
  ['25', ['21', '11'], FAB, 'Xavier Dos Coordinaciones', 'DESARROLLADOR'],
  ['30', ['2'], 'BIENESTAR', 'Bea Bienestar', 'COORDINADOR DE BIENESTAR'],
  ['31', ['30'], 'BIENESTAR', 'Carlos Bienestar', 'AUXILIAR'],
  ['40', ['2'], 'SABER PRO', 'Nadie Elegible', 'DOCENTE', '', false],
  ['50', ['1'], 'B2B', 'Bruno Bedosbé', 'COORDINADOR B2B'],
  ['60', ['61'], DGO, 'Olga Otra Persona', 'ANALISTA DE PROYECTOS'],
];

function fuente(filas: Fila[] = FILAS) {
  const personas: PdfFuentePersona[] = filas
    .filter(([, , , , , , elegible = true]) => elegible)
    .map(([personId, , areaName, fullName, roleName, schoolName = '']) => ({
      personId,
      fullName,
      roleName,
      areaName,
      schoolName,
    }));
  const placements: CoordinationPlacement[] = filas.flatMap(
    ([personId, jefes, areaName, fullName]) =>
      (jefes.length ? jefes : [null]).map((bossId: string | null) => ({
        personId,
        bossId,
        areaName,
        fullName,
      })),
  );
  return {
    personas,
    placements,
    rootPersonId: '1',
    versionLabel: 'Versión sintética · v1 (activa)',
    generadoEn: new Date('2026-12-01T15:00:00Z'),
  };
}

const ids = (lista: PdfPersona[]) => lista.map((p) => p.id).sort();
const equipoPorNombre = (equipos: PdfEquipo[], nombre: string) => {
  const e = equipos.find((x) => x.nombre === nombre);
  if (!e)
    throw new Error(
      `Sin equipo «${nombre}»: ${equipos.map((x) => x.nombre).join(', ')}`,
    );
  return e;
};

describe('construirEstructuraPdf', () => {
  const modelo = construirEstructuraPdf(fuente());
  const coord = (clave: string) => {
    const c = modelo.coordinaciones.find((x) => x.clave === clave);
    if (!c) throw new Error(`Sin coordinación ${clave}`);
    return c;
  };

  it('Dirección: la raíz con su sección oficial', () => {
    expect(modelo.direccion.responsable?.id).toBe('1');
    expect(modelo.direccion.seccion.icono).toBe('direccion');
    // Nombre en mayúsculas → tipo título.
    expect(modelo.direccion.responsable?.nombre).toBe('Raúl Raíz Sintético');
  });

  it('Coordinación General = quien concentra más cabezas; equipo y directos de la Dirección separados', () => {
    const cg = modelo.coordinacionGeneral!;
    expect(cg.responsable.id).toBe('2');
    expect(ids(cg.equipo)).toEqual(['3']);
    expect(ids(cg.directosDireccion)).toEqual(['4']);
    expect(cg.personas).toBe(2);
  });

  it('una página por coordinación con personas elegibles (sin página si no hay ninguna)', () => {
    expect(modelo.coordinaciones.map((c) => c.clave).sort()).toEqual(
      ['area-bienestar', 'b2b', 'fabrica', 'operacionAcademica'].sort(),
    );
    expect(modelo.coordinaciones.some((c) => c.clave === 'saberPro')).toBe(
      false,
    );
  });

  it('atraviesa a los no elegibles: quien cuelga de un docente sube a la persona elegible más cercana', () => {
    const oa = coord('operacionAcademica');
    expect(ids(oa.staff)).toContain('14');
    const todos = JSON.stringify(modelo);
    expect(todos).not.toContain('Tomás Docente');
    expect(todos).not.toContain('Nadie Elegible');
  });

  it('varios jefes dentro de una coordinación → aparece una sola vez', () => {
    const oa = coord('operacionAcademica');
    const apariciones = JSON.stringify(oa).split('"id":"16"').length - 1;
    expect(apariciones).toBe(1);
  });

  it('equipo directo = sin personas a cargo; equipos con líder = con personas a cargo', () => {
    const oa = coord('operacionAcademica');
    expect(oa.responsable?.id).toBe('10');
    expect(ids(oa.staff)).toEqual(['14', '15', '16']);
    expect(oa.equipos).toHaveLength(1);
    expect(oa.equipos[0].lider.id).toBe('11');
    expect(ids(oa.equipos[0].miembros)).toEqual(['12', '25']);
  });

  it('nombre e identidad de equipos: escuela, «LÍDER DE …» o «Equipo de <nombre>»', () => {
    const oa = coord('operacionAcademica');
    expect(oa.equipos[0].nombre).toBe('Escuela de Ingenierias');
    expect(oa.equipos[0].icono).toBe('escuelaIngenierias');

    const fab = coord('fabrica');
    const desarrollo = equipoPorNombre(fab.equipos, 'Desarrollo');
    expect(desarrollo.icono).toBe('fabricaDesarrollo');
    const sinTitulo = equipoPorNombre(fab.equipos, 'Equipo de Óscar');
    expect(sinTitulo.icono).toBe('');
    expect(sinTitulo.color).toBe('');
  });

  it('indicadores por coordinación sin duplicados (personas, equipos, niveles)', () => {
    const oa = coord('operacionAcademica');
    expect(oa.personas).toBe(7); // 10, 11, 12, 14, 15, 16, 25
    expect(oa.numEquipos).toBe(1);
    expect(oa.niveles).toBe(3);
    const fab = coord('fabrica');
    expect(fab.personas).toBe(6); // 20, 21, 22, 23, 24, 25
    expect(fab.numEquipos).toBe(2);
    expect(modelo.equiposTotal).toBe(3);
  });

  it('quien tiene jefes en dos coordinaciones aparece en ambas pero cuenta una vez', () => {
    const suma = modelo.coordinaciones.reduce((s, c) => s + c.personas, 0);
    expect(suma).toBe(16);
    expect(modelo.coordinacionGeneral!.personasCoordinaciones).toBe(15);
    expect(JSON.stringify(coord('fabrica'))).toContain('"id":"25"');
    expect(JSON.stringify(coord('operacionAcademica'))).toContain('"id":"25"');
  });

  it('área sin icono oficial → sección neutra con monograma', () => {
    const b = coord('area-bienestar');
    expect(b.seccion).toMatchObject({
      nombre: 'Bienestar',
      icono: '',
      color: '#475569',
    });
    expect(b.personas).toBe(2);
  });

  it('anexo: personas fuera de la Dirección y de toda coordinación (p. ej. jefe inactivo)', () => {
    expect(modelo.anexo).not.toBeNull();
    expect(ids(modelo.anexo!.staff)).toEqual(['60']);
    expect(modelo.anexo!.responsable).toBeNull();
  });

  it('total del documento = personas distintas (raíz, CG, coordinaciones y anexo)', () => {
    expect(modelo.total).toBe(20);
    expect(personasDelDocumento(modelo)).toHaveLength(20);
    expect(modelo.direccion.personas).toBe(20);
    expect(modelo.niveles).toBe(5); // raíz → CG → cabeza → líder → miembro
  });

  it('textos: los de la configuración, marcados como no aprobados', () => {
    expect(modelo.textos.direccion.aprobado).toBe(false);
    expect(modelo.textos.direccion.texto.length).toBeGreaterThan(20);
    // Área sin texto propio → texto pendiente, también sin aprobar.
    expect(modelo.textos['area-bienestar']).toMatchObject({ aprobado: false });
  });

  it('solo id, nombre, cargo y foto por persona (sin datos de contacto)', () => {
    for (const p of personasDelDocumento(modelo)) {
      expect(Object.keys(p).sort()).toEqual(['cargo', 'foto', 'id', 'nombre']);
    }
  });

  it('retratos grandes: Dirección, CG, su equipo y responsables de coordinación', () => {
    expect([...idsRetratoGrande(modelo)].sort()).toEqual(
      ['1', '10', '2', '20', '3', '30', '50'].sort(),
    );
  });

  it('marcarFotos marca TODAS las apariciones (también la repetida en dos coordinaciones)', () => {
    const m = construirEstructuraPdf(fuente());
    marcarFotos(m, new Set(['25', '1']));
    const conFoto = (json: string) =>
      json.split(
        '"id":"25","nombre":"Xavier Dos Coordinaciones","cargo":"DESARROLLADOR","foto":true',
      ).length - 1;
    expect(conFoto(JSON.stringify(m.coordinaciones))).toBe(2);
    expect(m.direccion.responsable?.foto).toBe(true);
    expect(m.coordinacionGeneral!.responsable.foto).toBe(false);
  });

  it('determinista: la misma entrada produce el mismo modelo', () => {
    expect(JSON.stringify(construirEstructuraPdf(fuente()))).toBe(
      JSON.stringify(modelo),
    );
  });

  it('un cambio de jefe se refleja en la siguiente generación', () => {
    const movida = FILAS.map(
      (f): Fila => (f[0] === '15' ? ['15', ['20'], FAB, f[3], f[4]] : f),
    );
    const m = construirEstructuraPdf(fuente(movida));
    const oa = m.coordinaciones.find((c) => c.clave === 'operacionAcademica')!;
    const fab = m.coordinaciones.find((c) => c.clave === 'fabrica')!;
    expect(ids(oa.staff)).not.toContain('15');
    expect(ids(fab.staff)).toContain('15');
  });

  it('sin anexo cuando todos cuelgan de la estructura', () => {
    const m = construirEstructuraPdf(
      fuente(FILAS.filter((f) => f[0] !== '60')),
    );
    expect(m.anexo).toBeNull();
    expect(m.textos.anexo).toBeUndefined();
  });
});

describe('utilidades de presentación', () => {
  it('fechasDocumento usa la zona de Colombia', () => {
    // 03:00 UTC del 1-dic = 22:00 del 30-nov en Bogotá.
    expect(fechasDocumento(new Date('2026-12-01T03:00:00Z'))).toEqual({
      fecha: '30 de noviembre de 2026',
      fechaCorta: '30-nov-2026',
    });
  });

  it('nombreVisible: mayúsculas → tipo título; mixto → se respeta', () => {
    expect(nombreVisible('  MARÍA  DE LOS ÁNGELES  PÉREZ ')).toBe(
      'María de los Ángeles Pérez',
    );
    expect(nombreVisible('McAllister de la Hoz')).toBe('McAllister de la Hoz');
    expect(nombreVisible('')).toBe('');
  });

  it('tipoTitulo conserva siglas de la lista y tokens con dígitos', () => {
    expect(tipoTitulo('COORDINACIÓN B2B Y GIF')).toBe('Coordinación B2B y GIF');
    expect(tipoTitulo('SABER PRO 2026')).toBe('Saber Pro 2026');
  });

  it('seccionDeArea: área oficial → icono y color; desconocida → clave estable y neutra', () => {
    expect(seccionDeArea('Operación Académica')).toMatchObject({
      clave: 'operacionAcademica',
      seccion: { icono: 'operacionAcademica' },
    });
    expect(seccionDeArea('Área Nueva de Pruebas')).toMatchObject({
      clave: 'area-area-nueva-de-pruebas',
      seccion: { icono: '' },
    });
  });
});

describe('identidad del aplicativo (mismas reglas que el frontend vigente)', () => {
  it.each([
    [
      '601',
      'COORDINADOR ESCUELA INGENIERIAS',
      'escuelaIngenierias',
      'Escuela de Ingenierías',
    ],
    [
      '601',
      'COORDINADOR ESCUELA DE INGENIERIA',
      'escuelaIngenierias',
      'Escuela de Ingenierías',
    ],
    [
      '1078',
      'COORDINADOR  ESCUELA TRANSVERSALES',
      'escuelaTransversales',
      'Escuela de Transversales',
    ],
    [
      '1079',
      'COORDINADOR ESCUELA TRANSFORMACIÓN NEGOCIOS',
      'escuelaNegocios',
      'Escuela de Negocios',
    ],
    [
      '1079',
      'COORDINADOR ESCUELA DE NEGOCIOS',
      'escuelaNegocios',
      'Escuela de Negocios',
    ],
    [
      '1080',
      'COORDINADOR ESCUELA BELLAS ARTES',
      'escuelaBellasArtes',
      'Escuela de Bellas Artes',
    ],
    [
      '1297',
      'COORDINADOR ESCUELA TRANSFORMACIÓN EMPRESARIAL',
      'escuelaTransformacion',
      'Escuela de Transformación Empresarial',
    ],
  ])('escuela: persona %s con cargo «%s» → %s', (id, cargo, icono, nombre) => {
    expect(
      identidadDeLider({ id, fullName: 'Nombre Sintético', roleName: cargo }),
    ).toMatchObject({ icono, nombre });
  });

  it('el cargo solo no basta: otra persona con el mismo cargo no hereda el emblema (como el frontend)', () => {
    expect(
      identidadDeLider({
        id: '9999',
        fullName: 'X',
        roleName: 'COORDINADOR ESCUELA INGENIERIAS',
      }),
    ).toBeNull();
    expect(
      identidadDeLider({ id: '601', fullName: 'X', roleName: 'ANALISTA' }),
    ).toBeNull();
  });

  it('Fábrica: un agrupador de core.school que no es escuela no se presenta como «Escuela de …»', () => {
    const filas: Fila[] = [
      ...FILAS.filter((f) => !['21', '22', '25'].includes(f[0])),
      [
        '21',
        ['20'],
        FAB,
        'Lina Datos',
        'LIDER DE CONTENIDOS ACADEMICOS',
        'DATOS',
      ],
      ['22', ['21'], FAB, 'Iván Desarrollador', 'DESARROLLADOR', 'DATOS'],
    ];
    const fab = construirEstructuraPdf(fuente(filas)).coordinaciones.find(
      (c) => c.clave === 'fabrica',
    )!;
    const nombres = fab.equipos.map((e) => e.nombre);
    expect(nombres).toContain('Datos');
    expect(nombres.some((n) => n.startsWith('Escuela'))).toBe(false);
  });

  it('Operación Académica: sin regla del aplicativo, el agrupador core.school sí es «Escuela de …»', () => {
    const oa = construirEstructuraPdf(fuente()).coordinaciones.find(
      (c) => c.clave === 'operacionAcademica',
    )!;
    expect(oa.equipos[0].nombre).toBe('Escuela de Ingenierias');
  });
});
