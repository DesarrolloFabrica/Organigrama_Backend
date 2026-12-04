/**
 * Textos institucionales del PDF (fase 8A): la aprobación de los diez textos
 * debe ser un CAMBIO LOCALIZADO en pdf-texts.config.ts (`texto` y
 * `aprobado`), sin tocar el constructor del modelo ni el renderizador.
 * Datos sintéticos.
 */
import type { CoordinationPlacement } from '../org-chart-directory-coordinations';
import {
  construirEstructuraPdf,
  type PdfFuentePersona,
} from './pdf-structure.builder';
import { PDF_TEXTOS, PDF_TEXTO_PENDIENTE } from './pdf-texts.config';

/** Las diez secciones con texto institucional (claves de pdf-sections.config.ts). */
const SECCIONES = [
  'direccion',
  'coordinacionGeneral',
  'operacionAcademica',
  'fabrica',
  'b2b',
  'homologaciones',
  'practicas',
  'proyeccionSocial',
  'saberPro',
  'especializaciones',
];
/** Límite de texto del contrato organigrama-pdf/1 (LIMITES_MODELO.texto del renderizador). */
const LIMITE_TEXTO = 2000;

describe('textos institucionales del PDF (configuración localizada)', () => {
  it('las diez secciones y el anexo tienen texto, marca de aprobación y fuente', () => {
    for (const clave of [...SECCIONES, 'anexo']) {
      const t = PDF_TEXTOS[clave];
      expect(t).toBeDefined();
      expect(typeof t.texto).toBe('string');
      expect(t.texto.trim().length).toBeGreaterThan(0);
      expect(t.texto.length).toBeLessThanOrEqual(LIMITE_TEXTO);
      // Sin cifras (las ponen los indicadores); «B2B» es una sigla, no una cifra.
      expect(t.texto).not.toMatch(/\b\d+\b/);
      expect(typeof t.aprobado).toBe('boolean');
      expect(t.base.trim().length).toBeGreaterThan(0);
    }
    expect(Object.keys(PDF_TEXTOS).sort()).toEqual(
      [...SECCIONES, 'anexo'].sort(),
    );
  });

  it('fase 8E.2: las diez descripciones están aprobadas y el anexo sigue pendiente', () => {
    for (const clave of SECCIONES)
      expect(PDF_TEXTOS[clave].aprobado).toBe(true);
    expect(PDF_TEXTOS.anexo.aprobado).toBe(false);
  });

  it('el modelo copia texto y aprobación tal cual de la configuración (la marca «Borrador» depende solo de `aprobado`)', () => {
    const DGO = 'DIRECCION GENERAL DE OPERACIONES';
    const filas: Array<[string, string | null, string, string, string]> = [
      ['1', null, DGO, 'Raíz Sintética', 'DIRECTOR DE OPERACIONES'],
      [
        '2',
        '1',
        DGO,
        'Coordinación Sintética',
        'COORDINADOR GENERAL OPERACIONES',
      ],
      [
        '3',
        '2',
        'FABRICA Y DESARROLLO',
        'Cabeza Sintética',
        'COORDINADOR SINTÉTICO',
      ],
      [
        '4',
        '3',
        'FABRICA Y DESARROLLO',
        'Persona Sintética',
        'ANALISTA SINTÉTICO',
      ],
      ['5', '2', 'SABER PRO', 'Cabeza Dos', 'COORDINADOR SINTÉTICO'],
    ];
    const personas: PdfFuentePersona[] = filas.map(
      ([personId, , areaName, fullName, roleName]) => ({
        personId,
        fullName,
        roleName,
        areaName,
        schoolName: '',
      }),
    );
    const placements: CoordinationPlacement[] = filas.map(
      ([personId, bossId, areaName, fullName]) => ({
        personId,
        bossId,
        areaName,
        fullName,
      }),
    );
    const m = construirEstructuraPdf({
      personas,
      placements,
      rootPersonId: '1',
      versionLabel: 'x',
      generadoEn: new Date('2026-12-03T12:00:00Z'),
    });
    for (const clave of [
      'direccion',
      'coordinacionGeneral',
      'fabrica',
      'saberPro',
    ]) {
      expect(m.textos[clave]).toEqual({
        texto: PDF_TEXTOS[clave].texto,
        aprobado: PDF_TEXTOS[clave].aprobado,
      });
      expect(m.textos[clave].texto).not.toBe(PDF_TEXTO_PENDIENTE);
    }
  });
});
