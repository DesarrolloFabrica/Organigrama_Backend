// Pruebas de scripts/release/despliegue-backend.cjs. Solo datos sintéticos.
// Ejecutar: node --test test/release/despliegue-backend.test.cjs
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');

const d = require('../../scripts/release/despliegue-backend.cjs');

const CLI = join(__dirname, '..', '..', 'scripts', 'release', 'despliegue-backend.cjs');
// Valores FALSOS con marca reconocible: ninguna salida debe contenerlos.
const FALSOS = {
  DB_PASSWORD: 'FALSO-bd-7f3a91',
  LOGIN_LOGS_DB_PASSWORD: 'FALSO-bd-7f3a91',
  AUTH_JWT_SECRET: 'FALSO-jwt-c2d4e6',
  PERSON_VIDEO_STREAM_TICKET_SECRET: 'FALSO-video-a1b2c3',
};
const IMAGEN = `${d.REPOSITORIO}@sha256:${'ab'.repeat(32)}`;
const USUARIO = 'user:persona.prueba@ejemplo.edu.co';

function sinValores(objeto) {
  const texto = JSON.stringify(objeto);
  for (const v of Object.values(FALSOS)) assert.ok(!texto.includes(v), 'una salida contiene un valor sensible');
}

/** Servicio como lo devuelve `gcloud run services describe --format=json` hoy (texto plano). */
function servicioActual() {
  return {
    spec: {
      template: {
        metadata: {
          annotations: {
            'run.googleapis.com/vpc-access-connector': 'organigrama-connector',
            'run.googleapis.com/vpc-access-egress': 'all-traffic',
          },
        },
        spec: {
          serviceAccountName: d.CUENTA_COMPARTIDA,
          containers: [{
            image: 'x',
            env: [
              { name: 'DB_HOST', value: '10.0.0.1' },
              { name: 'DB_USERNAME', value: 'usuario' },
              ...Object.entries(FALSOS).map(([name, value]) => ({ name, value })),
              { name: 'GOOGLE_DRIVE_CV_TOKEN_PATH', value: '/secrets/google-drive-token.json' },
            ],
          }],
        },
      },
    },
  };
}

const VERSIONES = { bd: 3, jwt: 2, video: 1 };

function opFinal(extra = {}) {
  return {
    modo: 'final', imagen: IMAGEN, tag: 'pdf-publicacion', sufijo: 'robusto-1234567',
    commitCorto: '1234567', versiones: VERSIONES,
    retirarLiterales: ['DB_PASSWORD', 'LOGIN_LOGS_DB_PASSWORD', 'AUTH_JWT_SECRET', 'PERSON_VIDEO_STREAM_TICKET_SECRET'],
    ...extra,
  };
}

test('analizarPlantilla: solo nombres; detecta los sensibles en texto plano y la salida VPC', () => {
  const a = d.analizarPlantilla(servicioActual());
  assert.deepEqual(a.sensiblesEnTextoPlano, Object.keys(FALSOS));
  assert.equal(a.salidaVpc, 'all-traffic');
  assert.equal(a.conector, 'organigrama-connector');
  assert.equal(a.cuenta, d.CUENTA_COMPARTIDA);
  sinValores(a);
});

test('construirArgumentos final: cuenta dedicada, digest, secretos fijados, PDF y sin tráfico', () => {
  const args = d.construirArgumentos(opFinal());
  sinValores(args);
  assert.deepEqual(args.slice(0, 3), ['run', 'deploy', 'organigrama-backend']);
  assert.ok(args.includes(`--image=${IMAGEN}`));
  assert.ok(args.includes(`--service-account=${d.CUENTA_DEDICADA}`));
  assert.ok(args.includes('--no-traffic'));
  assert.ok(args.includes('--tag=pdf-publicacion'));
  assert.ok(args.includes('--revision-suffix=robusto-1234567'));
  assert.ok(args.includes(
    '--update-secrets=DB_PASSWORD=organigrama-db-password:3,LOGIN_LOGS_DB_PASSWORD=organigrama-db-password:3,' +
    'AUTH_JWT_SECRET=organigrama-auth-jwt-secret:2,PERSON_VIDEO_STREAM_TICKET_SECRET=organigrama-video-ticket-secret:1',
  ));
  assert.ok(args.includes(
    '--update-env-vars=PDF_RENDER_URL=https://organigrama-pdf-renderer-550902908078.us-central1.run.app,' +
    'PDF_RENDER_AUDIENCIA=https://organigrama-pdf-renderer-550902908078.us-central1.run.app,' +
    'PDF_RENDER_AUTH=metadata,PDF_PHOTO_GOOGLE_VARIANTES=true',
  ));
  // Las variables en texto plano se retiran ANTES de declararlas como secretos.
  const retirar = args.findIndex((a) => a.startsWith('--remove-env-vars='));
  const secretos = args.findIndex((a) => a.startsWith('--update-secrets='));
  assert.ok(retirar > 0 && retirar < secretos);
  assert.equal(args[retirar], '--remove-env-vars=DB_PASSWORD,LOGIN_LOGS_DB_PASSWORD,AUTH_JWT_SECRET,PERSON_VIDEO_STREAM_TICKET_SECRET');
  assert.ok(!args.some((a) => /update-traffic|--to-revisions|--to-latest/.test(a)));
  assert.ok(!args.some((a) => /latest/.test(a)));
});

test('construirArgumentos: sin video, PERSON_VIDEO_STREAM_TICKET_SECRET no se toca', () => {
  const args = d.construirArgumentos(opFinal({ versiones: { bd: 1, jwt: 1, video: 0 } }));
  const retirar = args.find((a) => a.startsWith('--remove-env-vars='));
  assert.ok(!retirar.includes('PERSON_VIDEO'));
  assert.ok(!args.find((a) => a.startsWith('--update-secrets=')).includes('PERSON_VIDEO'));
});

test('construirArgumentos reversión: misma identidad y secretos, sin renderizador', () => {
  const args = d.construirArgumentos(opFinal({ modo: 'reversion', tag: 'reversion-segura', sufijo: 'robusto-06ecd19-segura', commitCorto: '06ecd19' }));
  assert.ok(args.includes(`--service-account=${d.CUENTA_DEDICADA}`));
  assert.ok(!args.some((a) => a.startsWith('--update-env-vars=')));
  const retirar = args.find((a) => a.startsWith('--remove-env-vars='));
  for (const n of d.VARIABLES_PDF) assert.ok(retirar.includes(n));
  assert.ok(args.some((a) => a.startsWith('--update-secrets=') && a.includes('AUTH_JWT_SECRET=organigrama-auth-jwt-secret:2')));
  assert.ok(args.includes('--update-labels=commit=06ecd19,modo=reversion,fotos-manuales=verificadas'));
});

test('construirArgumentos rechaza lo inseguro', () => {
  const casos = [
    [{ versiones: { bd: 0, jwt: 1 } }, /base/],
    [{ versiones: { bd: 'latest', jwt: 1 } }, /base/],
    [{ versiones: { bd: 1, jwt: 1.5 } }, /sesión/],
    [{ cuenta: d.CUENTA_COMPARTIDA }, /compartida/],
    [{ imagen: `${d.REPOSITORIO}:abc` }, /sha256/],
    [{ imagen: `otro-repo/x@sha256:${'0'.repeat(64)}` }, /sha256/],
    [{ renderUrl: 'http://127.0.0.1:3040' }, /run\.app/],
    [{ tag: 'Mayus' }, /Etiqueta/],
    [{ modo: 'otro' }, /modo/],
  ];
  for (const [extra, error] of casos) assert.throws(() => d.construirArgumentos(opFinal(extra)), error);
});

const POLITICA_HOY = {
  bindings: [
    { role: 'roles/iam.serviceAccountUser', members: [`serviceAccount:${d.CUENTA_COMPARTIDA}`] },
    { role: 'roles/run.developer', members: [`serviceAccount:${d.CUENTA_COMPARTIDA}`] },
    { role: 'roles/editor', members: ['serviceAccount:550902908078@cloudservices.gserviceaccount.com'] },
  ],
};

test('validarProyecto: detecta que P-1 no está aplicado', () => {
  const r = d.validarProyecto(POLITICA_HOY);
  assert.equal(r.ok, false);
  assert.match(r.problemas.join(' '), /P-1/);
});

test('validarProyecto: tras P-1 y sin roles de la cuenta dedicada, es válido', () => {
  const tras = { bindings: POLITICA_HOY.bindings.filter((b) => b.role !== 'roles/iam.serviceAccountUser') };
  assert.equal(d.validarProyecto(tras).ok, true);
  const conRol = { bindings: [...tras.bindings, { role: 'roles/viewer', members: [`serviceAccount:${d.CUENTA_DEDICADA}`] }] };
  assert.match(d.validarProyecto(conRol).problemas.join(' '), /cuenta dedicada tiene roles\/viewer/);
});

test('validarCuenta: la cuenta compartida u otra cuenta de servicio no puede actuar como la dedicada', () => {
  assert.equal(d.validarCuenta({}).ok, true);
  const personas = d.validarCuenta({ bindings: [{ role: 'roles/iam.serviceAccountUser', members: [USUARIO] }] });
  assert.equal(personas.ok, true);
  assert.deepEqual(personas.personasConAcceso, ['roles/iam.serviceAccountUser: user:<oculto>']);
  assert.ok(!JSON.stringify(personas).includes('persona.prueba'));
  const compartida = d.validarCuenta({ bindings: [{ role: 'roles/iam.serviceAccountTokenCreator', members: [`serviceAccount:${d.CUENTA_COMPARTIDA}`] }] });
  assert.equal(compartida.ok, false);
  const otra = d.validarCuenta({ bindings: [{ role: 'roles/iam.serviceAccountUser', members: ['serviceAccount:otra@p.iam.gserviceaccount.com'] }] });
  assert.equal(otra.ok, false);
});

test('validarSecreto: solo la cuenta dedicada lee; personas y la compartida se rechazan sin revelar correos', () => {
  const bien = { bindings: [{ role: 'roles/secretmanager.secretAccessor', members: [`serviceAccount:${d.CUENTA_DEDICADA}`] }] };
  assert.equal(d.validarSecreto(bien).ok, true);
  assert.equal(d.validarSecreto({}).ok, false);
  const mal = { bindings: [{ role: 'roles/secretmanager.secretAccessor', members: [`serviceAccount:${d.CUENTA_DEDICADA}`, `serviceAccount:${d.CUENTA_COMPARTIDA}`, USUARIO] }] };
  const r = d.validarSecreto(mal);
  assert.equal(r.ok, false);
  assert.equal(r.problemas.length, 2);
  assert.ok(!JSON.stringify(r).includes('persona.prueba'));
  // Un rol que no da lectura (p. ej. añadir versiones) no se considera lector.
  const gestor = { bindings: [...bien.bindings, { role: 'roles/secretmanager.secretVersionAdder', members: [USUARIO] }] };
  assert.equal(d.validarSecreto(gestor).ok, true);
});

function revision({ cuenta = d.CUENTA_DEDICADA, env, imagen = IMAGEN } = {}) {
  return {
    metadata: { name: 'organigrama-backend-robusto-1234567' },
    spec: { serviceAccountName: cuenta, containers: [{ image: imagen, env }] },
    status: { imageDigest: imagen },
  };
}
const ref = (name, key) => ({ valueFrom: { secretKeyRef: { name, key: String(key) } } });
function envFinal() {
  return [
    { name: 'DB_HOST', value: '10.0.0.1' },
    { name: 'DB_PASSWORD', ...ref('organigrama-db-password', 3) },
    { name: 'LOGIN_LOGS_DB_PASSWORD', ...ref('organigrama-db-password', 3) },
    { name: 'AUTH_JWT_SECRET', ...ref('organigrama-auth-jwt-secret', 2) },
    { name: 'PERSON_VIDEO_STREAM_TICKET_SECRET', ...ref('organigrama-video-ticket-secret', 1) },
    ...Object.entries(d.variablesPdf()).map(([name, value]) => ({ name, value })),
  ];
}
const ESPERADO = { modo: 'final', imagen: IMAGEN, versiones: VERSIONES };

test('validarRevision: revisión correcta', () => {
  const r = d.validarRevision(revision({ env: envFinal() }), ESPERADO);
  assert.equal(r.ok, true, r.problemas.join(' '));
  assert.equal(r.resumen.secretos.length, 4);
});

test('validarRevision: detecta texto plano, versión distinta, cuenta compartida, imagen y PDF', () => {
  const plano = envFinal().map((e) => (e.name === 'AUTH_JWT_SECRET' ? { name: e.name, value: FALSOS.AUTH_JWT_SECRET } : e));
  const r1 = d.validarRevision(revision({ env: plano }), ESPERADO);
  assert.equal(r1.ok, false);
  assert.match(r1.problemas.join(' '), /AUTH_JWT_SECRET sigue en texto plano/);
  sinValores(r1);

  const otraVersion = envFinal().map((e) => (e.name === 'DB_PASSWORD' ? { name: e.name, ...ref('organigrama-db-password', 1) } : e));
  assert.match(d.validarRevision(revision({ env: otraVersion }), ESPERADO).problemas.join(' '), /DB_PASSWORD no apunta/);

  assert.match(d.validarRevision(revision({ env: envFinal(), cuenta: d.CUENTA_COMPARTIDA }), ESPERADO).problemas.join(' '), /corre como/);
  assert.match(d.validarRevision(revision({ env: envFinal(), imagen: `${d.REPOSITORIO}@sha256:${'cd'.repeat(32)}` }), ESPERADO).problemas.join(' '), /imagen/);

  const sinPdf = envFinal().filter((e) => e.name !== 'PDF_RENDER_AUTH');
  assert.match(d.validarRevision(revision({ env: sinPdf }), ESPERADO).problemas.join(' '), /PDF_RENDER_AUTH/);
});

test('validarRevision reversión: sin renderizador; el video puede seguir en texto plano solo si no se trasladó', () => {
  const versiones = { bd: 3, jwt: 2, video: 0 };
  const env = envFinal()
    .filter((e) => !d.VARIABLES_PDF.includes(e.name))
    .map((e) => (e.name === 'PERSON_VIDEO_STREAM_TICKET_SECRET' ? { name: e.name, value: FALSOS.PERSON_VIDEO_STREAM_TICKET_SECRET } : e));
  const r = d.validarRevision(revision({ env }), { modo: 'reversion', imagen: IMAGEN, versiones });
  assert.equal(r.ok, true, r.problemas.join(' '));
  assert.deepEqual(r.resumen.enTextoPlano, ['PERSON_VIDEO_STREAM_TICKET_SECRET']);
  sinValores(r);

  const conPdf = [...env, { name: 'PDF_RENDER_URL', value: d.URL_RENDER }];
  assert.match(d.validarRevision(revision({ env: conPdf }), { modo: 'reversion', imagen: IMAGEN, versiones }).problemas.join(' '), /reversión/);
});

test('validarTrafico: 0 % es válido; cualquier porcentaje, no', () => {
  const svc = (p) => ({ status: { traffic: [{ revisionName: 'r1', tag: 'pdf-publicacion', percent: p }, { revisionName: 'r0', percent: 100 }] } });
  assert.equal(d.validarTrafico(svc(undefined), 'r1').ok, true);
  assert.deepEqual(d.validarTrafico(svc(undefined), 'r1').etiquetas, ['pdf-publicacion']);
  assert.equal(d.validarTrafico(svc(10), 'r1').ok, false);
});

test('CLI: lee JSON por stdin, responde solo nombres; los errores no muestran valores', () => {
  const r = spawnSync(process.execPath, [CLI, 'analizar-plantilla'], { input: JSON.stringify(servicioActual()), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  sinValores(r.stdout);
  assert.deepEqual(JSON.parse(r.stdout).sensiblesEnTextoPlano.length, 4);

  const a = spawnSync(process.execPath, [CLI, 'argumentos'], {
    env: { ...process.env, DESPLIEGUE_OPCIONES: JSON.stringify(opFinal({ cuenta: d.CUENTA_COMPARTIDA })) },
    encoding: 'utf8',
  });
  assert.equal(a.status, 1);
  assert.match(a.stderr, /compartida/);

  // JSON roto que contiene un valor: el error no debe mostrar ningún fragmento.
  const malo = spawnSync(process.execPath, [CLI, 'analizar-plantilla'], {
    input: `{"spec": {"x": "${FALSOS.AUTH_JWT_SECRET}" ,,}`,
    encoding: 'utf8',
  });
  assert.equal(malo.status, 1);
  assert.equal(malo.stderr.trim(), 'Error interno: SyntaxError');
  sinValores(malo.stderr + malo.stdout);
});
