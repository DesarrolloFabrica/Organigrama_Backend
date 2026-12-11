/**
 * Prueba de CONTRATO entre el backend y el renderizador independiente:
 * un modelo construido por el backend (todas las áreas con icono, equipos,
 * un área sin icono, anexo y nombres con tildes y apóstrofos) debe pasar la
 * validación ESTRICTA del renderizador (servicios/renderizador-pdf/src/contrato.ts)
 * con la lista de iconos de su plantilla. Si alguien cambia el modelo en un
 * lado y no en el otro, esta prueba falla antes de llegar a QA.
 * Datos sintéticos.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CONTRATO,
  CONTRATO_DOCENTES,
  type PdfDocentesModel as PdfDocentesModelRender,
  type PdfDocumentModel as PdfDocumentModelRender,
  validarSolicitud,
} from '../../../servicios/renderizador-pdf/src/contrato';
import { AREA_COORDINATION_EMBLEMS } from '../html-export/coordination-emblems.config';
import type { CoordinationPlacement } from '../org-chart-directory-coordinations';
import { construirModeloDocentes } from './pdf-docentes.builder';
import { CONTRATO_RENDER, CONTRATO_RENDER_DOCENTES } from './pdf-render.client';
import {
  construirEstructuraPdf,
  personasDelDocumento,
  type PdfFuentePersona,
} from './pdf-structure.builder';

const ICONOS = new Set(
  Object.keys(
    (
      JSON.parse(
        readFileSync(
          join(
            __dirname,
            '../../../servicios/renderizador-pdf/plantilla/iconos/iconos.json',
          ),
          'utf8',
        ),
      ) as { iconos: Record<string, unknown> }
    ).iconos,
  ),
);

function modeloCompleto() {
  const personas: PdfFuentePersona[] = [];
  const placements: CoordinationPlacement[] = [];
  let siguiente = 100;
  const agregar = (
    id: string,
    jefe: string | null,
    areaName: string,
    fullName: string,
    roleName: string,
    schoolName = '',
  ) => {
    personas.push({ personId: id, fullName, roleName, areaName, schoolName });
    placements.push({ personId: id, bossId: jefe, areaName, fullName });
  };
  const DGO = 'DIRECCION GENERAL DE OPERACIONES';
  agregar('1', null, DGO, 'RAÚL RAÍZ SINTÉTICO', 'DIRECTOR GENERAL DE OPERACIONES');
  agregar('2', '1', DGO, "Carla O'Neill Sintética", 'COORDINADOR GENERAL DE OPERACIONES');
  agregar('3', '2', DGO, 'Ana Apoyo', 'ANALISTA OPERATIVO');
  agregar('4', '1', DGO, 'Diego Directo', 'ASISTENTE DE DIRECCIÓN');
  for (const area of Object.keys(AREA_COORDINATION_EMBLEMS)) {
    const cabeza = String((siguiente += 1));
    agregar(cabeza, '2', area, `Cabeza ${area} Ñandú`, `COORDINADOR DE ${area}`);
    const lider = String((siguiente += 1));
    agregar(lider, cabeza, area, 'Líder Sintético', 'LÍDER DE DESARROLLO', 'ESCUELA DE INGENIERIAS');
    agregar(String((siguiente += 1)), lider, area, 'Miembro Sintético', 'ANALISTA', 'ESCUELA DE INGENIERIAS');
    agregar(String((siguiente += 1)), cabeza, area, 'Staff Sintético', 'PROFESIONAL');
  }
  agregar('900', '2', 'BIENESTAR', 'Cabeza Sin Icono', 'COORDINADOR DE BIENESTAR');
  agregar('901', '900', 'BIENESTAR', 'Auxiliar Sintético', 'AUXILIAR');
  agregar('950', '999', DGO, 'Persona En Anexo', 'ANALISTA DE PROYECTOS');
  return construirEstructuraPdf({
    personas,
    placements,
    rootPersonId: '1',
    versionLabel: 'Versión sintética · v1 (activa)',
    generadoEn: new Date('2026-12-02T15:00:00Z'),
  });
}

describe('contrato organigrama-pdf/1 (backend ↔ renderizador)', () => {
  it('ambos lados declaran la misma versión del contrato', () => {
    expect(CONTRATO_RENDER).toBe(CONTRATO);
  });

  it('un modelo completo del backend pasa la validación estricta del renderizador', () => {
    const modelo = modeloCompleto();
    expect(modelo.coordinaciones.length).toBeGreaterThan(5);
    expect(modelo.anexo).not.toBeNull();
    const fotos = Object.fromEntries(
      personasDelDocumento(modelo)
        .slice(0, 5)
        .map((p) => [p.id, { grande: false }]),
    );
    const s = validarSolicitud(
      JSON.parse(JSON.stringify({ contrato: CONTRATO_RENDER, modelo, fotos })),
      ICONOS,
    );
    expect((s.modelo as PdfDocumentModelRender).total).toBe(modelo.total);
    expect(Object.keys(s.fotos)).toHaveLength(5);
  });

  it('docentes: ambos lados declaran la misma versión del contrato', () => {
    expect(CONTRATO_RENDER_DOCENTES).toBe(CONTRATO_DOCENTES);
  });

  it('docentes: un modelo del backend (con líder inactivo, sin líder y docente con dos jefes) pasa la validación estricta', () => {
    const lider = (id: string, activo = true) => ({
      personId: id,
      fullName: `LÍDER ÑANDÚ ${id}`,
      roleName: 'COORDINADOR DE PROGRAMA',
      schoolName: 'ESCUELA DE INGENIERIAS',
      areaName: 'OPERACION ACADEMICA',
      activo,
      coordinacionArea: id === '1' ? 'OPERACION ACADEMICA' : 'ESPECIALIZACIONES',
      superiores: [],
    });
    const modelo = construirModeloDocentes({
      docentes: [
        { personId: '10', fullName: "ANA O'NEILL", roleName: 'DOCENTE', workSchedule: 'DOCENTES TIEMPO COMPLETO', modality: 'PRESENCIAL', bossIds: ['1'] },
        { personId: '11', fullName: 'Beto Doble', roleName: 'DOCENTE', workSchedule: null, modality: null, bossIds: ['1', '2'] },
        { personId: '12', fullName: 'CARLA SIN JEFE', roleName: 'DOCENTE', workSchedule: 'DOCENTES MEDIO TIEMPO', modality: 'VIRTUAL', bossIds: [] },
      ],
      lideres: new Map([
        ['1', lider('1')],
        ['2', lider('2', false)],
      ]),
      versionLabel: 'Versión sintética · v1 (activa)',
      generadoEn: new Date('2026-12-11T15:00:00Z'),
    });
    const s = validarSolicitud(
      JSON.parse(
        JSON.stringify({ contrato: CONTRATO_RENDER_DOCENTES, modelo, fotos: {} }),
      ),
      ICONOS,
    );
    const m = s.modelo as PdfDocentesModelRender;
    expect(m.totalDocentes).toBe(3);
    // Orden por coordinación: Especializaciones (2) antes que Operación Académica (1).
    expect(
      m.lideres.map((l) => [l.id, l.docentes.length, l.inactivo, l.coordinacion]),
    ).toEqual([
      ['2', 1, true, 'especializaciones'],
      ['1', 2, false, 'operacionAcademica'],
    ]);
    expect(m.sinLider.map((d) => d.id)).toEqual(['12']);
    expect(m.coordinaciones.map((c) => c.clave)).toEqual([
      'especializaciones',
      'operacionAcademica',
    ]);
    // Subcoordinación (escuela) solo dentro de Operación Académica.
    expect(m.subcoordinaciones.map((s) => [s.clave, s.coordinacion, s.seccion.icono])).toEqual([
      ['operacionAcademica-escuelaIngenierias', 'operacionAcademica', 'escuelaIngenierias'],
    ]);
    expect(m.lideres.map((l) => l.subcoordinacion)).toEqual([
      '',
      'operacionAcademica-escuelaIngenierias',
    ]);
  });

  it('todo icono que el backend puede asignar existe en la plantilla del renderizador', () => {
    for (const clave of new Set(Object.values(AREA_COORDINATION_EMBLEMS))) {
      expect(ICONOS.has(clave)).toBe(true);
    }
  });
});
