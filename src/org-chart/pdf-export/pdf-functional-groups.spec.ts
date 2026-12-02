/**
 * Agrupación funcional (fase 7.1). Datos SINTÉTICOS: nombres ficticios; los
 * ids de agrupador y de cargo son los del catálogo (no de personas).
 *
 *   1  Raíz (Dirección)
 *   └─ 2  Coordinación General
 *      ├─ 20 Cabeza Fábrica
 *      │  ├─ 21 Líder A (agrupador DESARROLLO)
 *      │  │   ├─ 22 desarrollador        (agrupador 1, cargo 1)
 *      │  │   ├─ 23 desarrollador IA     (agrupador 1, cargo 46)
 *      │  │   ├─ 24 editor de video      (agrupador 4, cargo 217)
 *      │  │   ├─ 25 realizador           (sin agrupador, cargo 76) → por cargo
 *      │  │   └─ 26 cargo nuevo          (sin agrupador, cargo 999) → por clasificar
 *      │  └─ 30 Líder B
 *      │      ├─ 31 analista de diseño   (agrupador 3, cargo 17)
 *      │      ├─ 32 analista de diseño   (agrupador 4, cargo 17) → por confirmar
 *      │      └─ 33 GIF                  (agrupador 2, cargo 69)
 *      │  └─ 40 Líder C (una sola función: sin grupos)
 *      │      ├─ 41 analista (agrupador 3, cargo 17)
 *      │      └─ 42 UX/UI    (agrupador 3, cargo 44)
 *      └─ 50 Cabeza Op. Académica
 *         └─ 51 Líder de escuela (agrupador 9) → 52, 53 (agrupadores distintos: NO se agrupa)
 */
import type { CoordinationPlacement } from '../org-chart-directory-coordinations';
import type { PdfEquipo } from './pdf-document.model';
import {
  PDF_AGRUPACION_FUNCIONAL,
  clasificarFuncional,
} from './pdf-functional-groups.config';
import {
  construirEstructuraPdf,
  type PdfFuentePersona,
} from './pdf-structure.builder';

const DGO = 'DIRECCION GENERAL DE OPERACIONES';
const FAB = 'FABRICA Y DESARROLLO';
const OA = 'OPERACION ACADEMICA';
const ESC: Record<string, string> = {
  '1': 'DESARROLLO',
  '2': 'CREACION DE CONTENIDOS ACADEMICOS',
  '3': 'DISEÑADORES DE CONTENIDO (ANALISTAS)',
  '4': 'PRODUCCION AUDIOVISUAL DE CONTENIDO (EDITORES Y PRESENTADORAS)',
  '9': 'INGENIERIA',
  '10': 'TRANSVERSALES',
};

type Fila = [id: string, jefe: string | null, area: string, nombre: string, cargo: string, escuela: string | null, cargoId: string | null];
const FILAS: Fila[] = [
  ['1', null, DGO, 'Raíz Sintética', 'DIRECTOR DE OPERACIONES', null, null],
  ['2', '1', DGO, 'Coordinación Sintética', 'COORDINADOR GENERAL DE OPERACIONES', null, null],
  ['20', '2', FAB, 'Cabeza Fábrica', 'COORDINADOR DE FABRICA CONTENIDO Y DESARROLLO', null, '200'],
  ['21', '20', FAB, 'Alfa Líder', 'LIDER DE DESARROLLO', '1', '163'],
  ['22', '21', FAB, 'Beto Dev', 'DESARROLLADOR FULLSTACK', '1', '1'],
  ['23', '21', FAB, 'Ceci Ia', 'DESARROLLADOR IA', '1', '46'],
  ['24', '21', FAB, 'Dani Editor', 'EDITOR DE VIDEOS', '4', '217'],
  ['25', '21', FAB, 'Eva Realiza', 'REALIZADOR AUDIOVISUAL', null, '76'],
  ['26', '21', FAB, 'Fede Nuevo', 'CARGO QUE NO EXISTIA', null, '999'],
  ['30', '20', FAB, 'Gina Líder', 'LIDER DE CONTENIDOS ACADEMICOS', null, '164'],
  ['31', '30', FAB, 'Hugo Analista', 'ANALISTA DE DISEÑO', '3', '17'],
  ['32', '30', FAB, 'Iris Analista', 'ANALISTA DE DISEÑO', '4', '17'],
  ['33', '30', FAB, 'Juan Gif', 'GIF MATEMATICAS', '2', '69'],
  ['40', '20', FAB, 'Kati Líder', 'LIDER DE DISEÑO', '3', null],
  ['41', '40', FAB, 'Luis Analista', 'ANALISTA DE DISEÑO', '3', '17'],
  ['42', '40', FAB, 'Mara Ux', 'DISEÑADOR UX/UI', '3', '44'],
  ['50', '2', OA, 'Cabeza Académica', 'COORDINADOR DE OPERACIÓN ACADEMICA', null, null],
  ['51', '50', OA, 'Nora Escuela', 'COORDINADOR ESCUELA INGENIERIAS', '9', null],
  ['52', '51', OA, 'Oto Profesional', 'PROFESIONAL', '9', null],
  ['53', '51', OA, 'Pia Profesional', 'PROFESIONAL', '10', null],
];

function modelo() {
  const personas: PdfFuentePersona[] = FILAS.map(([personId, , areaName, fullName, roleName, escuela, cargoId]) => ({
    personId,
    fullName,
    roleName,
    areaName,
    schoolName: escuela ? ESC[escuela] : '',
    schoolId: escuela,
    roleId: cargoId,
  }));
  const placements: CoordinationPlacement[] = FILAS.map(([personId, bossId, areaName, fullName]) => ({ personId, bossId, areaName, fullName }));
  return construirEstructuraPdf({ personas, placements, rootPersonId: '1', versionLabel: 'Versión sintética', generadoEn: new Date('2026-12-02T15:00:00Z') });
}

const fabrica = () => modelo().coordinaciones.find((c) => c.clave === 'fabrica')!;
const equipoDe = (equipos: PdfEquipo[], liderId: string) => equipos.find((e) => e.lider.id === liderId)!;

describe('clasificarFuncional (fuentes en orden de prioridad)', () => {
  const config = PDF_AGRUPACION_FUNCIONAL.fabrica;
  it('1. agrupador oficial', () => {
    expect(clasificarFuncional(config, { agrupadorId: '1', cargoId: '1' })).toEqual({ tipo: 'funcional', agrupadorId: '1', fuente: 'agrupador' });
  });
  it('2. sin agrupador: por id de cargo', () => {
    expect(clasificarFuncional(config, { agrupadorId: null, cargoId: '217' })).toEqual({ tipo: 'funcional', agrupadorId: '4', fuente: 'cargo' });
  });
  it('agrupador y cargo contradictorios → por confirmar (no se elige uno)', () => {
    expect(clasificarFuncional(config, { agrupadorId: '4', cargoId: '17' })).toEqual({ tipo: 'por-confirmar', agrupadorId: '4', cargoSugiere: '3' });
  });
  it('cargo nuevo sin agrupador → por clasificar', () => {
    expect(clasificarFuncional(config, { agrupadorId: null, cargoId: '999' })).toEqual({ tipo: 'por-clasificar' });
    expect(clasificarFuncional(config, { agrupadorId: '77', cargoId: null })).toEqual({ tipo: 'por-clasificar' });
  });
  it('la configuración no contiene ids de personas, solo catálogos', () => {
    const texto = JSON.stringify(PDF_AGRUPACION_FUNCIONAL);
    expect(texto).not.toMatch(/nombre"?\s*:\s*"[A-Z ]{6,}/);
    expect(Object.keys(PDF_AGRUPACION_FUNCIONAL)).toEqual(['fabrica']);
  });
});

describe('construirEstructuraPdf con agrupación funcional (solo Fábrica)', () => {
  it('equipo con varias funciones: grupos por agrupador, por cargo y pendientes; el líder sigue a cargo de todos', () => {
    const a = equipoDe(fabrica().equipos, '21');
    expect(a.lider.id).toBe('21');
    expect(a.nombre).toBe('Equipo de Alfa');
    expect(a.miembros.map((m) => m.id).sort()).toEqual(['22', '23', '24', '25', '26']);
    expect(a.grupos).toEqual([
      { clave: 'agrupador-1', nombre: 'Desarrollo', tipo: 'funcional', ids: ['22', '23'] },
      { clave: 'agrupador-4', nombre: 'Producción Audiovisual de Contenido (Editores y Presentadoras)', tipo: 'funcional', ids: ['24', '25'] },
      { clave: 'por-clasificar', nombre: 'Por clasificar', tipo: 'por-clasificar', ids: ['26'] },
    ]);
    expect(a.total).toBe(6);
  });

  it('contradicción entre fuentes → «Clasificación por confirmar»; el nombre del agrupador sale de la base', () => {
    const b = equipoDe(fabrica().equipos, '30');
    expect(b.nombre).toBe('Equipo de Gina');
    expect(b.grupos?.map((g) => [g.nombre, g.ids])).toEqual([
      ['Diseñadores de Contenido (Analistas)', ['31']],
      ['Creación de Contenidos Académicos', ['33']],
      ['Clasificación por confirmar', ['32']],
    ]);
  });

  it('equipo de una sola función: sin grupos y con el nombre de la regla 8 de siempre', () => {
    const c = equipoDe(fabrica().equipos, '40');
    expect(c.grupos).toBeUndefined();
    // Regla 8: el agrupador que el líder «abre» (core.school), sin cambios por la fase 7.1.
    expect(c.nombre).toBe('Diseñadores de Contenido (Analistas)');
  });

  it('partición exacta: nadie falta, nadie se repite; conteos sin cambios', () => {
    const f = fabrica();
    for (const e of f.equipos) {
      if (!e.grupos) continue;
      const ids = e.grupos.flatMap((g) => g.ids);
      expect(new Set(ids).size).toBe(ids.length);
      expect([...ids].sort()).toEqual(e.miembros.map((m) => m.id).sort());
    }
    expect(f.personas).toBe(1 + 6 + 4 + 3);
    expect(f.numEquipos).toBe(3);
  });

  it('otras coordinaciones no cambian: Operación Académica idéntica con o sin datos de agrupación', () => {
    const conDatos = modelo().coordinaciones.find((c) => c.clave === 'operacionAcademica')!;
    const personas: PdfFuentePersona[] = FILAS.map(([personId, , areaName, fullName, roleName, escuela]) => ({ personId, fullName, roleName, areaName, schoolName: escuela ? ESC[escuela] : '' }));
    const placements: CoordinationPlacement[] = FILAS.map(([personId, bossId, areaName, fullName]) => ({ personId, bossId, areaName, fullName }));
    const sinDatos = construirEstructuraPdf({ personas, placements, rootPersonId: '1', versionLabel: 'Versión sintética', generadoEn: new Date('2026-12-02T15:00:00Z') })
      .coordinaciones.find((c) => c.clave === 'operacionAcademica')!;
    expect(conDatos).toEqual(sinDatos);
    expect(conDatos.equipos[0].grupos).toBeUndefined();
  });

  it('sin datos de agrupador ni cargo (fuente antigua): todo como antes', () => {
    const personas: PdfFuentePersona[] = FILAS.map(([personId, , areaName, fullName, roleName]) => ({ personId, fullName, roleName, areaName, schoolName: '' }));
    const placements: CoordinationPlacement[] = FILAS.map(([personId, bossId, areaName, fullName]) => ({ personId, bossId, areaName, fullName }));
    const m = construirEstructuraPdf({ personas, placements, rootPersonId: '1', versionLabel: 'x', generadoEn: new Date() });
    for (const e of m.coordinaciones.find((c) => c.clave === 'fabrica')!.equipos) expect(e.grupos).toBeUndefined();
  });
});
