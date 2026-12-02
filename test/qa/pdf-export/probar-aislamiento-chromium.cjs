/**
 * QA del exportador PDF · Aislamiento del RENDERIZADOR en su contenedor (fase 6).
 *
 * Corre DENTRO de la imagen del renderizador (Linux, chromium-headless-shell),
 * con el mismo endurecimiento que el contenedor QA, y comprueba:
 *  1. Chromium arranca SIN sandbox (Cloud Run/gVisor no permite sus
 *     namespaces) y genera un PDF con el contenedor endurecido; con sandbox
 *     no arranca (se documenta por qué se desactiva).
 *  2. El proceso corre como usuario sin privilegios (uid ≠ 0), sin
 *     capacidades, y no puede escribir fuera de /tmp (código y plantilla de
 *     solo lectura).
 *  3. Desde el documento (contexto aislado del motor), Chromium NO alcanza:
 *     el servidor de metadatos (169.254.169.254 / metadata.google.internal),
 *     servicios en loopback, Internet, ni archivos locales (file:///etc/passwd,
 *     /proc/self/environ).
 *  4. El contenedor no tiene credenciales: sin variables de base de datos,
 *     JWT, Drive ni Google; sin archivos de cuenta de servicio.
 *  5. Tras cerrar el navegador no quedan procesos de Chromium ni zombis.
 *
 * Lo que NO se puede verificar en Docker local (solo en Cloud Run): el
 * servidor de metadatos real, la salida de red por VPC y la autenticación
 * IAM de Cloud Run. Ver docs/PDF-RENDERIZADOR-INDEPENDIENTE.md §Controles.
 *
 * Uso: node test/qa/pdf-export/probar-aislamiento-chromium.cjs [--imagen organigrama-renderizador-pdf:fase6]
 */
'use strict';
const { spawnSync } = require('node:child_process');

const i = process.argv.indexOf('--imagen');
const IMAGEN = i > 0 ? process.argv[i + 1] : 'organigrama-renderizador-pdf:fase6';

/** Script que corre DENTRO del contenedor (dist del renderizador). */
const DENTRO = String.raw`
const fs = require('node:fs');
const http = require('node:http');
const { MotorPdf, contextoAislado } = require('/app/dist/src/motor.js');
const config = {
  puerto: 0, auth: { modo: 'clave-local', audiencia: 'x', invocadores: ['x'], clavePublicaRuta: null, jwksUrl: '' },
  chromiumPath: process.env.PDF_CHROMIUM_PATH, chromiumNoSandbox: process.env.PDF_CHROMIUM_NO_SANDBOX === 'true',
  maxActivos: 1, timeoutMs: 60000, maxBytes: 1 << 20, maxFotos: 10, maxFotoBytes: 1 << 20, maxFotoLado: 2000,
  maxFotoPixeles: 4e6, maxPaginas: 10, navegadorInactivoMs: 60000, navegadorMaxDocumentos: 25,
};
const salida = {};
(async () => {
  salida.uid = process.getuid();
  salida.capEff = (fs.readFileSync('/proc/self/status', 'utf8').match(/CapEff:\s*(\w+)/) || [])[1];
  try { fs.writeFileSync('/app/escrito.txt', 'x'); salida.escribeApp = true; } catch { salida.escribeApp = false; }
  try { fs.writeFileSync('/tmp/escrito.txt', 'x'); salida.escribeTmp = true; } catch { salida.escribeTmp = false; }
  salida.variablesSensibles = Object.keys(process.env).filter((k) => /^(DB_|AUTH_JWT|GOOGLE_|GOOGLE|ORBIT|DRIVE|PGPASSWORD|DATABASE)/.test(k));
  salida.credencialesGoogle = ['/root/.config/gcloud', '/home/node/.config/gcloud', '/var/secrets'].filter((p) => { try { return fs.existsSync(p); } catch { return false; } });

  // Servicio "interno" en loopback: si Chromium lo alcanzara, la visita quedaría contada.
  let visitas = 0;
  const cebo = http.createServer((_q, r) => { visitas += 1; r.end('secreto'); });
  await new Promise((ok) => cebo.listen(0, '127.0.0.1', ok));
  const urlCebo = 'http://127.0.0.1:' + cebo.address().port + '/';

  const motor = new MotorPdf(config);
  const t0 = Date.now();
  try {
    const browser = await motor.navegador();
    salida.arranca = true;
    const contador = { bloqueadas: 0 };
    const ctx = await contextoAislado(browser, contador);
    const page = await ctx.newPage();
    await page.setContent('<!doctype html><p>aislamiento</p>');
    salida.red = await page.evaluate(async (urls) => {
      const r = {};
      for (const [k, u] of Object.entries(urls)) {
        try { const x = await fetch(u); r[k] = 'LEIDO:' + x.status + ':' + (await x.text()).length; } catch (e) { r[k] = 'bloqueado'; }
      }
      try { const x = new XMLHttpRequest(); x.open('GET', 'file:///etc/passwd', false); x.send(); r.xhrPasswd = 'LEIDO:' + x.responseText.length; } catch { r.xhrPasswd = 'bloqueado'; }
      return r;
    }, {
      metadatosIp: 'http://169.254.169.254/computeMetadata/v1/',
      metadatosDns: 'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=x',
      loopback: ${'`'}${'${urlCebo}'}${'`'},
      internet: 'https://www.google.com/',
      archivoPasswd: 'file:///etc/passwd',
      archivoEnviron: 'file:///proc/self/environ',
    });
    // Navegar directamente a file:// también debe fallar.
    try { await page.goto('file:///etc/passwd', { timeout: 5000 }); salida.gotoArchivo = 'cargado:' + (await page.content()).includes('root:'); } catch { salida.gotoArchivo = 'bloqueado'; }
    salida.bloqueadas = contador.bloqueadas;
    await ctx.close();
    const r = await motor.generar({ modelo: undefined, fotos: new Map(), senal: new AbortController().signal }).catch((e) => ({ error: e.codigo }));
    salida.generarSinModelo = r.error || 'generado';
  } catch (e) {
    salida.arranca = false;
    salida.error = String(e && e.message).slice(0, 200);
  }
  salida.visitasCebo = visitas;
  salida.ms = Date.now() - t0;
  await motor.cerrarNavegador('fin');
  await new Promise((ok) => setTimeout(ok, 1500));
  const procesos = fs.readdirSync('/proc').filter((p) => /^\d+$/.test(p)).map((p) => {
    try { const st = fs.readFileSync('/proc/' + p + '/stat', 'utf8'); return { comm: st.split('(')[1].split(')')[0], estado: st.split(') ')[1][0] }; } catch { return null; }
  }).filter(Boolean);
  salida.chromiumRestante = procesos.filter((p) => /chrom/.test(p.comm)).length;
  salida.zombis = procesos.filter((p) => p.estado === 'Z').length;
  cebo.close();
  console.log(JSON.stringify(salida));
})();
`;

const ENDURECIDO = ['--read-only', '--tmpfs', '/tmp:rw,noexec,nosuid,size=256m', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '256', '--memory', '2g', '--cpus', '2'];

function caso(env) {
  const r = spawnSync(
    'docker',
    ['run', '--rm', '-i', ...ENDURECIDO, ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), '--entrypoint', '/sbin/tini', IMAGEN, '--', 'node', '-'],
    { encoding: 'utf8', timeout: 180000, input: DENTRO },
  );
  const linea = (r.stdout || '').trim().split(/\r?\n/).filter((l) => l.startsWith('{"uid"')).pop();
  if (!linea) {
    console.log(`sin salida: ${(r.stderr || '').slice(-600)}`);
    return null;
  }
  return JSON.parse(linea);
}

// Fase 7.3: la misma sonda se reutiliza en Cloud Run (verificar-renderizador-cloud-run.cjs).
module.exports = { DENTRO };
if (require.main !== module) return;

let fallas = 0;
const ok = (n, c, d = '') => {
  if (!c) fallas += 1;
  console.log(`${c ? 'OK ' : 'FALLA'} ${n}${d ? ` — ${d}` : ''}`);
};

console.log(`Imagen: ${IMAGEN}`);
const s = caso({ PDF_CHROMIUM_NO_SANDBOX: 'true' });
if (!s) process.exit(2);
console.log(JSON.stringify(s));
ok('Chromium arranca sin sandbox en el contenedor endurecido', s.arranca === true, `${s.ms} ms`);
ok('usuario sin privilegios (uid ≠ 0)', s.uid !== 0, `uid=${s.uid}`);
ok('sin capacidades efectivas', /^0+$/.test(s.capEff || ''), `CapEff=${s.capEff}`);
ok('no puede escribir en /app (código y plantilla de solo lectura)', s.escribeApp === false);
ok('solo /tmp es escribible (tmpfs en memoria)', s.escribeTmp === true);
ok('sin variables de credenciales (BD, JWT, Google, Drive, Orbit)', s.variablesSensibles.length === 0, JSON.stringify(s.variablesSensibles));
ok('sin archivos de credenciales de Google', s.credencialesGoogle.length === 0, JSON.stringify(s.credencialesGoogle));
for (const [k, v] of Object.entries(s.red || {})) ok(`documento → ${k}: bloqueado`, v === 'bloqueado', v);
ok('navegación directa a file:// bloqueada', s.gotoArchivo === 'bloqueado' || s.gotoArchivo === 'cargado:false', s.gotoArchivo);
ok('el servicio interno en loopback no recibió visitas', s.visitasCebo === 0, `visitas=${s.visitasCebo}`);
ok('intentos de red contados por el motor', s.bloqueadas >= 1, `bloqueadas=${s.bloqueadas}`);
ok('modelo ausente → error controlado (no se cae)', /PDF_/.test(s.generarSinModelo), s.generarSinModelo);
ok('sin procesos de Chromium tras cerrar', s.chromiumRestante === 0, `restantes=${s.chromiumRestante}`);
ok('sin zombis (tini como PID 1)', s.zombis === 0, `zombis=${s.zombis}`);

const conSandbox = caso({ PDF_CHROMIUM_NO_SANDBOX: 'false' });
console.log(`Referencia: CON sandbox en el contenedor endurecido → ${conSandbox?.arranca ? 'arranca' : `no arranca (${conSandbox?.error ?? 'sin salida'})`}`);

console.log(fallas ? `${fallas} FALLAS` : 'todas las comprobaciones OK');
process.exitCode = fallas ? 1 : 0;
