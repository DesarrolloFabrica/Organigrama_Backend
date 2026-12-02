/**
 * Validación del PDF con datos reales · Paso 1: copia local AISLADA de la base.
 *
 * Por qué una copia y no una conexión directa: el único usuario de base
 * disponible (`user-core`) puede escribir y no hay un rol de solo lectura en
 * producción (crearlo sería modificar producción). La garantía verificable es:
 *
 *   1. El ÚNICO proceso que toca producción es `pg_dump`, en UNA conexión cuyo
 *      servidor fuerza `default_transaction_read_only=on` (PGOPTIONS) y que
 *      además abre su propia transacción REPEATABLE READ, READ ONLY.
 *      Evidencia: un muestreo paralelo de pg_stat_activity registra que la
 *      sesión de pg_dump nunca obtiene un `backend_xid` (una sesión que
 *      escribe lo obtiene en su primera escritura).
 *   2. La aplicación (backend, generador PDF, auditoría) NUNCA recibe las
 *      credenciales de producción: solo ve la copia local (127.0.0.1:5450).
 *   3. Alcance mínimo: esquemas `core` y `organigrama`; datos solo de las
 *      tablas que usa la lectura del organigrama. Después de restaurar se
 *      vacían cédula, teléfonos, correo personal, dirección y contacto de
 *      emergencia (el PDF no los usa).
 *
 * La copia queda marcada `organigrama.environment = 'copia-local-real'`: no
 * es una marca admitida por el dev-login (qa/development/local), así que el
 * login de desarrollo queda bloqueado aunque alguien lo activara.
 *
 * Uso (PowerShell o Git Bash, con cloud-sql-proxy en 127.0.0.1:5442):
 *   node scripts/pdf-export/copia-local-real/crear-copia.cjs \
 *     --env-produccion C:/dev/Organigrama/_integracion/backend/.env \
 *     --carpeta C:/dev/Organigrama/_integracion/datos-reales-pdf [--reemplazar]
 */
'use strict';
const { execFileSync, spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const ENV_PROD = arg('env-produccion');
const CARPETA = path.resolve(arg('carpeta', 'C:/dev/Organigrama/_integracion/datos-reales-pdf'));
const REEMPLAZAR = process.argv.includes('--reemplazar');
const PROXY_PUERTO = Number(arg('proxy-puerto', '5442'));
const PUERTO_COPIA = Number(arg('puerto-copia', '5450'));
const CONTENEDOR = 'organigrama-copia-real';
const VOLUMEN = 'organigrama-copia-real-datos';
const IMAGEN = 'postgres:18';
const APP_DUMP = 'organigrama-copia-real-pg_dump';
const MIGRACION_041 = path.resolve(__dirname, '../../../migrations/041_org_chart_directory_export_audit_pdf.sql');
const MARCA = 'copia-local-real';

/** Tablas cuyos DATOS se copian (el resto de core/organigrama: solo estructura). */
const TABLAS_CON_DATOS = [
  'core.area', 'core.campus', 'core.city', 'core.contract_type', 'core.hierarchy',
  'core.person', 'core.person_permission', 'core.planta_org_override', 'core.program',
  'core.region', 'core.role', 'core.role_permission', 'core.school',
  'organigrama.org_chart_hierarchy_exception', 'organigrama.org_chart_person_override',
  'organigrama.org_chart_relation_suppression', 'organigrama.org_chart_version',
  'organigrama.org_visual_relation', 'organigrama.org_visual_relation_override',
  'organigrama.org_visual_relation_position_child', 'organigrama.person_profile_state',
];

const docker = (...a) => execFileSync('docker', a, { encoding: 'utf8' }).trim();
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const ahora = () => new Date().toISOString();

function puertoAbierto(puerto) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port: puerto }, () => (s.end(), resolve(true)));
    s.on('error', () => resolve(false));
  });
}

function carpetaProtegida() {
  if (!fs.existsSync(CARPETA)) throw new Error(`No existe la carpeta protegida ${CARPETA}.`);
  // No debe poder entrar en un commit: o está fuera de todo repo o está ignorada.
  try {
    execFileSync('git', ['-C', CARPETA, 'rev-parse', '--show-toplevel'], { stdio: 'pipe' });
    execFileSync('git', ['-C', CARPETA, 'check-ignore', '-q', path.join(CARPETA, 'salida', 'x.pdf')], { stdio: 'pipe' });
  } catch (e) {
    if (e.status === 1) throw new Error(`${CARPETA} está dentro de un repositorio y NO está ignorada por Git.`);
    /* status 128 = fuera de todo repo: correcto */
  }
}

function psqlCopia(sql, extra = []) {
  return execFileSync(
    'docker',
    ['exec', '-i', CONTENEDOR, 'psql', '-U', 'copia', '-d', 'core', '-v', 'ON_ERROR_STOP=1', '-X', '-q', '-A', '-t', ...extra],
    { input: sql, encoding: 'utf8' },
  ).trim();
}

/** Consulta de solo lectura a producción (2.ª conexión: muestreo de evidencia). */
function psqlProduccion(credenciales, sql) {
  return execFileSync(
    'docker',
    ['exec', '-e', 'PGPASSWORD', '-e', 'PGOPTIONS', CONTENEDOR, 'psql',
      `host=host.docker.internal port=${PROXY_PUERTO} dbname=${credenciales.DB_NAME} user=${credenciales.DB_USERNAME} sslmode=disable application_name=organigrama-copia-real-evidencia`,
      '-X', '-A', '-t', '-F', '|', '-c', sql],
    { env: { ...process.env, PGPASSWORD: credenciales.DB_PASSWORD, PGOPTIONS: '-c default_transaction_read_only=on -c statement_timeout=30000' }, encoding: 'utf8' },
  ).trim();
}

(async () => {
  if (!ENV_PROD) throw new Error('Falta --env-produccion (solo se usa para pg_dump).');
  carpetaProtegida();
  if (!(await puertoAbierto(PROXY_PUERTO))) throw new Error(`cloud-sql-proxy no escucha en 127.0.0.1:${PROXY_PUERTO}.`);
  const credenciales = require('dotenv').parse(fs.readFileSync(ENV_PROD));
  for (const k of ['DB_NAME', 'DB_USERNAME', 'DB_PASSWORD']) if (!credenciales[k]) throw new Error(`Falta ${k} en ${ENV_PROD}.`);

  // ── 1. Contenedor de la copia (solo 127.0.0.1) ─────────────────────────
  const secretoArchivo = path.join(CARPETA, 'copia-local.secreto');
  if (!fs.existsSync(secretoArchivo)) fs.writeFileSync(secretoArchivo, crypto.randomBytes(24).toString('base64url'), { mode: 0o600 });
  const secreto = fs.readFileSync(secretoArchivo, 'utf8').trim();
  const existe = docker('ps', '-a', '--filter', `name=^${CONTENEDOR}$`, '--format', '{{.Names}}') === CONTENEDOR;
  if (existe && !REEMPLAZAR) throw new Error(`Ya existe ${CONTENEDOR}. Use --reemplazar para recrear la copia.`);
  if (existe) {
    docker('rm', '-f', CONTENEDOR);
    docker('volume', 'rm', VOLUMEN);
  }
  process.env.POSTGRES_PASSWORD = secreto; // solo para este proceso y su `docker run`
  docker(
    'run', '-d', '--name', CONTENEDOR, '-p', `127.0.0.1:${PUERTO_COPIA}:5432`,
    '-e', 'POSTGRES_USER=copia', '-e', 'POSTGRES_DB=core', '-e', 'POSTGRES_PASSWORD',
    '-v', `${VOLUMEN}:/var/lib/postgresql`, '--label', 'organigrama.copia=datos-reales-solo-local',
    IMAGEN,
  );
  // POSTGRES_PASSWORD se pasa por entorno del proceso docker (no queda en la línea de órdenes).
  for (let i = 0; i < 60; i++) {
    try {
      docker('exec', CONTENEDOR, 'pg_isready', '-U', 'copia', '-d', 'core');
      psqlCopia('select 1');
      break;
    } catch {
      await esperar(1000);
    }
  }
  psqlCopia('create extension if not exists pgcrypto; create extension if not exists "uuid-ossp";');

  // ── 2. Comprobación previa: la sesión de producción es de solo lectura ─
  const previa = psqlProduccion(
    credenciales,
    "select current_setting('default_transaction_read_only')||'|'||current_setting('transaction_read_only')||'|'||version()",
  );
  if (!previa.startsWith('on|on|')) throw new Error(`La sesión de producción NO es de solo lectura: ${previa}`);
  const versionPgDump = docker('exec', CONTENEDOR, 'pg_dump', '--version');

  // ── 3. pg_dump (1 conexión, solo lectura) → psql de la copia, sin archivo intermedio ─
  const excluidas = [];
  const todas = psqlProduccion(
    credenciales,
    "select n.nspname||'.'||c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','p') and n.nspname in ('core','organigrama') order by 1",
  ).split(/\r?\n/).filter(Boolean);
  for (const t of todas) if (!TABLAS_CON_DATOS.includes(t)) excluidas.push(t);

  const argsDump = [
    'exec', '-e', 'PGPASSWORD', '-e', 'PGOPTIONS', '-e', 'PGAPPNAME', CONTENEDOR, 'pg_dump',
    `host=host.docker.internal port=${PROXY_PUERTO} dbname=${credenciales.DB_NAME} user=${credenciales.DB_USERNAME} sslmode=disable`,
    '--schema=core', '--schema=organigrama', '--no-owner', '--no-privileges', '--no-publications', '--no-subscriptions',
    ...excluidas.map((t) => `--exclude-table-data=${t}`),
  ];
  const evidencia = { muestras: 0, conXid: 0, estados: {}, primera: null, ultima: null };
  const t0 = Date.now();
  await new Promise((resolve, reject) => {
    const dump = spawn('docker', argsDump, {
      env: { ...process.env, PGPASSWORD: credenciales.DB_PASSWORD, PGOPTIONS: '-c default_transaction_read_only=on', PGAPPNAME: APP_DUMP },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const restaurar = spawn('docker', ['exec', '-i', CONTENEDOR, 'psql', '-U', 'copia', '-d', 'core', '-v', 'ON_ERROR_STOP=1', '-X', '-q'], {
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    dump.stdout.pipe(restaurar.stdin);
    let errDump = '';
    let errRest = '';
    dump.stderr.on('data', (d) => (errDump += d));
    restaurar.stderr.on('data', (d) => (errRest += d));
    let vivo = true;
    // Muestreo de evidencia (2.ª conexión, la única además de pg_dump).
    (async () => {
      while (vivo) {
        try {
          const filas = psqlProduccion(
            credenciales,
            `select coalesce(backend_xid::text,'') ||'|'|| state ||'|'|| left(regexp_replace(query, '\\s+', ' ', 'g'), 80) from pg_stat_activity where application_name = '${APP_DUMP}'`,
          ).split(/\r?\n/).filter(Boolean);
          for (const f of filas) {
            const [xid, estado, consulta] = f.split('|');
            evidencia.muestras += 1;
            if (xid) evidencia.conXid += 1;
            evidencia.estados[estado] = (evidencia.estados[estado] ?? 0) + 1;
            evidencia.primera ??= consulta;
            evidencia.ultima = consulta;
          }
        } catch {
          /* muestreo best-effort */
        }
        await esperar(1500);
      }
    })();
    let pendientes = 2;
    const fin = (quien, codigo) => {
      if (codigo !== 0) {
        vivo = false;
        reject(new Error(`${quien} terminó con ${codigo}: ${(quien === 'pg_dump' ? errDump : errRest).slice(-1500)}`));
      }
      if (--pendientes === 0) {
        vivo = false;
        resolve();
      }
    };
    dump.on('close', (c) => fin('pg_dump', c));
    restaurar.on('close', (c) => fin('restauración', c));
  });
  const msDump = Date.now() - t0;
  if (evidencia.conXid > 0) throw new Error('La sesión de pg_dump obtuvo un xid: NO se puede garantizar solo lectura. Revise antes de usar la copia.');

  // ── 4. Minimización, marca y auditoría local ──────────────────────────
  psqlCopia(`
    UPDATE core.person SET document = NULL, phone = NULL, email = NULL, address = NULL,
      emergency_contact_name = NULL, emergency_contact_phone = NULL, emergency_contact_relationship = NULL;
    ALTER DATABASE core SET organigrama.environment = '${MARCA}';
    CREATE SCHEMA IF NOT EXISTS copia_local;
    CREATE TABLE copia_local.origen (
      capturada_en timestamptz NOT NULL,
      instancia text NOT NULL,
      herramienta text NOT NULL,
      tablas_con_datos text[] NOT NULL,
      columnas_vaciadas text[] NOT NULL,
      evidencia_solo_lectura jsonb NOT NULL
    );`);
  psqlCopia('VACUUM (FULL, ANALYZE) core.person;');
  psqlCopia(fs.readFileSync(MIGRACION_041, 'utf8'));
  const registro = {
    capturada_en: ahora(),
    instancia: 'it-fab-contenido-edu-6:us-central1:core-database (vía cloud-sql-proxy 127.0.0.1)',
    herramienta: versionPgDump,
    tablas_con_datos: TABLAS_CON_DATOS,
    columnas_vaciadas: ['core.person.document', 'phone', 'email', 'address', 'emergency_contact_name', 'emergency_contact_phone', 'emergency_contact_relationship'],
    evidencia_solo_lectura: {
      sesion_previa: previa.split('|').slice(0, 2),
      pgoptions: '-c default_transaction_read_only=on',
      muestras_pg_stat_activity: evidencia.muestras,
      muestras_con_backend_xid: evidencia.conXid,
      estados: evidencia.estados,
      primera_consulta: evidencia.primera,
      ultima_consulta: evidencia.ultima,
      ms_pg_dump: msDump,
      tablas_solo_estructura: excluidas.length,
    },
  };
  psqlCopia(
    `INSERT INTO copia_local.origen VALUES ($$${registro.capturada_en}$$, $$${registro.instancia}$$, $$${registro.herramienta}$$,
      $$${JSON.stringify(registro.tablas_con_datos).replace('[', '{').replace(']', '}')}$$::text[],
      $$${JSON.stringify(registro.columnas_vaciadas).replace('[', '{').replace(']', '}')}$$::text[],
      $$${JSON.stringify(registro.evidencia_solo_lectura)}$$::jsonb);`,
  );
  const conteos = psqlCopia(`
    select json_build_object(
      'personas', (select count(*) from core.person),
      'personas_activas', (select count(*) from core.person where is_active),
      'relaciones_activas', (select count(*) from organigrama.org_visual_relation where is_active),
      'version_activa', (select id from organigrama.org_chart_version where is_active order by id desc limit 1),
      'fotos_con_url', (select count(*) from organigrama.person_profile_state where profile_photo_url is not null),
      'auditoria_produccion_copiada', (select count(*) from organigrama.org_chart_directory_export_audit),
      'documentos_restantes', (select count(*) from core.person where document is not null or phone is not null or email is not null)
    )`);
  fs.mkdirSync(path.join(CARPETA, 'registro'), { recursive: true });
  const salida = path.join(CARPETA, 'registro', `copia-${registro.capturada_en.replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(salida, JSON.stringify({ ...registro, conteos: JSON.parse(conteos) }, null, 2), { mode: 0o600 });
  console.log(JSON.stringify({ salida, msDump, evidencia: registro.evidencia_solo_lectura, conteos: JSON.parse(conteos) }, null, 1));
})().catch((e) => {
  console.error(`ERROR: ${e.message}`);
  process.exitCode = 1;
});
