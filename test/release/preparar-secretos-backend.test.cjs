// Pruebas de scripts/release/preparar-secretos-backend.cjs con un gcloud SIMULADO.
// Nunca llama a Google Cloud. Ejecutar: node --test test/release/preparar-secretos-backend.test.cjs
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');

const { preparar, plan, ErrorSecretos } = require('../../scripts/release/preparar-secretos-backend.cjs');
const { CUENTA_DEDICADA, CUENTA_COMPARTIDA } = require('../../scripts/release/despliegue-backend.cjs');

const FALSOS = { bd: 'FALSO-bd-7f3a91', jwt: 'FALSO-jwt-c2d4e6', video: 'FALSO-video-a1b2c3' };
const NUEVO = 'NUEVO-generado-9z8y7x';

/** gcloud simulado: guarda versiones y políticas en memoria y registra cada llamada. */
function simulador({ cuenta = 'persona@ejemplo.edu.co', env, secretosPrevios = {}, corromper = false, errorCon } = {}) {
  const llamadas = [];
  const secretos = structuredClone(secretosPrevios);
  const ok = (stdout = '') => ({ codigo: 0, stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout), stderr: '' });
  const falla = (stderr) => ({ codigo: 1, stdout: Buffer.alloc(0), stderr });
  const servicio = {
    spec: { template: { spec: { containers: [{ env: env ?? [
      { name: 'DB_PASSWORD', value: FALSOS.bd },
      { name: 'LOGIN_LOGS_DB_PASSWORD', value: FALSOS.bd },
      { name: 'AUTH_JWT_SECRET', value: FALSOS.jwt },
      { name: 'PERSON_VIDEO_STREAM_TICKET_SECRET', value: FALSOS.video },
    ] }] } } },
  };
  function gcloud(args, { entrada } = {}) {
    llamadas.push({ args: [...args], entrada });
    const c = args.slice(0, 3).join(' ');
    const nombre = args[2];
    if (c === 'config get-value account') return ok(`${cuenta}\n`);
    if (c.startsWith('iam service-accounts describe')) return ok(CUENTA_DEDICADA);
    if (c.startsWith('run services describe')) return ok(JSON.stringify(servicio));
    if (c.startsWith('secrets describe')) return secretos[nombre] ? ok(nombre) : falla('NOT_FOUND');
    if (c.startsWith('secrets create')) { secretos[nombre] = { versiones: [], politica: { bindings: [] } }; return ok(); }
    if (c.startsWith('secrets versions add')) {
      if (errorCon) return falla(`error al procesar ${errorCon}`);
      secretos[args[3]].versiones.push(Buffer.from(entrada));
      return ok(`projects/p/secrets/${args[3]}/versions/${secretos[args[3]].versiones.length}\n`);
    }
    if (c.startsWith('secrets versions access')) {
      const sec = args.find((a) => a.startsWith('--secret=')).split('=')[1];
      const v = secretos[sec].versiones[Number(args[3]) - 1];
      return ok(corromper ? Buffer.concat([v, Buffer.from('\n')]) : v);
    }
    if (c.startsWith('secrets versions disable')) return ok();
    if (c.startsWith('secrets add-iam-policy-binding')) {
      const miembro = args.find((a) => a.startsWith('--member=')).slice(9);
      const rol = args.find((a) => a.startsWith('--role=')).slice(7);
      const p = secretos[nombre].politica;
      const b = p.bindings.find((x) => x.role === rol);
      if (b) { if (!b.members.includes(miembro)) b.members.push(miembro); } else p.bindings.push({ role: rol, members: [miembro] });
      return ok();
    }
    if (c.startsWith('secrets get-iam-policy')) return ok(JSON.stringify(secretos[nombre].politica));
    return falla(`no simulado: ${c}`);
  }
  return { gcloud, llamadas, secretos };
}

function sinValores(texto) {
  for (const v of [...Object.values(FALSOS), NUEVO]) assert.ok(!String(texto).includes(v), 'aparece un valor sensible');
}

test('plan: describe las operaciones sin ejecutar nada', () => {
  const p = plan({ incluirVideo: true });
  assert.ok(p.some((x) => /valor ACTUAL \(sin rotar\)/.test(x)));
  assert.ok(p.some((x) => /NUEVO de 64 caracteres \(rotación\)/.test(x)));
  assert.ok(p.some((x) => /organigrama-video-ticket-secret/.test(x)));
  const r = spawnSync(process.execPath, [join(__dirname, '..', '..', 'scripts', 'release', 'preparar-secretos-backend.cjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^PLAN \(no se ejecuta nada/);
});

test('ejecución: base sin rotar, JWT y video rotados, lectura solo de la cuenta dedicada, sin valores en argumentos ni logs', () => {
  const s = simulador();
  const logs = [];
  const r = preparar({ gcloud: s.gcloud, log: (l) => logs.push(l), incluirVideo: true, generar: () => Buffer.from(NUEVO) });

  assert.deepEqual(r.map((x) => [x.secreto, x.version, x.coincide]), [
    ['organigrama-db-password', 1, true],
    ['organigrama-auth-jwt-secret', 1, true],
    ['organigrama-video-ticket-secret', 1, true],
  ]);
  // Bytes exactos, sin salto de línea final.
  assert.equal(s.secretos['organigrama-db-password'].versiones[0].toString(), FALSOS.bd);
  assert.equal(s.secretos['organigrama-auth-jwt-secret'].versiones[0].toString(), NUEVO);
  // Los valores viajan solo por stdin; nunca en argumentos ni en logs.
  for (const ll of s.llamadas) sinValores(ll.args.join(' '));
  sinValores(logs.join('\n'));
  sinValores(JSON.stringify(r));
  for (const sec of Object.values(s.secretos)) {
    assert.deepEqual(sec.politica.bindings, [{ role: 'roles/secretmanager.secretAccessor', members: [`serviceAccount:${CUENTA_DEDICADA}`] }]);
  }
});

test('el JWT nuevo por defecto es aleatorio, de 64 caracteres y distinto del actual', () => {
  const s = simulador();
  preparar({ gcloud: s.gcloud, log: () => {} });
  const jwt = s.secretos['organigrama-auth-jwt-secret'].versiones[0].toString();
  assert.equal(jwt.length, 64);
  assert.notEqual(jwt, FALSOS.jwt);
  assert.match(jwt, /^[A-Za-z0-9_-]+$/);
});

test('--conservar-jwt copia el valor actual (sin rotar)', () => {
  const s = simulador();
  preparar({ gcloud: s.gcloud, log: () => {}, conservarJwt: true });
  assert.equal(s.secretos['organigrama-auth-jwt-secret'].versiones[0].toString(), FALSOS.jwt);
});

test('se detiene sin crear nada si DB_PASSWORD y LOGIN_LOGS_DB_PASSWORD difieren', () => {
  const s = simulador({ env: [
    { name: 'DB_PASSWORD', value: FALSOS.bd },
    { name: 'LOGIN_LOGS_DB_PASSWORD', value: 'FALSO-otro-555' },
    { name: 'AUTH_JWT_SECRET', value: FALSOS.jwt },
  ] });
  assert.throws(() => preparar({ gcloud: s.gcloud, log: () => {} }), (e) => e instanceof ErrorSecretos && /difieren/.test(e.message) && !e.message.includes('FALSO'));
  assert.ok(!s.llamadas.some((l) => l.args[0] === 'secrets'));
});

test('se niega a operar con una cuenta de servicio activa', () => {
  const s = simulador({ cuenta: CUENTA_COMPARTIDA });
  assert.throws(() => preparar({ gcloud: s.gcloud, log: () => {} }), /persona autorizada/);
  assert.equal(s.llamadas.length, 1);
});

test('si la versión leída no coincide, la deshabilita y se detiene', () => {
  const s = simulador({ corromper: true });
  assert.throws(() => preparar({ gcloud: s.gcloud, log: () => {} }), /no coincide.*se deshabilitó/);
  assert.ok(s.llamadas.some((l) => l.args.slice(0, 3).join(' ') === 'secrets versions disable'));
  assert.ok(!s.llamadas.some((l) => l.args[1] === 'add-iam-policy-binding'));
});

test('un secreto previo con otros lectores se rechaza', () => {
  const s = simulador({ secretosPrevios: { 'organigrama-db-password': { versiones: [], politica: { bindings: [
    { role: 'roles/secretmanager.secretAccessor', members: [`serviceAccount:${CUENTA_COMPARTIDA}`] },
  ] } } } });
  assert.throws(() => preparar({ gcloud: s.gcloud, log: () => {} }), /puede leer el secreto/);
});

test('los errores de gcloud se muestran sin valores', () => {
  const s = simulador({ errorCon: FALSOS.bd });
  assert.throws(() => preparar({ gcloud: s.gcloud, log: () => {} }), (e) => {
    sinValores(e.message);
    return /<oculto>/.test(e.message);
  });
});
