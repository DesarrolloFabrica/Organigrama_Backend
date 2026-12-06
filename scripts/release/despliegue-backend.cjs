#!/usr/bin/env node
// Despliegue del backend de producción: argumentos y validaciones.
//
// Lo usa scripts/release/desplegar-backend-produccion.ps1 (único procedimiento
// autorizado). Funciones puras, sin red: reciben el JSON que devuelve gcloud y
// responden SOLO con nombres, recuentos y booleanos.
//
// Regla de diseño: ningún valor de variable sensible sale de aquí. Las
// credenciales viajan como REFERENCIAS de Secret Manager (`nombre:versión`),
// nunca como valores, ni en argumentos, ni en archivos, ni en logs.
//
// CLI (para el .ps1):
//   DESPLIEGUE_OPCIONES='<json>' node despliegue-backend.cjs <comando> < entrada.json
// Comandos: argumentos | analizar-plantilla | validar-proyecto | validar-cuenta |
//           validar-secreto | validar-revision | validar-trafico
'use strict';

const PROYECTO = 'it-fab-contenido-edu-5';
const REGION = 'us-central1';
const SERVICIO = 'organigrama-backend';
const REPOSITORIO = `${REGION}-docker.pkg.dev/${PROYECTO}/cloud-run-source-deploy/${SERVICIO}`;
const CUENTA_DEDICADA = `organigrama-backend@${PROYECTO}.iam.gserviceaccount.com`;
const CUENTA_COMPARTIDA = '550902908078-compute@developer.gserviceaccount.com';
const URL_RENDER = 'https://organigrama-pdf-renderer-550902908078.us-central1.run.app';

/** Variable de entorno → secreto. `LOGIN_LOGS_DB_PASSWORD` tiene el mismo valor que `DB_PASSWORD`. */
const SECRETOS = Object.freeze({
  DB_PASSWORD: 'organigrama-db-password',
  LOGIN_LOGS_DB_PASSWORD: 'organigrama-db-password',
  AUTH_JWT_SECRET: 'organigrama-auth-jwt-secret',
});
const SECRETO_VIDEO = Object.freeze({ PERSON_VIDEO_STREAM_TICKET_SECRET: 'organigrama-video-ticket-secret' });

/** Variables que nunca deben quedar en texto plano en una revisión nueva. */
const NOMBRES_SENSIBLES = Object.freeze([
  'DB_PASSWORD',
  'LOGIN_LOGS_DB_PASSWORD',
  'AUTH_JWT_SECRET',
  'PERSON_VIDEO_STREAM_TICKET_SECRET',
]);

const VARIABLES_PDF = Object.freeze([
  'PDF_RENDER_URL',
  'PDF_RENDER_AUDIENCIA',
  'PDF_RENDER_AUTH',
  'PDF_PHOTO_GOOGLE_VARIANTES',
]);

/** Roles que, sobre el proyecto, permitirían a la cuenta compartida usar otras cuentas o leer secretos. */
const ROLES_PROHIBIDOS_COMPARTIDA = Object.freeze([
  'roles/owner',
  'roles/editor',
  'roles/iam.serviceAccountUser',
  'roles/iam.serviceAccountTokenCreator',
  'roles/iam.serviceAccountOpenIdTokenCreator',
  'roles/iam.workloadIdentityUser',
  'roles/iam.serviceAccountKeyAdmin',
  'roles/iam.serviceAccountAdmin',
  'roles/iam.securityAdmin',
  'roles/resourcemanager.projectIamAdmin',
  'roles/secretmanager.secretAccessor',
  'roles/secretmanager.admin',
]);

/** Roles sobre una cuenta de servicio que permiten actuar como ella o emitir sus credenciales. */
const ROLES_SOBRE_CUENTA = Object.freeze([
  'roles/owner',
  'roles/editor',
  'roles/iam.serviceAccountUser',
  'roles/iam.serviceAccountTokenCreator',
  'roles/iam.serviceAccountOpenIdTokenCreator',
  'roles/iam.workloadIdentityUser',
  'roles/iam.serviceAccountKeyAdmin',
  'roles/iam.serviceAccountAdmin',
]);

/** Roles sobre un secreto que permiten leer sus versiones. */
const ROLES_LECTURA_SECRETO = Object.freeze([
  'roles/owner',
  'roles/editor',
  'roles/secretmanager.secretAccessor',
  'roles/secretmanager.admin',
]);

const RE_IMAGEN = new RegExp(`^${REPOSITORIO.replace(/[.]/g, '\\.')}@sha256:[0-9a-f]{64}$`);
const RE_TAG = /^[a-z][a-z0-9-]{0,40}$/;
const RE_SUFIJO = /^[a-z0-9][a-z0-9-]{0,40}$/;
const RE_COMMIT_CORTO = /^[0-9a-f]{7}$/;
const RE_URL_RUN = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.run\.app$/;

class ErrorDespliegue extends Error {}

function exigir(condicion, mensaje) {
  if (!condicion) throw new ErrorDespliegue(mensaje);
}

function versionValida(v) {
  return Number.isInteger(v) && v >= 1;
}

/** Oculta correos de personas en los informes (las cuentas de servicio se muestran). */
function ocultarMiembro(m) {
  if (/^(serviceAccount|projectOwner|projectEditor|projectViewer):/.test(m)) return m;
  if (m === 'allUsers' || m === 'allAuthenticatedUsers') return m;
  const tipo = String(m).split(':')[0];
  return `${tipo}:<oculto>`;
}

/**
 * Referencias de Secret Manager por variable, con la versión FIJADA (nunca `latest`).
 * @param {{bd:number, jwt:number, video?:number}} versiones  video 0/ausente = no se traslada.
 */
function mapaSecretos(versiones) {
  exigir(versiones && versionValida(versiones.bd), 'La versión del secreto de la base debe ser un entero ≥ 1.');
  exigir(versionValida(versiones.jwt), 'La versión del secreto de sesión debe ser un entero ≥ 1.');
  const mapa = {
    DB_PASSWORD: `${SECRETOS.DB_PASSWORD}:${versiones.bd}`,
    LOGIN_LOGS_DB_PASSWORD: `${SECRETOS.LOGIN_LOGS_DB_PASSWORD}:${versiones.bd}`,
    AUTH_JWT_SECRET: `${SECRETOS.AUTH_JWT_SECRET}:${versiones.jwt}`,
  };
  const video = versiones.video ?? 0;
  exigir(video === 0 || versionValida(video), 'La versión del secreto de video debe ser 0 (no trasladar) o un entero ≥ 1.');
  if (video) mapa.PERSON_VIDEO_STREAM_TICKET_SECRET = `${SECRETO_VIDEO.PERSON_VIDEO_STREAM_TICKET_SECRET}:${video}`;
  return mapa;
}

/** Variables de la conexión con el renderizador (ninguna es sensible). */
function variablesPdf({ renderUrl = URL_RENDER, variantesGoogle = true } = {}) {
  exigir(RE_URL_RUN.test(renderUrl), 'La URL del renderizador debe ser https://….run.app.');
  return {
    PDF_RENDER_URL: renderUrl,
    PDF_RENDER_AUDIENCIA: renderUrl,
    PDF_RENDER_AUTH: 'metadata',
    PDF_PHOTO_GOOGLE_VARIANTES: variantesGoogle ? 'true' : 'false',
  };
}

function contenedor(recurso) {
  const spec = recurso?.spec?.template?.spec ?? recurso?.spec;
  const c = spec?.containers?.[0];
  exigir(c, 'El JSON no contiene un contenedor de Cloud Run.');
  return { spec, c };
}

/**
 * Plantilla actual del servicio: qué variables sensibles siguen en texto plano
 * (hay que retirarlas al pasar a secretos) y la salida de red. Devuelve solo nombres.
 */
function analizarPlantilla(servicio) {
  const { spec, c } = contenedor(servicio);
  const anot = servicio?.spec?.template?.metadata?.annotations ?? {};
  const env = c.env ?? [];
  const literales = env.filter((e) => !e.valueFrom).map((e) => e.name);
  return {
    cuenta: spec.serviceAccountName ?? null,
    nombres: env.map((e) => e.name),
    sensiblesEnTextoPlano: literales.filter((n) => NOMBRES_SENSIBLES.includes(n)),
    desdeSecretos: env.filter((e) => e.valueFrom?.secretKeyRef).map((e) => e.name),
    variablesPdf: env.filter((e) => VARIABLES_PDF.includes(e.name)).map((e) => e.name),
    conector: anot['run.googleapis.com/vpc-access-connector'] ?? null,
    salidaVpc: anot['run.googleapis.com/vpc-access-egress'] ?? null,
  };
}

/**
 * Argumentos de `gcloud run deploy` (sin el `gcloud` inicial).
 * modo 'final': imagen nueva + conexión con el renderizador.
 * modo 'reversion': imagen de la revisión productiva anterior, SIN conexión con
 * el renderizador, pero con la cuenta dedicada y los secretos nuevos, para que
 * volver atrás no reactive la clave de sesión retirada.
 */
function construirArgumentos(op) {
  exigir(op && (op.modo === 'final' || op.modo === 'reversion'), "modo debe ser 'final' o 'reversion'.");
  exigir(RE_IMAGEN.test(op.imagen ?? ''), `La imagen debe ser ${REPOSITORIO}@sha256:<digest>.`);
  exigir(RE_TAG.test(op.tag ?? ''), 'Etiqueta de tráfico inválida.');
  exigir(RE_SUFIJO.test(op.sufijo ?? ''), 'Sufijo de revisión inválido.');
  exigir(RE_COMMIT_CORTO.test(op.commitCorto ?? ''), 'commitCorto debe tener 7 caracteres hexadecimales.');
  const cuenta = op.cuenta ?? CUENTA_DEDICADA;
  exigir(cuenta !== CUENTA_COMPARTIDA, 'El backend no puede desplegarse con la cuenta compartida.');
  exigir(/^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/.test(cuenta), 'Cuenta de servicio inválida.');

  const secretos = mapaSecretos(op.versiones);
  const pdf = op.modo === 'final' ? variablesPdf(op) : null;
  const retirar = new Set();
  for (const n of op.retirarLiterales ?? []) if (secretos[n]) retirar.add(n);
  if (op.modo === 'reversion') for (const n of VARIABLES_PDF) retirar.add(n);

  const args = [
    'run', 'deploy', SERVICIO,
    `--project=${PROYECTO}`,
    `--region=${REGION}`,
    `--image=${op.imagen}`,
    `--service-account=${cuenta}`,
    '--no-traffic',
    `--tag=${op.tag}`,
    `--revision-suffix=${op.sufijo}`,
  ];
  // Primero se retiran las variables en texto plano; después se declaran como
  // secretos (gcloud aplica los cambios de variables antes que los de secretos).
  if (retirar.size) args.push(`--remove-env-vars=${[...retirar].join(',')}`);
  args.push(`--update-secrets=${Object.entries(secretos).map(([k, v]) => `${k}=${v}`).join(',')}`);
  if (pdf) args.push(`--update-env-vars=${Object.entries(pdf).map(([k, v]) => `${k}=${v}`).join(',')}`);
  args.push(`--update-labels=commit=${op.commitCorto},modo=${op.modo},fotos-manuales=verificadas`);
  args.push('--quiet');
  return args;
}

function miembrosPorRol(politica) {
  const r = new Map();
  for (const b of politica?.bindings ?? []) {
    const lista = r.get(b.role) ?? [];
    r.set(b.role, lista.concat(b.members ?? []));
  }
  return r;
}

/**
 * Política del proyecto: P-1 aplicado y la cuenta dedicada sin roles de proyecto.
 * Los bindings condicionados se tratan como vigentes (criterio conservador).
 */
function validarProyecto(politica, { cuenta = CUENTA_DEDICADA, compartida = CUENTA_COMPARTIDA } = {}) {
  const problemas = [];
  for (const [rol, miembros] of miembrosPorRol(politica)) {
    if (ROLES_PROHIBIDOS_COMPARTIDA.includes(rol) && miembros.includes(`serviceAccount:${compartida}`)) {
      problemas.push(`La cuenta compartida conserva ${rol} en el proyecto (P-1 no aplicado o revertido).`);
    }
    if (miembros.includes(`serviceAccount:${cuenta}`)) {
      problemas.push(`La cuenta dedicada tiene ${rol} en el proyecto; debe no tener roles de proyecto.`);
    }
  }
  return { ok: problemas.length === 0, problemas };
}

/** Política IAM de la cuenta dedicada: nadie más que personas puede actuar como ella. */
function validarCuenta(politica, { compartida = CUENTA_COMPARTIDA } = {}) {
  const problemas = [];
  const personas = [];
  for (const [rol, miembros] of miembrosPorRol(politica)) {
    if (!ROLES_SOBRE_CUENTA.includes(rol)) continue;
    for (const m of miembros) {
      if (m === `serviceAccount:${compartida}`) problemas.push(`La cuenta compartida tiene ${rol} sobre la cuenta dedicada.`);
      else if (/^(serviceAccount|allUsers|allAuthenticatedUsers|domain|principal|principalSet)/.test(m)) {
        problemas.push(`${ocultarMiembro(m)} tiene ${rol} sobre la cuenta dedicada.`);
      } else personas.push(`${rol}: ${ocultarMiembro(m)}`);
    }
  }
  return { ok: problemas.length === 0, problemas, personasConAcceso: personas };
}

/** Política IAM de un secreto: solo la cuenta dedicada puede leer sus versiones. */
function validarSecreto(politica, { cuenta = CUENTA_DEDICADA } = {}) {
  const problemas = [];
  let dedicadaLee = false;
  for (const [rol, miembros] of miembrosPorRol(politica)) {
    if (!ROLES_LECTURA_SECRETO.includes(rol)) continue;
    for (const m of miembros) {
      if (m === `serviceAccount:${cuenta}` && rol === 'roles/secretmanager.secretAccessor') dedicadaLee = true;
      else problemas.push(`${ocultarMiembro(m)} puede leer el secreto (${rol}).`);
    }
  }
  if (!dedicadaLee) problemas.push('La cuenta dedicada no tiene roles/secretmanager.secretAccessor sobre el secreto.');
  return { ok: problemas.length === 0, problemas };
}

/** Revisión creada: identidad, imagen, secretos fijados, nada sensible en texto plano. */
function validarRevision(revision, esperado) {
  const { spec, c } = contenedor(revision);
  const problemas = [];
  const env = c.env ?? [];
  const porNombre = new Map(env.map((e) => [e.name, e]));
  const cuenta = esperado.cuenta ?? CUENTA_DEDICADA;

  if (spec.serviceAccountName !== cuenta) problemas.push(`La revisión corre como ${spec.serviceAccountName ?? '(por defecto)'}, no como ${cuenta}.`);
  const digest = revision?.status?.imageDigest ?? c.image;
  if (esperado.imagen && digest !== esperado.imagen) problemas.push('La imagen de la revisión no es la esperada.');

  const secretos = mapaSecretos(esperado.versiones);
  const resumenSecretos = [];
  for (const [nombre, ref] of Object.entries(secretos)) {
    const [secreto, version] = ref.split(':');
    const e = porNombre.get(nombre);
    const r = e?.valueFrom?.secretKeyRef;
    if (!r) problemas.push(`${nombre} no se lee de Secret Manager.`);
    else if (r.name !== secreto || String(r.key) !== version) problemas.push(`${nombre} no apunta a ${ref}.`);
    else resumenSecretos.push(`${nombre} ← ${ref}`);
  }
  // Solo el secreto de los tickets de video puede seguir en texto plano, y solo
  // si se decidió no trasladarlo (versión de video 0). Se informa en el resumen.
  const sensiblesPlanos = env.filter((e) => NOMBRES_SENSIBLES.includes(e.name) && !e.valueFrom).map((e) => e.name);
  for (const n of sensiblesPlanos) {
    if (secretos[n] || n !== 'PERSON_VIDEO_STREAM_TICKET_SECRET') problemas.push(`${n} sigue en texto plano.`);
  }

  if (esperado.modo === 'final') {
    const pdf = variablesPdf(esperado);
    for (const [k, v] of Object.entries(pdf)) {
      if (porNombre.get(k)?.value !== v) problemas.push(`${k} no tiene el valor esperado.`);
    }
  } else if (porNombre.has('PDF_RENDER_URL')) {
    problemas.push('La revisión de reversión no debe conectarse con el renderizador.');
  }

  return {
    ok: problemas.length === 0,
    problemas,
    resumen: {
      revision: revision?.metadata?.name ?? null,
      cuenta: spec.serviceAccountName ?? null,
      secretos: resumenSecretos,
      enTextoPlano: sensiblesPlanos,
      variablesPdf: env.filter((e) => VARIABLES_PDF.includes(e.name)).map((e) => `${e.name}=${e.value}`),
    },
  };
}

/** La revisión nueva no recibe tráfico. */
function validarTrafico(servicio, revision) {
  const entradas = (servicio?.status?.traffic ?? []).filter((t) => t.revisionName === revision);
  const porcentaje = entradas.reduce((s, t) => s + (t.percent ?? 0), 0);
  return {
    ok: porcentaje === 0,
    problemas: porcentaje === 0 ? [] : [`La revisión ${revision} recibe ${porcentaje} % del tráfico.`],
    etiquetas: entradas.map((t) => t.tag).filter(Boolean),
  };
}

const COMANDOS = {
  argumentos: (_e, o) => construirArgumentos(o),
  'analizar-plantilla': (e) => analizarPlantilla(e),
  'validar-proyecto': (e, o) => validarProyecto(e, o ?? {}),
  'validar-cuenta': (e, o) => validarCuenta(e, o ?? {}),
  'validar-secreto': (e, o) => validarSecreto(e, o ?? {}),
  'validar-revision': (e, o) => validarRevision(e, o),
  'validar-trafico': (e, o) => validarTrafico(e, o.revision),
};

function main(argv) {
  const comando = argv[2];
  const fn = COMANDOS[comando];
  if (!fn) {
    process.stderr.write(`Uso: node despliegue-backend.cjs <${Object.keys(COMANDOS).join('|')}>\n`);
    return 2;
  }
  try {
    const opciones = process.env.DESPLIEGUE_OPCIONES ? JSON.parse(process.env.DESPLIEGUE_OPCIONES) : null;
    // La entrada puede ser la plantilla del servicio, con valores en texto plano:
    // un error de análisis NO debe mostrar fragmentos (los mensajes de JSON.parse los incluyen).
    const entrada = comando === 'argumentos' ? null : JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
    process.stdout.write(`${JSON.stringify(fn(entrada, opciones))}\n`);
    return 0;
  } catch (e) {
    // Los mensajes de ErrorDespliegue no contienen valores; cualquier otro error se resume.
    process.stderr.write(`${e instanceof ErrorDespliegue ? e.message : `Error interno: ${e.name}`}\n`);
    return 1;
  }
}

module.exports = {
  PROYECTO,
  REGION,
  SERVICIO,
  REPOSITORIO,
  CUENTA_DEDICADA,
  CUENTA_COMPARTIDA,
  URL_RENDER,
  SECRETOS,
  SECRETO_VIDEO,
  NOMBRES_SENSIBLES,
  VARIABLES_PDF,
  ErrorDespliegue,
  mapaSecretos,
  variablesPdf,
  analizarPlantilla,
  construirArgumentos,
  validarProyecto,
  validarCuenta,
  validarSecreto,
  validarRevision,
  validarTrafico,
};

if (require.main === module) process.exitCode = main(process.argv);
