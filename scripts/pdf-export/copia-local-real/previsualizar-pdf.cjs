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
 * Fase 6 (renderizador independiente): el documento lo genera el SERVICIO
 * renderizador local (contenedor organigrama-renderizador-qa, 127.0.0.1:3040,
 * endurecido, sin persistencia) a través del MISMO cliente del backend
 * (pdf-render.client). El HTML de la vista de lectura sale del motor del
 * renderizador en proceso con el mismo modelo y las mismas fotos.
 *
 * Uso:
 *   node scripts/pdf-export/copia-local-real/previsualizar-pdf.cjs \
 *     --operador correo@cun.edu.co --autorizacion "FASE6 aprobada por <persona> el <fecha>" \
 *     [--carpeta C:/dev/Organigrama/_integracion/datos-reales-pdf] \
 *     [--fotos-manuales <carpeta>] [--inventario <manifest.json>]
 *                             por defecto, las fotos manuales LOCALES de fase 6
 *                             (las 6 del inventario + la del Director, preparada con
 *                             preparar-fotos-manuales-locales.cjs) y su inventario local.
 *     [--sin-fotos-google-variantes]  desactiva las fotos de Google en mayor resolución
 *                             (decisión de fase 6: activas en local y QA)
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
const FOTOS_FASE6 = 'C:/dev/Organigrama/_integracion/datos-reales-pdf/fotos-manuales-fase6';
const FOTOS_MANUALES = path.resolve(arg('fotos-manuales', `${FOTOS_FASE6}/profile-photos`));
const INVENTARIO = arg('inventario', arg('fotos-manuales', null) ? null : `${FOTOS_FASE6}/profile-photos.manifest.local.json`);
const COMPARAR = process.argv.includes('--comparar-formatos');
/** Fotos de Google en mayor resolución (PDF_PHOTO_GOOGLE_VARIANTES): activas por defecto en fase 6. */
const VARIANTES = !process.argv.includes('--sin-fotos-google-variantes');
const CONTENEDOR = 'organigrama-copia-real';
const PUERTO_COPIA = '5450';
const MARCA = 'copia-local-real';
const RAIZ = path.resolve(__dirname, '../../..');
const DIST = path.join(RAIZ, 'dist');

const enmascarar = (c) => c.replace(/^(.{2}).*(@.*)$/, '$1***$2');

/** Ayudas de QA de fase 6: renderizador local, motor en proceso y vista de lectura. */
const qa = require(path.join(RAIZ, 'test/qa/pdf-export/renderizador-qa.cjs'));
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
  execFileSync(
    process.execPath,
    [path.join(RAIZ, 'release-assets/verify-profile-photos.cjs'), '--mode', 'required', '--dir', FOTOS_MANUALES, ...(INVENTARIO ? ['--manifest', INVENTARIO] : [])],
    { stdio: 'pipe' },
  );
  const enlace = path.join(CARPETA, 'ejecucion', 'public', 'profile-photos');
  fs.mkdirSync(path.dirname(enlace), { recursive: true });
  // La junction apunta SIEMPRE a la carpeta pedida en esta ejecución.
  if (fs.existsSync(enlace)) fs.rmdirSync(enlace); // retira solo la junction (no su contenido)
  execFileSync('cmd', ['/c', 'mklink', '/J', enlace, FOTOS_MANUALES], { stdio: 'pipe' });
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
    PDF_PHOTO_TOTAL_BUDGET_MS: '90000',
    PDF_PHOTO_GOOGLE_VARIANTES: VARIANTES ? 'true' : 'false',
  });
  for (const k of Object.keys(process.env)) if (/^(GOOGLE_SERVICE_ACCOUNT|GOOGLE_DRIVE|ORBIT_)/.test(k)) delete process.env[k];
  // Renderizador independiente LOCAL (loopback; identidad con clave local fuera de Git).
  qa.usarRenderizadorQa();
  const estadoRender = await fetch(`${process.env.PDF_RENDER_URL}/salud`).then((r) => r.json()).catch(() => null);
  if (!estadoRender) throw new Error(`El renderizador local no responde en ${process.env.PDF_RENDER_URL} (test/qa/pdf-export/iniciar-renderizador-qa.ps1).`);
  process.chdir(path.join(CARPETA, 'ejecucion'));

  const { NestFactory } = require(path.join(RAIZ, 'node_modules/@nestjs/core'));
  const { DataSource } = require(path.join(RAIZ, 'node_modules/typeorm'));
  const { AppModule } = require(path.join(DIST, 'app.module.js'));
  const { OrgChartDirectoryExportService } = require(path.join(DIST, 'org-chart/org-chart-directory-export.service.js'));
  const { OrgChartPdfExportService } = require(path.join(DIST, 'org-chart/pdf-export/org-chart-pdf-export.service.js'));
  const { PdfRenderClient } = require(path.join(DIST, 'org-chart/pdf-export/pdf-render.client.js'));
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

  // Instrumentación de solo lectura: captura el modelo y las fotos que el backend
  // ENVÍA al renderizador (para la vista de lectura) y el detalle de avisos.
  let enviado = null;
  let stats = null;
  let avisos = [];
  const generarOriginal = PdfRenderClient.prototype.generar;
  PdfRenderClient.prototype.generar = async function (config, entrada) {
    enviado = entrada;
    const r = await generarOriginal.call(this, config, entrada);
    avisos = r.avisosDetalle ?? [];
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

  // Vista de lectura: mismo modelo y mismas fotos que recibió el renderizador.
  const motor = qa.motorLocal();
  const html = await motor.documentoHtml(enviado.modelo, qa.fotosParaMotor(enviado.fotos, enviado.grandes));
  await motor.cerrarNavegador('fin');

  const sello = new Date().toISOString().replace(/[:.]/g, '-');
  const pdfRuta = path.join(CARPETA, 'salida', `organigrama-real-${sello}${VARIANTES ? '-fotos-alta' : ''}.pdf`);
  const htmlRuta = pdfRuta.replace(/\.pdf$/, '.html');
  fs.writeFileSync(pdfRuta, archivo.buffer, { mode: 0o600 });
  fs.writeFileSync(htmlRuta, html, { mode: 0o600 });
  const visorRuta = pdfRuta.replace(/.pdf$/, '.vista.html');
  fs.writeFileSync(visorRuta, qa.vistaLectura(html), { mode: 0o600 });
  // Avisos de maquetación (pueden contener nombres): solo en la carpeta protegida.
  fs.writeFileSync(pdfRuta.replace(/.pdf$/, '.avisos.json'), JSON.stringify(avisos, null, 1), { mode: 0o600 });
  const entrada = {
    fecha: new Date().toISOString(),
    operador: enmascarar(OPERADOR),
    autorizacion: AUTORIZACION,
    fotos_google_variantes: VARIANTES,
    arquitectura: 'renderizador-independiente (fase 6)',
    fotos_manuales: { carpeta: FOTOS_MANUALES, inventario: INVENTARIO || 'release-assets/profile-photos.manifest.json' },
    foto_director_1144: enviado && enviado.fotos && enviado.fotos.has('1144') ? 'enviada al renderizador' : 'ausente',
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
