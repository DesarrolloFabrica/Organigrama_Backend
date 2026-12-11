/** Contrato organigrama-pdf/1: lo válido pasa; lo demás se rechaza con la ruta del campo. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONTRATO, dimensiones, ErrorContrato, tipoImagen, validarSolicitud, type PdfDocumentModel } from '../src/contrato';
import { modeloConGrupos, modeloMinimo, PNG_1X1 } from './ayudas';

const ICONOS = new Set(['direccion', 'coordinacionGeneral', 'b2b']);
const solicitud = (cambiar?: (m: ReturnType<typeof modeloMinimo>) => void, fotos: Record<string, unknown> = {}) => {
  const m = modeloMinimo();
  cambiar?.(m);
  return { contrato: CONTRATO, modelo: m, fotos };
};
const rechaza = (dato: unknown, ruta: RegExp) =>
  assert.throws(() => validarSolicitud(dato, ICONOS), (e: unknown) => e instanceof ErrorContrato && ruta.test(e.ruta));

test('un modelo válido pasa', () => {
  assert.equal((validarSolicitud(solicitud(undefined, { '4': { grande: false } }), ICONOS).modelo as PdfDocumentModel).total, 4);
});

test('versión de contrato distinta', () => rechaza({ ...solicitud(), contrato: 'organigrama-pdf/0' }, /solicitud\.contrato/));
test('id de persona no numérico (p. ej. ruta o URL)', () => rechaza(solicitud((m) => (m.coordinaciones[0].staff[0].id = '../etc/passwd')), /staff\[0\]\.id/));
test('icono fuera de la lista blanca', () => rechaza(solicitud((m) => (m.coordinaciones[0].seccion.icono = 'http://x/y.png')), /seccion\.icono/));
test('color con CSS arbitrario', () => rechaza(solicitud((m) => (m.coordinaciones[0].seccion.color = 'red;background:url(http://x)')), /seccion\.color/));
test('texto demasiado largo', () => rechaza(solicitud((m) => (m.coordinaciones[0].staff[0].cargo = 'x'.repeat(400))), /cargo/));
test('caracteres de control', () => rechaza(solicitud((m) => (m.coordinaciones[0].staff[0].nombre = 'a\u0007b')), /nombre/));
test('clave de coordinación con caracteres no admitidos', () => rechaza(solicitud((m) => (m.coordinaciones[0].clave = 'b2b"><img')), /clave/));
test('foto de una persona que no está en el modelo', () => rechaza(solicitud(undefined, { '999': { grande: false } }), /fotos\[999\]/));
test('tipos incorrectos', () => rechaza(solicitud((m) => ((m as unknown as { total: string }).total = 'mucho')), /modelo\.total/));
test('equipos demasiado anidados', () => {
  rechaza(
    solicitud((m) => {
      let e = { lider: { id: '10', nombre: 'L', cargo: 'C', foto: false }, nombre: 'E', icono: '', color: '', miembros: [], subequipos: [] as unknown[], total: 1, nivel: 1 };
      const raiz = e;
      for (let i = 0; i < 14; i += 1) {
        const n = { ...e, lider: { ...e.lider, id: String(20 + i) }, subequipos: [] as unknown[] };
        e.subequipos.push(n);
        e = n;
      }
      m.coordinaciones[0].equipos = [raiz as never];
    }),
    /subequipos/,
  );
});

test('tipoImagen y dimensiones por cabecera (sin decodificar)', () => {
  assert.equal(tipoImagen(PNG_1X1), 'image/png');
  assert.deepEqual(dimensiones(PNG_1X1), { ancho: 1, alto: 1 });
  assert.equal(tipoImagen(Buffer.from('<svg onload=alert(1)>')), null);
  // PNG que declara 100000×100000 (bomba de descompresión): se lee sin decodificar.
  const bomba = Buffer.from(PNG_1X1);
  bomba.writeUInt32BE(100000, 16);
  bomba.writeUInt32BE(100000, 20);
  assert.deepEqual(dimensiones(bomba), { ancho: 100000, alto: 100000 });
});

test('grupos funcionales: partición exacta de los miembros (fase 7.1)', () => {
  const ICONOS_F = new Set([...ICONOS, 'fabrica', 'fabricaDesarrollo']);
  const base = () => modeloConGrupos();
  const valida = (m: ReturnType<typeof base>) => validarSolicitud({ contrato: CONTRATO, modelo: m, fotos: {} }, ICONOS_F);
  assert.equal((valida(base()).modelo as PdfDocumentModel).coordinaciones[0].equipos[0].grupos?.length, 3);
  const falla = (cambiar: (g: NonNullable<ReturnType<typeof base>['coordinaciones'][0]['equipos'][0]['grupos']>) => void, motivo: RegExp) => {
    const m = base();
    cambiar(m.coordinaciones[0].equipos[0].grupos!);
    assert.throws(() => valida(m), (e: unknown) => e instanceof ErrorContrato && motivo.test(e.message));
  };
  falla((g) => (delete g[0].subgrupos, g[0].ids.pop()), /no incluyen a todos/);
  falla((g) => g[1].ids.push('11'), /repetida/);
  falla((g) => g[0].ids.push('99'), /no es miembro/);
  // Subdivisiones visuales (fase 7.2): partición ordenada de los ids del grupo.
  falla((g) => g[0].subgrupos!.pop(), /partición ordenada/);
  falla((g) => g[0].subgrupos!.reverse(), /partición ordenada/);
  falla((g) => (g[0].subgrupos![1].ids = []), /subdivisión vacía/);
  falla((g) => (g[1].subgrupos![1].clave = 'edicion'), /clave repetida/);
  falla((g) => (g[0].nombreVisible = 'x'.repeat(500)), /más de/);
  falla((g) => (g[2].ids = []), /grupo vacío/);
  falla((g) => ((g[0] as { tipo: string }).tipo = 'jerarquico'), /tipo no admitido/);
  falla((g) => (g[1].clave = 'agrupador-1'), /clave repetida/);
  falla((g) => (g[0].clave = 'x"><img'), /formato/);
});
