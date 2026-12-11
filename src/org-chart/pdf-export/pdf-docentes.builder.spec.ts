/** PDF «Docentes por líder»: modelo (función pura). Datos sintéticos. */
import {
  cargoDocente,
  construirModeloDocentes,
  grupoDelLider,
  type FuenteDocente,
  type FuenteLider,
} from './pdf-docentes.builder';

const lider = (
  id: string,
  extra: Partial<FuenteLider> = {},
): [string, FuenteLider] => [
  id,
  {
    personId: id,
    fullName: `LÍDER SINTÉTICO ${id}`,
    roleName: 'COORDINADOR DE PROGRAMA',
    schoolName: 'ESCUELA DE INGENIERIAS',
    areaName: 'OPERACION ACADEMICA',
    activo: true,
    coordinacionArea: 'OPERACION ACADEMICA',
    superiores: [],
    ...extra,
  },
];

const docente = (
  id: string,
  bossIds: string[],
  extra: Partial<FuenteDocente> = {},
): FuenteDocente => ({
  personId: id,
  fullName: `DOCENTE SINTÉTICO ${id}`,
  roleName: 'DOCENTE',
  workSchedule: 'DOCENTES TIEMPO COMPLETO',
  modality: 'PRESENCIAL',
  programName: 'INGENIERIA DE SISTEMAS',
  bossIds,
  ...extra,
});

const construir = (
  docentes: FuenteDocente[],
  lideres: Array<[string, FuenteLider]>,
) =>
  construirModeloDocentes({
    docentes,
    lideres: new Map(lideres),
    versionLabel: 'Versión sintética · v1 (activa)',
    generadoEn: new Date('2026-12-11T15:00:00Z'),
  });

describe('cargoDocente (cargo del contrato, como el buscador de skills)', () => {
  it('jornada y modalidad en tipo oración', () => {
    expect(cargoDocente('DOCENTE', 'DOCENTES TIEMPO COMPLETO', 'PRESENCIAL')).toBe(
      'Docente · Tiempo completo · Presencial',
    );
    expect(cargoDocente('DOCENTE', 'DOCENTES MEDIO TIEMPO', 'VIRTUAL')).toBe(
      'Docente · Medio tiempo · Virtual',
    );
  });

  it('sin contrato → «Docente»', () => {
    expect(cargoDocente('DOCENTE', null, null)).toBe('Docente');
    expect(cargoDocente('', '', ' ')).toBe('Docente');
  });

  it('sin tipo de contrato, el programa del docente; con contrato, nunca el programa', () => {
    expect(cargoDocente('DOCENTE', null, null, 'PROGRAMA INVESTIGATIVO')).toBe(
      'Docente · Programa Investigativo',
    );
    expect(cargoDocente('DOCENTE', null, null, 'INGENIERIA DE SISTEMAS')).toBe(
      'Docente · Ingeniería de Sistemas',
    );
    expect(cargoDocente('DOCENTE', null, null, '  ')).toBe('Docente');
    // Tildes en los nombres de programa (la base los guarda sin ellas).
    expect(cargoDocente('DOCENTE', null, null, 'ADMINISTRACION PUBLICA')).toBe(
      'Docente · Administración Pública',
    );
    expect(
      cargoDocente('DOCENTE', null, null, 'ESPECIALIZACION EN SEGURIDAD Y SALUD EN EL TRABAJO'),
    ).toBe('Docente · Especialización en Seguridad y Salud en el Trabajo');
    expect(cargoDocente('DOCENTE', null, null, 'CIENCIAS BASICAS')).toBe(
      'Docente · Ciencias Básicas',
    );
    expect(
      cargoDocente('DOCENTE', 'DOCENTES TIEMPO COMPLETO', 'PRESENCIAL', 'PROGRAMA INVESTIGATIVO'),
    ).toBe('Docente · Tiempo completo · Presencial');
    expect(cargoDocente('DOCENTE', null, 'VIRTUAL', 'PROGRAMA INVESTIGATIVO')).toBe(
      'Docente · Virtual',
    );
  });

  it('conserva un cargo de docente distinto de «DOCENTE»', () => {
    expect(cargoDocente('DOCENTE MEDIOS AUDIOVISUALES', null, 'VIRTUAL')).toBe(
      'Docente medios audiovisuales · Virtual',
    );
  });
});

describe('grupoDelLider', () => {
  it('escuela con tildes en tipo título; si no hay, el área; si no, vacío', () => {
    expect(grupoDelLider({ schoolName: 'ESCUELA DE INGENIERIAS', areaName: 'X' })).toBe(
      'Escuela de Ingenierías',
    );
    expect(grupoDelLider({ schoolName: '', areaName: 'PRODUCCION DE CONTENIDOS' })).toBe(
      'Producción de Contenidos',
    );
    expect(grupoDelLider({ schoolName: 'INGENIERIA', areaName: '' })).toBe('Ingeniería');
    expect(grupoDelLider({ schoolName: ' ', areaName: '' })).toBe('');
  });
});

describe('construirModeloDocentes', () => {
  it('solo directos: cada docente bajo su jefe inmediato; con dos jefes, bajo ambos y una vez en el total', () => {
    const m = construir(
      [docente('10', ['1']), docente('11', ['1', '2']), docente('12', ['2'])],
      [lider('1'), lider('2')],
    );
    expect(m.tipo).toBe('docentes');
    expect(m.totalDocentes).toBe(3);
    expect(m.lideres.map((l) => [l.id, l.docentes.map((d) => d.id)])).toEqual([
      ['1', ['10', '11']],
      ['2', ['11', '12']],
    ]);
    expect(m.sinLider).toEqual([]);
  });

  it('sin jefe (o solo de sí mismo) → «Sin líder asignado»', () => {
    const m = construir(
      [docente('10', []), docente('11', ['11']), docente('12', ['1'])],
      [lider('1')],
    );
    expect(m.sinLider.map((d) => d.id)).toEqual(['10', '11']);
    expect(m.totalDocentes).toBe(3);
  });

  it('docentes sin foto: solo id, nombre (tipo título) y cargo del contrato', () => {
    const m = construir(
      [docente('10', ['1'], { workSchedule: null, modality: null, programName: null })],
      [lider('1')],
    );
    expect(m.lideres[0].docentes[0]).toEqual({
      id: '10',
      nombre: 'Docente Sintético 10',
      cargo: 'Docente',
    });
  });

  it('líder inactivo marcado; sin ficha → nombre genérico y sin cargo', () => {
    const m = construir(
      [docente('10', ['1']), docente('11', ['9'])],
      [lider('1', { activo: false })],
    );
    const porId = new Map(m.lideres.map((l) => [l.id, l]));
    expect(porId.get('1')).toMatchObject({ inactivo: true, cargo: 'COORDINADOR DE PROGRAMA' });
    expect(porId.get('9')).toMatchObject({
      nombre: 'Líder sin nombre registrado',
      cargo: '',
      grupo: '',
      inactivo: false,
    });
  });

  it('índice ordenado por escuela y nombre; líderes sin grupo al final', () => {
    const m = construir(
      [docente('10', ['1']), docente('11', ['2']), docente('12', ['3']), docente('13', ['4'])],
      // En una coordinación sin subcoordinaciones (sin escuelas con icono).
      [
        lider('1', { fullName: 'ZOE', schoolName: 'ESCUELA DE NEGOCIOS', coordinacionArea: 'ESPECIALIZACIONES' }),
        lider('2', { fullName: 'ANA', schoolName: '', areaName: '', coordinacionArea: 'ESPECIALIZACIONES' }),
        lider('3', { fullName: 'BETO', schoolName: 'ESCUELA DE NEGOCIOS', coordinacionArea: 'ESPECIALIZACIONES' }),
        lider('4', { fullName: 'CARLOS', schoolName: 'ESCUELA DE ARTES', coordinacionArea: 'ESPECIALIZACIONES' }),
      ],
    );
    expect(m.lideres.map((l) => l.nombre)).toEqual(['Carlos', 'Beto', 'Zoe', 'Ana']);
  });

  it('identidad por coordinación: catálogo oficial (icono y color) y orden coordinación → escuela → nombre', () => {
    const m = construir(
      [docente('10', ['1']), docente('11', ['2']), docente('12', ['3']), docente('13', ['4'])],
      [
        lider('1', { fullName: 'ANA', coordinacionArea: 'OPERACION ACADEMICA' }),
        lider('2', { fullName: 'BETO', coordinacionArea: 'ESPECIALIZACIONES' }),
        lider('3', { fullName: 'CARLA', coordinacionArea: null }),
        lider('4', { fullName: 'DIANA', coordinacionArea: 'AREA SIN EMBLEMA' }),
      ],
    );
    expect(m.coordinaciones.map((c) => c.clave)).toEqual([
      'area-area-sin-emblema',
      'especializaciones',
      'operacionAcademica',
    ]);
    const op = m.coordinaciones.find((c) => c.clave === 'operacionAcademica')!;
    expect(op.seccion.icono).toBe('operacionAcademica');
    expect(op.seccion.color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(m.coordinaciones[0].seccion.icono).toBe('');
    expect(m.lideres.map((l) => [l.nombre, l.coordinacion])).toEqual([
      ['Diana', 'area-area-sin-emblema'],
      ['Beto', 'especializaciones'],
      ['Ana', 'operacionAcademica'],
      ['Carla', ''],
    ]);
  });

  describe('subcoordinaciones (escuelas de Operación Académica)', () => {
    const coordinadorIngenieria = {
      personId: '601',
      fullName: 'COORDINADOR SINTÉTICO',
      roleName: 'COORDINADOR ESCUELA DE INGENIERIA',
    };

    it('estructural primero: el superior que encabeza la escuela da icono y color; su escuela registrada distinta se conserva como grupo', () => {
      const m = construir(
        [docente('10', ['1'])],
        [
          lider('1', {
            schoolName: 'TRANSVERSALES',
            superiores: [
              { personId: '50', fullName: 'LITE INTERMEDIO', roleName: 'LITE' },
              coordinadorIngenieria,
            ],
          }),
        ],
      );
      expect(m.subcoordinaciones).toEqual([
        {
          clave: 'operacionAcademica-escuelaIngenierias',
          coordinacion: 'operacionAcademica',
          seccion: {
            nombre: 'Escuela de Ingenierías',
            corto: 'Ingenierías',
            icono: 'escuelaIngenierias',
            color: '#bc4c00',
          },
        },
      ]);
      expect(m.lideres[0]).toMatchObject({
        coordinacion: 'operacionAcademica',
        subcoordinacion: 'operacionAcademica-escuelaIngenierias',
        grupo: 'Transversales',
      });
    });

    it('el propio coordinador de escuela pertenece a su escuela', () => {
      const m = construir(
        [docente('10', ['601'])],
        [lider('601', { roleName: 'COORDINADOR ESCUELA INGENIERIA', schoolName: '' })],
      );
      expect(m.lideres[0].subcoordinacion).toBe('operacionAcademica-escuelaIngenierias');
    });

    it('sin superior identificado: por su escuela registrada, y el grupo toma el nombre de la escuela', () => {
      const m = construir(
        [docente('10', ['1'])],
        [lider('1', { schoolName: 'NEGOCIOS' })],
      );
      expect(m.lideres[0]).toMatchObject({
        subcoordinacion: 'operacionAcademica-escuelaNegocios',
        grupo: 'Escuela de Negocios',
      });
      expect(m.subcoordinaciones[0].seccion.color).toBe('#d7502c');
    });

    it('solo dentro de su coordinación: en Especializaciones no hay subcoordinación aunque la escuela coincida o el superior sea coordinador de escuela', () => {
      const m = construir(
        [docente('10', ['1'])],
        [
          lider('1', {
            coordinacionArea: 'ESPECIALIZACIONES',
            schoolName: 'INGENIERIA',
            superiores: [coordinadorIngenieria],
          }),
        ],
      );
      expect(m.lideres[0].subcoordinacion).toBe('');
      expect(m.subcoordinaciones).toEqual([]);
    });

    it('orden: coordinación → escuela (por nombre; sin escuela al final) → grupo → nombre', () => {
      const m = construir(
        [docente('10', ['1']), docente('11', ['2']), docente('12', ['3']), docente('13', ['4'])],
        [
          lider('1', { fullName: 'ANA', schoolName: 'NEGOCIOS' }),
          lider('2', { fullName: 'BETO', schoolName: 'SIN ESCUELA CONOCIDA' }),
          lider('3', { fullName: 'CARLA', schoolName: 'BELLAS ARTES' }),
          lider('4', { fullName: 'DIANA', schoolName: 'INGENIERIA' }),
        ],
      );
      expect(m.subcoordinaciones.map((s) => s.seccion.nombre)).toEqual([
        'Escuela de Bellas Artes',
        'Escuela de Ingenierías',
        'Escuela de Negocios',
      ]);
      expect(m.lideres.map((l) => l.nombre)).toEqual(['Carla', 'Diana', 'Ana', 'Beto']);
    });
  });

  it('docentes de cada líder y sin líder ordenados por nombre', () => {
    const m = construir(
      [
        docente('10', ['1'], { fullName: 'ZULMA' }),
        docente('11', ['1'], { fullName: 'ÁLVARO' }),
        docente('12', [], { fullName: 'MARÍA' }),
        docente('13', [], { fullName: 'BRUNO' }),
      ],
      [lider('1')],
    );
    expect(m.lideres[0].docentes.map((d) => d.nombre)).toEqual(['Álvaro', 'Zulma']);
    expect(m.sinLider.map((d) => d.nombre)).toEqual(['Bruno', 'María']);
  });

  it('un docente repetido en la fuente se toma una sola vez', () => {
    const m = construir([docente('10', ['1']), docente('10', ['1'])], [lider('1')]);
    expect(m.totalDocentes).toBe(1);
    expect(m.lideres[0].docentes).toHaveLength(1);
  });

  it('textos de portada y sin líder aprobados (sin marca «Borrador»); fechas en hora de Colombia', () => {
    const m = construir([docente('10', [])], []);
    expect(Object.keys(m.textos).sort()).toEqual(['docentesPortada', 'docentesSinLider']);
    expect(Object.values(m.textos).every((t) => t.aprobado === true)).toBe(true);
    expect(m.fecha).toBe('11 de diciembre de 2026');
    expect(m.fechaCorta).toBe('11-dic-2026');
    expect(m.lideres).toEqual([]);
  });
});
