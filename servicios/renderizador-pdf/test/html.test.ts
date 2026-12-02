/**
 * HTML del documento: los datos no pueden romper el <script> que los contiene
 * ni inyectar marcado; la CSP deja la página sin red.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { construirHtmlPdf, jsonSeguroParaScript, PDF_CSP } from '../src/html';
import type { PdfDocumentModel } from '../src/contrato';
import type { PdfRecursos } from '../src/plantilla';
import { modeloMinimo } from './ayudas';

const RECURSOS: PdfRecursos = { iconos: {}, iconosChicos: {}, siluetas: {}, logo: '', logoClaro: '' };

function modelo(nombre: string): PdfDocumentModel {
  const m = modeloMinimo();
  m.direccion.responsable = { id: '1', nombre, cargo: 'CARGO', foto: false };
  return m;
}

test('jsonSeguroParaScript escapa < y U+2028/U+2029 y sigue siendo JSON equivalente', () => {
  const valor = { a: '</script><img src=x onerror=alert(1)>', b: `x${String.fromCharCode(0x2028)}y${String.fromCharCode(0x2029)}z` };
  const json = jsonSeguroParaScript(valor);
  assert.ok(!json.includes('<'));
  assert.ok(!json.includes(String.fromCharCode(0x2028)));
  assert.ok(!json.includes(String.fromCharCode(0x2029)));
  assert.deepEqual(JSON.parse(json), valor);
});

test('un nombre malicioso no cierra la etiqueta de datos ni agrega scripts', () => {
  const html = construirHtmlPdf({ estilos: '.x{}', script: 'window.__P=1;', modelo: modelo('Ana </script><script>alert(1)</script>'), recursos: RECURSOS, fotos: { '1': 'data:image/jpeg;base64,AAAA' } });
  assert.equal(html.match(/<script/g)?.length, 2); // datos JSON + plantilla
  assert.equal(html.match(/<\/script>/g)?.length, 2);
  const datos = /<script type="application\/json" id="pdf-datos">([\s\S]*?)<\/script>/.exec(html)![1];
  const parsed = JSON.parse(datos) as { modelo: PdfDocumentModel };
  assert.equal(parsed.modelo.direccion.responsable?.nombre, 'Ana </script><script>alert(1)</script>');
});

test('CSP sin red: solo data: para imágenes y fuentes, sin conexiones', () => {
  const html = construirHtmlPdf({ estilos: '', script: '', modelo: modelo('Ana'), recursos: RECURSOS, fotos: {} });
  assert.ok(html.includes(`content="${PDF_CSP}"`));
  assert.ok(PDF_CSP.includes("default-src 'none'"));
  assert.ok(PDF_CSP.includes("connect-src 'none'"));
  assert.ok(!/https?:/.test(PDF_CSP));
  assert.ok(!/(src|href)=["']https?:/i.test(html));
});

test('título del documento desde el modelo, escapado', () => {
  const m = modelo('Ana');
  m.direccion.seccion = { ...m.direccion.seccion, nombre: 'Dirección <b>&</b>' };
  const h = construirHtmlPdf({ estilos: '', script: '', modelo: m, recursos: RECURSOS, fotos: {} });
  assert.ok(h.includes('<title>Organigrama · Dirección &lt;b&gt;&amp;&lt;/b&gt;</title>'));
});
