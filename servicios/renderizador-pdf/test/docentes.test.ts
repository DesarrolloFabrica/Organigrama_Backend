/**
 * Contrato organigrama-pdf-docentes/1 (docentes por líder, sin fotos):
 * validación estricta y render de punta a punta con Chromium real.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { CONTRATO_DOCENTES, ErrorContrato, validarSolicitud, type PdfDocentesModel } from '../src/contrato';
import { arrancar, clavesPrueba, configPrueba, formularioDocentes, modeloDocentes, PNG_1X1, token } from './ayudas';

const ICONOS = new Set(['direccion', 'operacionAcademica', 'especializaciones', 'escuelaIngenierias', 'escuelaNegocios']);
const solicitud = (cambiar?: (m: PdfDocentesModel) => void, fotos: Record<string, unknown> = {}) => {
  const m = modeloDocentes();
  cambiar?.(m);
  return { contrato: CONTRATO_DOCENTES, modelo: m, fotos };
};
const rechaza = (dato: unknown, ruta: RegExp) =>
  assert.throws(() => validarSolicitud(dato, ICONOS), (e: unknown) => e instanceof ErrorContrato && ruta.test(e.ruta));

test('docentes: un modelo válido pasa', () => {
  const s = validarSolicitud(solicitud(), ICONOS);
  assert.equal(s.contrato, CONTRATO_DOCENTES);
  assert.equal((s.modelo as PdfDocentesModel).lideres.length, 3);
});

test('docentes: no admite fotos', () => rechaza(solicitud(undefined, { '1001': { grande: false } }), /^fotos$/));
test('docentes: tipo obligatorio', () =>
  rechaza(solicitud((m) => ((m as { tipo: string }).tipo = 'organigrama')), /modelo\.tipo/));
test('docentes: el total debe coincidir con los docentes distintos', () =>
  rechaza(solicitud((m) => (m.totalDocentes += 1)), /modelo\.totalDocentes/));
test('docentes: líder repetido', () =>
  rechaza(solicitud((m) => (m.lideres[1].id = m.lideres[0].id)), /modelo\.lideres\[1\]\.id/));
test('docentes: líder sin docentes', () =>
  rechaza(solicitud((m) => (m.lideres[0].docentes = [])), /modelo\.lideres\[0\]\.docentes/));
test('docentes: docente repetido bajo el mismo líder', () =>
  rechaza(solicitud((m) => m.lideres[0].docentes.push({ ...m.lideres[0].docentes[0] })), /modelo\.lideres\[0\]\.docentes\[4\]\.id/));
test('docentes: un docente con dos líderes cuenta una vez', () => {
  const dato = solicitud((m) => m.lideres[1].docentes.push({ ...m.lideres[0].docentes[0] }));
  assert.doesNotThrow(() => validarSolicitud(dato, ICONOS));
});
test('docentes: id, textos y caracteres de control', () => {
  rechaza(solicitud((m) => (m.lideres[0].docentes[0].id = 'x1')), /docentes\[0\]\.id/);
  rechaza(solicitud((m) => (m.lideres[0].docentes[0].nombre = 'a\u0007b')), /docentes\[0\]\.nombre/);
  rechaza(solicitud((m) => (m.lideres[0].cargo = 'x'.repeat(301))), /lideres\[0\]\.cargo/);
  rechaza(solicitud((m) => ((m.lideres[0] as { inactivo: unknown }).inactivo = 'no')), /lideres\[0\]\.inactivo/);
});
test('docentes: coordinaciones (identidad) validadas', () => {
  rechaza(solicitud((m) => (m.coordinaciones[0].seccion.icono = 'inventado')), /coordinaciones\[0\]\.seccion\.icono/);
  rechaza(solicitud((m) => (m.coordinaciones[0].seccion.color = 'rojo')), /coordinaciones\[0\]\.seccion\.color/);
  rechaza(solicitud((m) => (m.coordinaciones[1].clave = m.coordinaciones[0].clave)), /coordinaciones\[1\]\.clave/);
  rechaza(solicitud((m) => (m.lideres[0].coordinacion = 'fabrica')), /lideres\[0\]\.coordinacion/);
  // Un líder fuera de las coordinaciones ('') es válido.
  assert.doesNotThrow(() =>
    validarSolicitud(
      solicitud((m) => {
        m.lideres[0].coordinacion = '';
        m.lideres[0].subcoordinacion = '';
      }),
      ICONOS,
    ),
  );
});
test('docentes: subcoordinaciones (escuelas) validadas', () => {
  rechaza(solicitud((m) => (m.subcoordinaciones[0].seccion.icono = 'inventado')), /subcoordinaciones\[0\]\.seccion\.icono/);
  rechaza(solicitud((m) => (m.subcoordinaciones[1].clave = m.subcoordinaciones[0].clave)), /subcoordinaciones\[1\]\.clave/);
  rechaza(solicitud((m) => (m.subcoordinaciones[0].clave = 'operacionAcademica')), /subcoordinaciones\[0\]\.clave/);
  rechaza(solicitud((m) => (m.subcoordinaciones[0].coordinacion = 'fabrica')), /subcoordinaciones\[0\]\.coordinacion/);
  rechaza(solicitud((m) => (m.lideres[0].subcoordinacion = 'operacionAcademica-inventada')), /lideres\[0\]\.subcoordinacion/);
  // La escuela debe ser de la coordinación del líder.
  rechaza(solicitud((m) => (m.lideres[0].coordinacion = 'especializaciones')), /lideres\[0\]\.subcoordinacion/);
  // Sin subcoordinaciones también es válido (p. ej. solo Especializaciones).
  assert.doesNotThrow(() =>
    validarSolicitud(
      solicitud((m) => {
        m.subcoordinaciones = [];
        for (const l of m.lideres) l.subcoordinacion = '';
      }),
      ICONOS,
    ),
  );
});

/* ── Render de punta a punta ─────────────────────────────────────────── */

const { privada, rutaPublica } = clavesPrueba();
let srv: Awaited<ReturnType<typeof arrancar>>;
const enviar = (cuerpo: BodyInit) =>
  fetch(`${srv.url}/v1/render`, { method: 'POST', headers: { Authorization: `Bearer ${token(privada)}` }, body: cuerpo });

before(async () => {
  srv = await arrancar(configPrueba(rutaPublica, { maxBytes: 1024 * 1024 }));
});
after(() => srv.cerrar());

test('docentes: render con continuación, índice y sin líder, sin avisos de maquetación', async () => {
  // 130 docentes en el primer líder: no caben en una página (≈ 50 por página).
  const modelo = modeloDocentes({ lideres: 6, porLider: 9, primero: 130, sinLider: 7 });
  modelo.lideres[1].docentes[0].nombre = 'María de los Ángeles Rodríguez Fernández de Castro Villamizar';
  const r = await enviar(formularioDocentes(modelo));
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal(r.headers.get('x-pdf-contrato'), CONTRATO_DOCENTES);
  assert.equal(r.headers.get('x-pdf-avisos'), '0');
  assert.equal(r.headers.get('x-pdf-fotos'), '0');
  assert.equal(r.headers.get('x-pdf-solicitudes-bloqueadas'), '0');
  // Portada + índice + al menos 3 páginas de lista.
  assert.ok(Number(r.headers.get('x-pdf-paginas')) >= 5, `páginas: ${r.headers.get('x-pdf-paginas')}`);
  assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0, 5).toString('latin1'), '%PDF-');
});

test('docentes: una parte «foto» se rechaza con 400', async () => {
  const r = await enviar(formularioDocentes(modeloDocentes(), (fd) => fd.append('foto', new Blob([new Uint8Array(PNG_1X1)]), '1001')));
  assert.equal(r.status, 400);
  assert.equal(((await r.json()) as { codigo: string }).codigo, 'PDF_SOLICITUD_INVALIDA');
});

test('docentes: muchos líderes reparten el índice en varias páginas sin avisos', async () => {
  const r = await enviar(formularioDocentes(modeloDocentes({ lideres: 120, porLider: 2, sinLider: 0 })));
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal(r.headers.get('x-pdf-avisos'), '0');
});
