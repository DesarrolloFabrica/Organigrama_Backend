/**
 * Validación del PDF con datos reales · Paso 2: generación autorizada y auditada
 * sobre la COPIA LOCAL (crear-copia.cjs). Herramienta de operador, no endpoint.
 *
 * Qué la separa del flujo funcional de descarga:
 *  - No abre puertos ni rutas HTTP: arranca el contexto de Nest sin servidor
 *    (NestFactory.createApplicationContext). No existe en dist/ ni en la
 *    imagen Docker (scripts/ está fuera de src y en .dockerignore).
 *  - Solo funciona contra la copia local: comprueba antes de arrancar que el
 *    contenedor existe, que la base está marcada «copia-local-real» y tiene
 *    copia_local.origen, y fija DB_HOST=127.0.0.1:5450 por entorno. No lee
 *    ningún .env de producción (cwd = carpeta protegida sin .env).
 *
 * Qué conserva del flujo funcional (no evade permisos ni auditoría):
 *  - Llama a OrgChartDirectoryExportService.exportActivePdf con la identidad
 *    del OPERADOR (persona real, sin suplantar a nadie): permiso
 *    ORG_DIRECTORY_EXPORT_PDF consultado en BD, misma lectura y auditoría
 *    fail-closed. Todo ocurre en la copia: el permiso se concede al operador
 *    al empezar y se revoca al terminar, con la lógica del script oficial.
 *  - Registra cada ejecución (operador enmascarado, autorización, origen de
 *    la copia, SHA256 del PDF, fila de auditoría) en registro/previsualizaciones.jsonl.
 *
 * Uso:
 *   node scripts/pdf-export/copia-local-real/previsualizar-pdf.cjs \
 *     --operador correo@cun.edu.co --autorizacion "FASE4 aprobada por <persona> el <fecha>" \
 *     [--carpeta C:/dev/Organigrama/_integracion/datos-reales-pdf] \
 *     [--fotos-manuales C:/dev/Organigrama/_integracion/backend/public/profile-photos]
 *     [--fotos-google-variantes]  prueba de fotos de Google en mayor resolución
 *     [--comparar-formatos]   también Excel y HTML (mismo flujo y auditoría, en la
 *                             copia) para comparar conteos; sus archivos NO se guardan.
 */
'use strict';
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const OPERADOR = String(arg('operador', '')).trim().toLowerCase();
const AUTORIZACION = String(arg('autorizacion', '')).trim();
const CARPETA = path.resolve(arg('carpeta', 'C:/dev/Organigrama/_integracion/datos-reales-pdf'));
const FOTOS_MANUALES = path.resolve(arg('fotos-manuales', 'C:/dev/Organigrama/_integracion/backend/public/profile-photos'));
const COMPARAR = process.argv.includes('--comparar-formatos');
/** Experimental: fotos de Google en mayor resolución (PDF_PHOTO_GOOGLE_VARIANTES). */
const VARIANTES = process.argv.includes('--fotos-google-variantes');
const CONTENEDOR = 'organigrama-copia-real';
const PUERTO_COPIA = '5450';
const MARCA = 'copia-local-real';
const RAIZ = path.resolve(__dirname, '../../..');
const DIST = path.join(RAIZ, 'dist');

const enmascarar = (c) => c.replace(/^(.{2}).*(@.*)$/, '$1***$2');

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
const psqlCopia = (sql) =>
  execFileSync('docker', ['exec', '-i', CONTENEDOR, 'psql', '-U', 'copia', '-d', 'core', '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1'], { input: sql, encoding: 'utf8' }).trim();

function verificarPrecondiciones() {
  if (!/^[^\s@]+@cun\.edu\.co$/.test(OPERADOR)) throw new Error('--operador debe ser un correo institucional (@cun.edu.co).');
  if (OPERADOR.startsWith('desarrollofabrica@')) throw new Error('La cuenta compartida de desarrollo no puede operar exportaciones con datos reales.');
  if (AUTORIZACION.length < 10) throw new Error('--autorizacion: indique quién aprobó y cuándo.');
  const estado = execFileSync('docker', ['inspect', '--format', '{{.State.Running}} {{range $p, $c := .NetworkSettings.Ports}}{{range $c}}{{.HostIp}}:{{.HostPort}}{{end}}{{end}}', CONTENEDOR], { encoding: 'utf8' }).trim();
  if (estado !== `true 127.0.0.1:${PUERTO_COPIA}`) throw new Error(`La copia no está en marcha solo en 127.0.0.1:${PUERTO_COPIA} (${estado}).`);
  const marca = psqlCopia(`select current_setting('organigrama.environment', true) || '|' || (select count(*) from copia_local.origen) || '|' || coalesce(current_setting('cloudsql.iam_authentication', true), '')`);
  if (marca !== `${MARCA}|1|`) throw new Error(`La base no es la copia local marcada (${marca}).`);
  for (const f of ['salida', 'registro', 'ejecucion']) fs.mkdirSync(path.join(CARPETA, f), { recursive: true });
  if (fs.existsSync(path.join(CARPETA, 'ejecucion', '.env'))) throw new Error('La carpeta de ejecución no debe tener .env.');
  // Fotos manuales: verificadas por SHA256 contra el inventario; se enlazan (no se copian).
  execFileSync(process.execPath, [path.join(RAIZ, 'release-assets/verify-profile-photos.cjs'), '--mode', 'required', '--dir', FOTOS_MANUALES], { stdio: 'pipe' });
  const enlace = path.join(CARPETA, 'ejecucion', 'public', 'profile-photos');
  fs.mkdirSync(path.dirname(enlace), { recursive: true });
  if (!fs.existsSync(enlace)) execFileSync('cmd', ['/c', 'mklink', '/J', enlace, FOTOS_MANUALES], { stdio: 'pipe' });
  // Catálogos JSON de MC1 que el AppModule busca en cwd/src (igual que el QA: junction, no copia).
  // OJO: retirar estas junctions antes de borrar la carpeta (ver README de esta herramienta).
  const enlaceSrc = path.join(CARPETA, 'ejecucion', 'src');
  if (!fs.existsSync(enlaceSrc)) execFileSync('cmd', ['/c', 'mklink', '/J', enlaceSrc, path.join(RAIZ, 'src')], { stdio: 'pipe' });
  return JSON.parse(psqlCopia(`select row_to_json(o) from copia_local.origen o`));
}

(async () => {
  const origen = verificarPrecondiciones();
  const secreto = fs.readFileSync(path.join(CARPETA, 'copia-local.secreto'), 'utf8').trim();

  // Entorno EXPLÍCITO (sin .env): solo la copia local. Se fija antes de cargar dist/.
  Object.assign(process.env, {
    NODE_ENV: 'development',
    DB_HOST: '127.0.0.1', DB_PORT: PUERTO_COPIA, DB_NAME: 'core', DB_SCHEMA: 'core',
    DB_USERNAME: 'copia', DB_PASSWORD: secreto, DB_SSL: 'false', DB_SYNCHRONIZE: 'false',
    DEV_LOGIN_ENABLED: 'false', RUN_DEMO_SEED: 'false', ORG_CHART_PLANTA_ENABLED: 'true',
    AUTH_JWT_SECRET: crypto.randomBytes(24).toString('hex'),
    ORG_CHART_PHOTOS_ENABLED: 'true', GOOGLE_WORKSPACE_PHOTOS_ENABLED: 'false',
    // Igual que producción salvo que las URL relativas NO van al backend productivo:
    // un host local sin servicio → esas personas usan el índice de fotos manuales.
    API_PUBLIC_BASE_URL: 'http://127.0.0.1:9', PUBLIC_ASSET_BASE_URL: '',
    PDF_RENDER_TIMEOUT_MS: '180000', PDF_PHOTO_TOTAL_BUDGET_MS: '90000',
    PDF_PHOTO_GOOGLE_VARIANTES: VARIANTES ? 'true' : 'false',
  });
  for (const k of Object.keys(process.env)) if (/^(GOOGLE_SERVICE_ACCOUNT|GOOGLE_DRIVE|ORBIT_)/.test(k)) delete process.env[k];
  process.chdir(path.join(CARPETA, 'ejecucion'));

  const { NestFactory } = require(path.join(RAIZ, 'node_modules/@nestjs/core'));
  const { DataSource } = require(path.join(RAIZ, 'node_modules/typeorm'));
  const { AppModule } = require(path.join(DIST, 'app.module.js'));
  const { OrgChartDirectoryExportService } = require(path.join(DIST, 'org-chart/org-chart-directory-export.service.js'));
  const { OrgChartPdfExportService } = require(path.join(DIST, 'org-chart/pdf-export/org-chart-pdf-export.service.js'));
  const { PdfRendererService } = require(path.join(DIST, 'org-chart/pdf-export/pdf-renderer.service.js'));
  const { runGrantDirectoryExport } = require(path.join(DIST, 'database/scripts/utils/grant-directory-export.core.js'));

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn', 'log'] });
  const ds = app.get(DataSource);
  // Defensa en profundidad: la conexión REAL de la aplicación es la copia.
  const [conexion] = await ds.query(`select inet_server_port()::text as puerto, current_setting('organigrama.environment', true) as marca`);
  if (conexion.marca !== MARCA) throw new Error(`La aplicación no quedó conectada a la copia (${JSON.stringify(conexion)}).`);

  const [persona] = await ds.query(`select id::text as id from core.person where lower(edu_email) = $1 and is_active`, [OPERADOR]);
  if (!persona) throw new Error('El operador no existe o no está activo en la copia.');
  const dbGrant = {
    query: (sql, p) => ds.query(sql, p),
    transaction: (fn) => ds.transaction((m) => fn({ query: (sql, p) => m.query(sql, p) })),
  };
  const lineas = [];
  const salidaGrant = { info: (l) => lineas.push(l), error: (l) => lineas.push(l) };

  // Instrumentación de solo lectura: guarda el HTML y las estadísticas de ESTA generación.
  let html = '';
  let stats = null;
  let avisos = [];
  const renderer = app.get(PdfRendererService, { strict: false });
  const generarOriginal = renderer.generar.bind(renderer);
  renderer.generar = async (entrada) => {
    const r = await generarOriginal({ ...entrada, construirHtml: (f) => (html = entrada.construirHtml(f)) });
    avisos = r.avisosMaquetacion ?? [];
    return r;
  };
  const pdfService = app.get(OrgChartPdfExportService, { strict: false });
  const pdfGenerarOriginal = pdfService.generar.bind(pdfService);
  pdfService.generar = async (e) => {
    const r = await pdfGenerarOriginal(e);
    stats = r.stats;
    return r;
  };

  const t0 = Date.now();
  let archivo;
  let resultado = 'ERROR';
  let comparacion = null;
  try {
    const concedido = await runGrantDirectoryExport(dbGrant, { email: OPERADOR, format: COMPARAR ? 'all' : 'pdf', dryRun: false, revoke: false }, salidaGrant);
    if (concedido.exitCode !== 0) throw new Error(`No se pudo conceder el permiso en la copia: ${lineas.join(' / ')}`);
    archivo = await app
      .get(OrgChartDirectoryExportService)
      .exportActivePdf({ personId: persona.id, eduEmail: OPERADOR, permissions: [] });
    resultado = 'SUCCESS';
    if (COMPARAR) {
      const exp = app.get(OrgChartDirectoryExportService);
      const viewer = { personId: persona.id, eduEmail: OPERADOR, permissions: [] };
      const xls = await exp.exportActiveDirectory(viewer);
      const htm = await exp.exportActiveHtml(viewer);
      comparacion = { pdf: archivo.rowCount, excel: xls.rowCount, html: htm.rowCount, misma_version: [archivo.versionId, xls.versionId, htm.versionId] };
    }
  } finally {
    await runGrantDirectoryExport(dbGrant, { email: OPERADOR, format: COMPARAR ? 'all' : 'pdf', dryRun: false, revoke: true }, salidaGrant);
  }
  const ms = Date.now() - t0;
  const [auditoria] = await ds.query(
    `select id::text, result, export_format, version_id::text, row_count, created_at from organigrama.org_chart_directory_export_audit where person_id = $1 order by id desc limit 1`,
    [persona.id],
  );
  await app.close();

  const sello = new Date().toISOString().replace(/[:.]/g, '-');
  const pdfRuta = path.join(CARPETA, 'salida', `organigrama-real-${sello}${VARIANTES ? '-fotos-alta' : ''}.pdf`);
  const htmlRuta = pdfRuta.replace(/\.pdf$/, '.html');
  fs.writeFileSync(pdfRuta, archivo.buffer, { mode: 0o600 });
  fs.writeFileSync(htmlRuta, html, { mode: 0o600 });
  const visorRuta = pdfRuta.replace(/.pdf$/, '.vista.html');
  fs.writeFileSync(visorRuta, vistaLectura(html), { mode: 0o600 });
  // Avisos de maquetación (pueden contener nombres): solo en la carpeta protegida.
  fs.writeFileSync(pdfRuta.replace(/.pdf$/, '.avisos.json'), JSON.stringify(avisos, null, 1), { mode: 0o600 });
  const entrada = {
    fecha: new Date().toISOString(),
    operador: enmascarar(OPERADOR),
    autorizacion: AUTORIZACION,
    fotos_google_variantes: VARIANTES,
    copia_capturada_en: origen.capturada_en,
    resultado,
    auditoria_local: auditoria,
    pdf: path.basename(pdfRuta),
    sha256: crypto.createHash('sha256').update(archivo.buffer).digest('hex'),
    bytes: archivo.buffer.length,
    personas: archivo.rowCount,
    ms_total: ms,
    stats,
    avisos_maquetacion: avisos.length,
    comparacion,
  };
  fs.appendFileSync(path.join(CARPETA, 'registro', 'previsualizaciones.jsonl'), `${JSON.stringify(entrada)}\n`, { mode: 0o600 });
  console.log(JSON.stringify({ ...entrada, pdfRuta, htmlRuta, visorRuta }, null, 1));
})().catch((e) => {
  console.error(`ERROR: ${e.stack || e.message}`);
  process.exitCode = 1;
});
