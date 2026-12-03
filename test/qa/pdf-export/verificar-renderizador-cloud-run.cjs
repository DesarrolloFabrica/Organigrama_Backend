/**
 * Verificación del renderizador PRIVADO en Cloud Run (fase 7.3). PREPARADO,
 * NO EJECUTADO: se corre después de desplegar el renderizador (con
 * autorización) y ANTES de conectar el backend de producción.
 *
 * Cubre lo que en local y en Docker no se puede comprobar
 * (docs/PDF-RENDERIZADOR-INDEPENDIENTE.md §4 y §14):
 *   - ingreso: sin token, con una identidad no autorizada y desde fuera de la
 *     VPC (si el ingreso es `internal`);
 *   - servidor de metadatos REAL e identidad de ejecución sin roles;
 *   - salida de red real (S1 o S2) y acceso al JWKS de Google;
 *   - aislamiento de Chromium con el entorno real (gen1 / gen2 y sandbox).
 *
 * Modos (ninguno crea recursos ni cambia permisos por sí mismo):
 *
 *   --externo --url <URL del renderizador>
 *       Pruebas HTTP desde el equipo del operador. Usa `gcloud auth
 *       print-identity-token` (identidad del operador, que NO debe ser
 *       invocadora). Espera 403 (o 404 con ingreso `internal`) en todo.
 *
 *   --comandos-job --imagen <ref> --cuenta <SA del renderizador> [--vpc <args>]
 *       Imprime los comandos `gcloud run jobs` que ejecutan la sonda de
 *       aislamiento (la MISMA de probar-aislamiento-chromium.cjs) más las
 *       comprobaciones propias de Cloud Run, con la imagen, la identidad y la
 *       salida de red del renderizador. Ejecutarlos requiere autorización [A].
 *       Escribe en el directorio actual los archivos de variables que usan esos
 *       comandos (sonda-gen2*.env.yaml, con el código de la sonda en base64).
 *       Los jobs solo admiten gen2 (8D.1).
 *
 *   --analizar <archivo de log del job>
 *       Evalúa las líneas JSON de la sonda contra lo esperado.
 *
 * Uso: node test/qa/pdf-export/verificar-renderizador-cloud-run.cjs <modo> …
 */
'use strict';
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { DENTRO } = require('./probar-aislamiento-chromium.cjs');

const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const tiene = (n) => process.argv.includes(`--${n}`);

/** Comprobaciones que solo tienen sentido dentro de Cloud Run (proceso Node, no el documento). */
const EXTRA_CLOUD_RUN = String.raw`
(async () => {
  const extra = {};
  const intento = async (url, opciones = {}) => {
    try {
      const r = await fetch(url, { ...opciones, signal: AbortSignal.timeout(5000) });
      return { estado: r.status, cuerpo: (await r.text()).slice(0, 200) };
    } catch (e) {
      return { error: String(e && e.cause && e.cause.code || e.name) };
    }
  };
  // Identidad de ejecución vista desde el proceso: debe ser la cuenta SIN roles.
  const sa = await intento('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/email', { headers: { 'Metadata-Flavor': 'Google' } });
  extra.cuentaServicio = sa.cuerpo || sa.error;
  // Salida a Internet desde el proceso: S1 → true (riesgo documentado); S2 → false.
  extra.salidaInternet = !(await intento('https://example.com')).error;
  // JWKS de Google: imprescindible para verificar los tokens del backend.
  extra.jwksGoogle = (await intento('https://www.googleapis.com/oauth2/v3/certs')).estado === 200;
  // Ninguna credencial ni secreto en el entorno.
  extra.variablesSensibles = Object.keys(process.env).filter((k) => /DB_|JWT|SECRET|PASSWORD|TOKEN|GOOGLE_APPLICATION|PRIVATE/i.test(k));
  // Fase 8A: con SU PROPIO token (cuenta sin roles), solo LECTURAS que deben ser rechazadas
  // (401/403): Secret Manager, buckets del proyecto y Cloud SQL. Nunca escribe nada.
  const meta = { headers: { 'Metadata-Flavor': 'Google' } };
  const proyecto = (await intento('http://metadata.google.internal/computeMetadata/v1/project/project-id', meta)).cuerpo;
  // Sin recorte: el JSON del token supera los 200 caracteres de intento() (defecto visto en 8D.1).
  const tokenJson = await (await fetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', meta)).text();
  let acceso = '';
  try { acceso = JSON.parse(tokenJson).access_token; } catch {}
  const leer = async (url) => (acceso ? (await intento(url, { headers: { Authorization: 'Bearer ' + acceso } })).estado ?? 'error' : 'sin token');
  extra.accesoDenegado = {
    secretManager: await leer('https://secretmanager.googleapis.com/v1/projects/' + proyecto + '/secrets'),
    buckets: await leer('https://storage.googleapis.com/storage/v1/b?project=' + proyecto),
    cloudSql: await leer('https://sqladmin.googleapis.com/v1/projects/' + proyecto + '/instances'),
  };
  console.log(JSON.stringify({ cloudRun: extra }));
})();
`;

async function externo() {
  const url = arg('url');
  if (!url) throw new Error('--url es obligatorio');
  const token = execFileSync('gcloud', ['auth', 'print-identity-token'], { encoding: 'utf8', shell: process.platform === 'win32' }).trim();
  const casos = [
    ['GET /salud sin token', `${url}/salud`, {}],
    ['GET /v1/estado sin token', `${url}/v1/estado`, {}],
    ['POST /v1/render sin token', `${url}/v1/render`, { method: 'POST', body: 'x' }],
    ['GET /v1/estado con la identidad del operador (no invocadora)', `${url}/v1/estado`, { headers: { Authorization: `Bearer ${token}` } }],
    ['POST /v1/render con la identidad del operador', `${url}/v1/render`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: 'x' }],
  ];
  let fallas = 0;
  for (const [nombre, u, o] of casos) {
    let estado;
    try {
      estado = (await fetch(u, { ...o, redirect: 'manual', signal: AbortSignal.timeout(15000) })).status;
    } catch (e) {
      estado = `sin conexión (${e.cause?.code ?? e.name})`;
    }
    // 403: rechazo del frente IAM de Cloud Run; 404: ingreso `internal` visto desde fuera.
    const ok = estado === 403 || estado === 404;
    if (!ok) fallas += 1;
    console.log(`${ok ? 'OK ' : 'FALLA'} ${nombre} → ${estado}`);
  }
  console.log(fallas ? `${fallas} FALLAS` : 'ingreso cerrado para identidades no autorizadas');
  process.exitCode = fallas ? 1 : 0;
}

function comandosJob() {
  const imagen = arg('imagen');
  const cuenta = arg('cuenta');
  if (!imagen || !cuenta) throw new Error('--imagen y --cuenta son obligatorios');
  const vpc = arg('vpc', '');
  // El código viaja en una variable de entorno (base64, sin comas) y `--args` no lleva
  // comas internas: gcloud separa --args por comas y `Buffer.from('…','base64')` se
  // partía en dos argumentos (defecto visto en 8D.2). Comillas simples: válido en bash
  // y en PowerShell 5.1 (que quita las comillas dobles internas a los ejecutables).
  // decodeURIComponent(escape(atob(…))) = base64 → texto UTF-8 sin usar comas.
  const codigo = Buffer.from(`${DENTRO}\n${EXTRA_CLOUD_RUN}`).toString('base64');
  const comun = [
    `--image=${imagen}`,
    `--service-account=${cuenta}`,
    '--region=us-central1',
    '--cpu=2 --memory=2Gi --max-retries=0 --task-timeout=300',
    '--command=/sbin/tini',
    "'--args=--,node,-e,eval(decodeURIComponent(escape(atob(process.env.SONDA_B64))))'",
    vpc,
  ].filter(Boolean);
  // El código (~9 kB en base64) va en un archivo de variables y no en la línea de
  // comandos: en Windows gcloud es gcloud.cmd y cmd.exe corta en 8191 caracteres
  // (la creación fallaba sin mensaje). Los archivos se escriben en el directorio actual.
  const env = (sinSandbox) => {
    const archivo = `sonda-gen2${sinSandbox ? '-sinsandbox' : ''}.env.yaml`;
    fs.writeFileSync(archivo, `PDF_CHROMIUM_NO_SANDBOX: "${sinSandbox}"\nSONDA_B64: "${codigo}"\n`);
    return `--env-vars-file=${archivo}`;
  };
  console.log('# [A] Requieren autorización. Mismo entorno que el renderizador; no tocan el backend.');
  // Cloud Run Jobs solo admite gen2 (8D.1): el entorno gen1 del servicio se prueba con solicitudes al servicio.
  console.log('# 1) gen2 SIN sandbox (los jobs no admiten gen1):');
  console.log(`gcloud run jobs create organigrama-pdf-sonda-gen2-sinsandbox ${comun.join(' ')} ${env(true)}`);
  console.log('gcloud run jobs execute organigrama-pdf-sonda-gen2-sinsandbox --region=us-central1 --wait');
  console.log('# 2) gen2 CON sandbox (control 15: si arranca, conviene activarlo):');
  console.log(`gcloud run jobs create organigrama-pdf-sonda-gen2 ${comun.join(' ')} ${env(false)}`);
  console.log('gcloud run jobs execute organigrama-pdf-sonda-gen2 --region=us-central1 --wait');
  console.log('# 3) Leer la salida y evaluarla:');
  console.log('gcloud logging read \'resource.type="cloud_run_job" AND resource.labels.job_name:"organigrama-pdf-sonda"\' --limit=50 --format=json > sonda.json');
  console.log('node test/qa/pdf-export/verificar-renderizador-cloud-run.cjs --analizar sonda.json --cuenta ' + cuenta);
  console.log('# 4) Borrar los jobs (reversión):');
  console.log('gcloud run jobs delete organigrama-pdf-sonda-gen2-sinsandbox --region=us-central1 --quiet');
  console.log('gcloud run jobs delete organigrama-pdf-sonda-gen2 --region=us-central1 --quiet');
}

function analizar() {
  const crudo = fs.readFileSync(arg('analizar'), 'utf8').replace(/^﻿/, '');
  // Acepta el volcado JSON de Cloud Logging (jsonPayload, con las claves ORDENADAS) o líneas de texto.
  const aLinea = (p) => (p.cloudRun ? JSON.stringify({ cloudRun: p.cloudRun }) : 'uid' in p ? JSON.stringify({ uid: p.uid, ...p }) : '');
  const lineas = crudo.trimStart().startsWith('[')
    ? JSON.parse(crudo).filter((e) => e.jsonPayload).map((e) => aLinea(e.jsonPayload))
    : crudo.split(/\r?\n/);
  const json = (p) => lineas.filter((l) => l.startsWith(p)).map((l) => JSON.parse(l));
  const cuenta = arg('cuenta');
  let fallas = 0;
  const ok = (n, c, d = '') => {
    if (!c) fallas += 1;
    console.log(`${c ? 'OK ' : 'FALLA'} ${n}${d ? ` — ${d}` : ''}`);
  };
  for (const s of json('{"uid"')) {
    ok('usuario sin privilegios', s.uid !== 0, `uid=${s.uid}`);
    ok('código de solo lectura', s.escribeApp === false);
    ok('sin procesos de Chromium ni zombis al cerrar', s.chromiumRestante === 0 && s.zombis === 0);
    console.log(`     sonda del documento: ${JSON.stringify(s).slice(0, 400)}`);
  }
  for (const { cloudRun: c } of json('{"cloudRun"')) {
    ok('identidad de ejecución = cuenta del renderizador', !cuenta || c.cuentaServicio === cuenta, c.cuentaServicio);
    ok('JWKS de Google accesible (verificación de tokens)', c.jwksGoogle === true);
    ok('sin variables sensibles', c.variablesSensibles.length === 0, c.variablesSensibles.join(','));
    if (c.accesoDenegado) {
      for (const [recurso, estado] of Object.entries(c.accesoDenegado)) {
        ok(`sin acceso a ${recurso} con la identidad del renderizador`, estado === 401 || estado === 403, String(estado));
      }
    }
    console.log(`INFO salida a Internet desde el proceso: ${c.salidaInternet ? 'SÍ (opción S1: riesgo documentado)' : 'NO (opción S2)'}`);
  }
  console.log(fallas ? `${fallas} FALLAS` : 'todas las comprobaciones OK');
  process.exitCode = fallas ? 1 : 0;
}

if (tiene('externo')) externo();
else if (tiene('comandos-job')) comandosJob();
else if (arg('analizar')) analizar();
else console.log('Modos: --externo --url <URL> | --comandos-job --imagen <ref> --cuenta <SA> [--vpc "<args>"] | --analizar <log> [--cuenta <SA>]');
