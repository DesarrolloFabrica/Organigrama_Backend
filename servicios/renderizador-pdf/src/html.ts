/**
 * HTML autónomo que Chromium convierte en PDF.
 *
 *   <style>  @font-face (data URIs) + estilos de la plantilla
 *   <script type="application/json" id="pdf-datos">  modelo + recursos + fotos
 *   <script> utilidades.js + paginas.js + arranque.js (maquetador del prototipo)
 *
 * Seguridad:
 * - Los datos viajan como JSON dentro de un <script type="application/json">,
 *   nunca concatenados en el HTML: `<` y los separadores Unicode U+2028/U+2029
 *   se escapan para que un nombre o cargo no pueda cerrar la etiqueta ni
 *   inyectar marcado. La plantilla además escapa cada texto al componer (P.esc).
 * - Content-Security-Policy: sin conexiones de red; solo data: para imágenes y
 *   fuentes; scripts solo en línea (los de la plantilla).
 * - El renderizador, además, bloquea toda petición de red de la página.
 */
import { esModeloDocentes, type ModeloPdf } from './contrato';
import type { PdfRecursos } from './plantilla';

/** Separadores de línea y de párrafo Unicode (válidos en JSON, conflictivos en <script>). */
const SEPARADOR_LINEA = new RegExp(String.fromCharCode(0x2028), 'g');
const SEPARADOR_PARRAFO = new RegExp(String.fromCharCode(0x2029), 'g');

/** JSON seguro para incrustar dentro de <script>. */
export function jsonSeguroParaScript(valor: unknown): string {
  return JSON.stringify(valor)
    .replace(/</g, '\\u003c')
    .replace(SEPARADOR_LINEA, '\\u2028')
    .replace(SEPARADOR_PARRAFO, '\\u2029');
}

/** Escape de texto para HTML (solo para el <title>; el resto viaja como JSON). */
function escaparHtml(texto: string): string {
  return texto.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );
}

export const PDF_CSP =
  "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'";

export function construirHtmlPdf(p: {
  estilos: string;
  script: string;
  modelo: ModeloPdf;
  recursos: PdfRecursos;
  /** personId → data URI de la foto ya optimizada. */
  fotos: Record<string, string>;
}): string {
  const datos = jsonSeguroParaScript({
    modelo: p.modelo,
    recursos: p.recursos,
    fotos: p.fotos,
  });
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${PDF_CSP}">
<title>${escaparHtml(esModeloDocentes(p.modelo) ? 'Organigrama · Docentes por líder' : `Organigrama · ${p.modelo.direccion.seccion.nombre}`)}</title>
<style>
${p.estilos}
</style>
</head>
<body>
<main id="documento"></main>
<div id="escenario" class="escenario" aria-hidden="true"></div>
<script type="application/json" id="pdf-datos">${datos}</script>
<script>
${p.script}
</script>
</body>
</html>`;
}
