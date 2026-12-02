/**
 * QA del exportador PDF · Ayudas compartidas para la arquitectura con
 * RENDERIZADOR INDEPENDIENTE (fase 6).
 *
 *  - `usarRenderizadorQa()`: fija las variables PDF_RENDER_* del backend para
 *    hablar con el renderizador QA (contenedor `organigrama-renderizador-qa`,
 *    127.0.0.1:3040, identidad con clave local fuera de Git). Solo loopback.
 *  - `clienteRender()`: el MISMO cliente que usa el backend (dist).
 *  - `motorLocal()`: el motor del renderizador en proceso (dist del servicio,
 *    Chrome local). Solo para herramientas de operador: el HTML de la vista de
 *    lectura y el control negativo de textos extremos. No sustituye al
 *    servicio en el flujo funcional.
 *  - `vistaLectura(html)`: experiencia de lectura aprobada (96 % del ancho,
 *    scroll vertical, sin cabecera).
 *
 * Requiere `npm run build` en el backend y en servicios/renderizador-pdf.
 */
'use strict';
const path = require('node:path');

const RAIZ = path.resolve(__dirname, '..', '..', '..');
const QA_SERVICIO = path.resolve(RAIZ, '..', 'qa-pdf-servicio');
const DIST_RENDER = path.join(RAIZ, 'servicios', 'renderizador-pdf', 'dist', 'src');

/** Variables del backend para el renderizador QA. Cualquier valor ya definido en el entorno se respeta. */
function usarRenderizadorQa() {
  const valores = {
    PDF_RENDER_URL: 'http://127.0.0.1:3040',
    PDF_RENDER_AUTH: 'clave-local',
    PDF_RENDER_AUDIENCIA: 'http://renderizador-qa.local',
    PDF_RENDER_INVOCADOR: 'organigrama-backend@qa.local',
    PDF_RENDER_CLAVE_PRIVADA: path.join(QA_SERVICIO, 'claves', 'privada.pem'),
    PDF_RENDER_TIMEOUT_MS: '180000',
    PDF_RENDER_DIAGNOSTICO: 'true',
  };
  for (const [k, v] of Object.entries(valores)) if (!process.env[k]) process.env[k] = v;
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(process.env.PDF_RENDER_URL)) {
    throw new Error(`Solo un renderizador local: ${process.env.PDF_RENDER_URL}`);
  }
}

function clienteRender() {
  const { PdfRenderClient } = require(path.join(RAIZ, 'dist', 'org-chart', 'pdf-export', 'pdf-render.client.js'));
  const { getPdfExportConfig } = require(path.join(RAIZ, 'dist', 'org-chart', 'pdf-export', 'pdf-export.config.js'));
  return { cliente: new PdfRenderClient(), config: getPdfExportConfig() };
}

/** Motor del renderizador en proceso (Chrome local salvo PDF_CHROMIUM_PATH). */
function motorLocal() {
  const { MotorPdf } = require(path.join(DIST_RENDER, 'motor.js'));
  return new MotorPdf({
    puerto: 0,
    auth: { modo: 'clave-local', audiencia: 'local', invocadores: ['local'], clavePublicaRuta: null, jwksUrl: '' },
    chromiumPath: process.env.PDF_CHROMIUM_PATH || null,
    chromiumNoSandbox: process.env.PDF_CHROMIUM_NO_SANDBOX === 'true',
    maxActivos: 1,
    timeoutMs: 180_000,
    maxBytes: 32 * 1024 * 1024,
    maxFotos: 1500,
    maxFotoBytes: 5 * 1024 * 1024,
    maxFotoLado: 6000,
    maxFotoPixeles: 25_000_000,
    maxPaginas: 300,
    navegadorInactivoMs: 60_000,
    navegadorMaxDocumentos: 25,
  });
}

/** Fotos del backend ({bytes, contentType}) → entrada del motor ({bytes, tipo, grande}), con la misma firma real que valida el servicio. */
function fotosParaMotor(fotos, grandes) {
  const { tipoImagen } = require(path.join(DIST_RENDER, 'contrato.js'));
  const salida = new Map();
  for (const [id, f] of fotos) {
    const tipo = tipoImagen(f.bytes);
    if (tipo) salida.set(id, { bytes: f.bytes, tipo, grande: grandes.has(id) });
  }
  return salida;
}

/** Plantilla del renderizador (para inyectar estilos en el control negativo). */
function plantillaRender() {
  return require(path.join(DIST_RENDER, 'plantilla.js')).plantilla();
}

/**
 * Vista de lectura en el navegador: el MISMO documento (mismas páginas A4) con
 * la experiencia aprobada en el prototipo (ajuste 2): páginas al 96 % del
 * ancho de la ventana, scroll vertical, márgenes laterales pequeños, sin
 * cabecera ni barras, índice funcional. Solo pantalla: al imprimir vuelve a
 * escala 1 (las páginas siguen midiendo 297 × 210 mm).
 */
function vistaLectura(html) {
  const estilos = `<style media="screen">
  html, body { overflow-x: hidden; }
  body { background: #0b1220; }
  #documento { padding: 3mm 0 4mm; }
  #documento > .pagina { margin: 0 auto 5mm; box-shadow: 0 24px 60px -24px rgba(0,0,0,.75), 0 0 0 1px rgba(255,255,255,.05); }
</style>`;
  const script = `<script>
  (function () {
    var ANCHO_LECTURA = 0.96;
    var anchoPagina = 297 * 96 / 25.4;
    function escalar() {
      var doc = document.getElementById('documento');
      if (doc) doc.style.zoom = String(Math.max(0.2, document.documentElement.clientWidth * ANCHO_LECTURA / anchoPagina));
    }
    function cuandoListo() { if (window.__PDF_LISTO) escalar(); else setTimeout(cuandoListo, 100); }
    cuandoListo();
    window.addEventListener('resize', escalar);
    window.addEventListener('beforeprint', function () { document.getElementById('documento').style.zoom = '1'; });
    window.addEventListener('afterprint', escalar);
  })();
</script>`;
  return html
    .replace('</head>', `${estilos}\n</head>`)
    .replace(/<\/body>\s*<\/html>\s*$/, `${script}\n</body>\n</html>\n`);
}

module.exports = { RAIZ, QA_SERVICIO, usarRenderizadorQa, clienteRender, motorLocal, fotosParaMotor, plantillaRender, vistaLectura };
