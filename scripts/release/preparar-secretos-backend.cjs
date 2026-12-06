#!/usr/bin/env node
// Prepara en Secret Manager las credenciales del backend de producción.
//
//   node scripts/release/preparar-secretos-backend.cjs            → solo muestra el plan (no toca nada)
//   node scripts/release/preparar-secretos-backend.cjs --ejecutar [--incluir-video] [--conservar-jwt]
//
// Qué hace con --ejecutar (requiere autorización expresa y la cuenta dedicada ya creada):
//   - organigrama-db-password      ← valor ACTUAL de DB_PASSWORD (no se rota: `user-core` es compartido).
//                                    Exige que LOGIN_LOGS_DB_PASSWORD sea idéntico.
//   - organigrama-auth-jwt-secret  ← valor NUEVO aleatorio (rotación). Con --conservar-jwt, el actual.
//   - organigrama-video-ticket-secret (con --incluir-video) ← valor NUEVO aleatorio.
//   - Concede roles/secretmanager.secretAccessor SOLO a la cuenta dedicada y verifica la política.
//
// Garantías:
//   - Los valores se obtienen en memoria (JSON de `gcloud run services describe`) o se generan en memoria.
//   - Llegan a gcloud solo por la entrada estándar (`--data-file=-`), sin salto de línea final.
//   - Se comprueba cada versión leyéndola de vuelta y comparando SHA-256; se informa «coincide: sí/no».
//   - Nunca se imprimen, se escriben en archivos ni se pasan como argumentos. Los errores de gcloud
//     se muestran recortados y con cualquier valor conocido sustituido por <oculto>.
'use strict';

const { spawnSync } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const {
  PROYECTO,
  SERVICIO,
  REGION,
  CUENTA_DEDICADA,
  validarSecreto,
} = require('./despliegue-backend.cjs');

class ErrorSecretos extends Error {}

const huella = (buf) => createHash('sha256').update(buf).digest('hex');

/** Ejecutor real de gcloud. En Windows gcloud es un .cmd: requiere shell; los argumentos no llevan espacios ni valores. */
function ejecutorGcloud(args, { entrada } = {}) {
  for (const a of args) if (/[\s"'`&|<>^%!;]/.test(a)) throw new ErrorSecretos(`Argumento no admitido: ${a.split('=')[0]}`);
  const opciones = { input: entrada, maxBuffer: 64 * 1024 * 1024 };
  const r = process.platform === 'win32'
    ? spawnSync(['gcloud', ...args].join(' '), { ...opciones, shell: true })
    : spawnSync('gcloud', args, opciones);
  return { codigo: r.status ?? 1, stdout: r.stdout ?? Buffer.alloc(0), stderr: (r.stderr ?? Buffer.alloc(0)).toString('utf8') };
}

function plan({ incluirVideo = false, conservarJwt = false } = {}) {
  const pasos = [
    'Comprobar que la cuenta activa de gcloud es una persona y que existe la cuenta dedicada.',
    `Leer en memoria la plantilla de ${SERVICIO}: DB_PASSWORD y LOGIN_LOGS_DB_PASSWORD (deben ser idénticas).`,
    'organigrama-db-password: crear si no existe y añadir una versión con el valor ACTUAL (sin rotar).',
    conservarJwt
      ? 'organigrama-auth-jwt-secret: crear si no existe y añadir una versión con el valor ACTUAL (sin rotar).'
      : 'organigrama-auth-jwt-secret: crear si no existe y añadir una versión con un valor NUEVO de 64 caracteres (rotación).',
  ];
  if (incluirVideo) pasos.push('organigrama-video-ticket-secret: crear si no existe y añadir una versión con un valor NUEVO (rotación).');
  pasos.push(
    'Leer de vuelta cada versión y comparar su SHA-256 con el valor en memoria (se informa sí/no).',
    `Conceder roles/secretmanager.secretAccessor SOLO a ${CUENTA_DEDICADA} sobre cada secreto.`,
    'Verificar que la política de cada secreto no da lectura a nadie más.',
    'Informar: secreto, número de versión y «coincide». Ningún valor.',
  );
  return pasos;
}

/**
 * @param {object} o
 * @param {(args:string[], op?:{entrada?:Buffer})=>{codigo:number, stdout:Buffer, stderr:string}} o.gcloud
 * @param {(linea:string)=>void} o.log
 * @param {boolean} [o.incluirVideo]
 * @param {boolean} [o.conservarJwt]
 * @param {()=>Buffer} [o.generar]  generador de valores nuevos (inyectable en pruebas)
 */
function preparar({ gcloud, log, incluirVideo = false, conservarJwt = false, generar } = {}) {
  const conocidos = [];
  const sanear = (texto) => {
    let t = String(texto ?? '').slice(0, 400);
    for (const v of conocidos) if (v.length >= 4) t = t.split(v).join('<oculto>');
    return t.trim();
  };
  const correr = (args, op) => {
    const r = gcloud(args, op);
    if (r.codigo !== 0) throw new ErrorSecretos(`gcloud ${args.slice(0, 3).join(' ')} falló: ${sanear(r.stderr)}`);
    return r.stdout;
  };
  const nuevo = generar ?? (() => Buffer.from(randomBytes(48).toString('base64url'), 'utf8'));

  // 1. Identidades.
  const cuentaActiva = correr(['config', 'get-value', 'account']).toString('utf8').trim();
  if (!cuentaActiva || /gserviceaccount\.com$/.test(cuentaActiva)) {
    throw new ErrorSecretos('La cuenta activa de gcloud debe ser una persona autorizada, no una cuenta de servicio.');
  }
  correr(['iam', 'service-accounts', 'describe', CUENTA_DEDICADA, `--project=${PROYECTO}`, '--format=value(email)']);

  // 2. Valores actuales, solo en memoria.
  const servicio = JSON.parse(
    correr(['run', 'services', 'describe', SERVICIO, `--project=${PROYECTO}`, `--region=${REGION}`, '--format=json']).toString('utf8'),
  );
  const env = servicio?.spec?.template?.spec?.containers?.[0]?.env ?? [];
  const literal = (n) => {
    const e = env.find((x) => x.name === n);
    if (!e || e.valueFrom || !e.value) throw new ErrorSecretos(`${n} no está como variable en texto plano en la plantilla actual; nada que trasladar.`);
    return Buffer.from(e.value, 'utf8');
  };
  const bd = literal('DB_PASSWORD');
  const bdLogs = literal('LOGIN_LOGS_DB_PASSWORD');
  conocidos.push(bd.toString('utf8'), bdLogs.toString('utf8'));
  if (huella(bd) !== huella(bdLogs)) {
    throw new ErrorSecretos('DB_PASSWORD y LOGIN_LOGS_DB_PASSWORD difieren: hacen falta dos secretos. Se detiene sin cambios.');
  }
  const jwt = conservarJwt ? literal('AUTH_JWT_SECRET') : nuevo();
  conocidos.push(jwt.toString('utf8'));
  if (!conservarJwt) {
    const actual = env.find((x) => x.name === 'AUTH_JWT_SECRET')?.value;
    if (actual) conocidos.push(actual);
    if (actual && huella(Buffer.from(actual, 'utf8')) === huella(jwt)) throw new ErrorSecretos('El valor nuevo coincide con el actual.');
  }

  const especificaciones = [
    { secreto: 'organigrama-db-password', valor: bd, origen: 'valor actual (sin rotar)' },
    { secreto: 'organigrama-auth-jwt-secret', valor: jwt, origen: conservarJwt ? 'valor actual (sin rotar)' : 'valor nuevo (rotación)' },
  ];
  if (incluirVideo) {
    const video = nuevo();
    conocidos.push(video.toString('utf8'));
    especificaciones.push({ secreto: 'organigrama-video-ticket-secret', valor: video, origen: 'valor nuevo (rotación)' });
  }

  // 3. Secretos, versiones, comprobación y acceso.
  const resultado = [];
  for (const { secreto, valor, origen } of especificaciones) {
    const existe = gcloud(['secrets', 'describe', secreto, `--project=${PROYECTO}`, '--format=value(name)']).codigo === 0;
    if (!existe) {
      correr([
        'secrets', 'create', secreto, `--project=${PROYECTO}`,
        '--replication-policy=automatic', '--labels=app=organigrama,uso=backend-produccion', '--format=none',
      ]);
    }
    const nombreVersion = correr(
      ['secrets', 'versions', 'add', secreto, `--project=${PROYECTO}`, '--data-file=-', '--format=value(name)'],
      { entrada: valor },
    ).toString('utf8').trim();
    const version = Number.parseInt(nombreVersion.split('/').pop(), 10);
    if (!Number.isInteger(version) || version < 1) throw new ErrorSecretos(`No se pudo leer la versión creada de ${secreto}.`);

    const leido = correr(['secrets', 'versions', 'access', String(version), `--secret=${secreto}`, `--project=${PROYECTO}`]);
    const coincide = huella(leido) === huella(valor);
    if (!coincide) {
      gcloud(['secrets', 'versions', 'disable', String(version), `--secret=${secreto}`, `--project=${PROYECTO}`, '--quiet']);
      throw new ErrorSecretos(`La versión ${version} de ${secreto} no coincide con el valor esperado; se deshabilitó. Nada se desplegó.`);
    }

    correr([
      'secrets', 'add-iam-policy-binding', secreto, `--project=${PROYECTO}`,
      `--member=serviceAccount:${CUENTA_DEDICADA}`, '--role=roles/secretmanager.secretAccessor',
      '--condition=None', '--format=none',
    ]);
    const politica = JSON.parse(
      correr(['secrets', 'get-iam-policy', secreto, `--project=${PROYECTO}`, '--format=json']).toString('utf8') || '{}',
    );
    const v = validarSecreto(politica);
    if (!v.ok) throw new ErrorSecretos(`Política de ${secreto}: ${v.problemas.join(' ')}`);

    resultado.push({ secreto, version, origen, coincide, creado: !existe });
    log(`${secreto}: versión ${version} (${origen}) · coincide: sí · lectura: solo ${CUENTA_DEDICADA}${existe ? '' : ' · secreto creado'}`);
  }
  return resultado;
}

function main(argv) {
  const args = new Set(argv.slice(2));
  const opciones = { incluirVideo: args.has('--incluir-video'), conservarJwt: args.has('--conservar-jwt') };
  if (!args.has('--ejecutar')) {
    console.log('PLAN (no se ejecuta nada; añadir --ejecutar con autorización):');
    plan(opciones).forEach((p, i) => console.log(`  ${i + 1}. ${p}`));
    return 0;
  }
  try {
    const r = preparar({ ...opciones, gcloud: ejecutorGcloud, log: (l) => console.log(l) });
    const ver = Object.fromEntries(r.map((x) => [x.secreto, x.version]));
    console.log('');
    console.log('Versiones para el despliegue:');
    console.log(`  -VersionSecretoBd ${ver['organigrama-db-password']} -VersionSecretoJwt ${ver['organigrama-auth-jwt-secret']}` +
      (ver['organigrama-video-ticket-secret'] ? ` -VersionSecretoVideo ${ver['organigrama-video-ticket-secret']}` : ''));
    return 0;
  } catch (e) {
    console.error(e instanceof ErrorSecretos ? e.message : `Error interno: ${e.name}`);
    return 1;
  }
}

module.exports = { preparar, plan, ErrorSecretos, ejecutorGcloud };

if (require.main === module) process.exitCode = main(process.argv);
