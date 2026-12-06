// Pruebas estáticas del procedimiento de release: Cloud Build y el script de PowerShell.
// No llama a Google Cloud. Ejecutar: node --test test/release/cloudbuild-produccion.test.cjs
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, existsSync, writeFileSync, mkdtempSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { spawnSync } = require('node:child_process');

const RAIZ = join(__dirname, '..', '..');
const PRODUCCION = readFileSync(join(RAIZ, 'cloudbuild.production.yaml'), 'utf8');
const EXCLUSIVIDAD = readFileSync(join(RAIZ, 'scripts', 'release', 'verificar-exclusividad.cloudbuild.yaml'), 'utf8');
const PS1 = readFileSync(join(RAIZ, 'scripts', 'release', 'desplegar-backend-produccion.ps1'), 'utf8');

/** En Cloud Build, `$` solo puede ser `$$` (bash) o `${…}` (sustitución): otro `$` falla o se sustituye mal. */
function dolaresValidos(texto) {
  const sinComentarios = texto.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  return [...sinComentarios.matchAll(/\$(?!\$|\{)/g)].filter((m) => sinComentarios[m.index - 1] !== '$');
}

/** Extrae los bloques `- |` de bash y los convierte en el script que vería bash. */
function bloquesBash(texto, sustituciones) {
  const lineas = texto.split('\n');
  const bloques = [];
  for (let i = 0; i < lineas.length; i++) {
    const m = /^(\s*)- \|\s*$/.exec(lineas[i]);
    if (!m) continue;
    const cuerpo = [];
    let sangria = null;
    for (i += 1; i < lineas.length; i++) {
      const l = lineas[i];
      if (l.trim() === '') { cuerpo.push(''); continue; }
      const s = /^(\s*)/.exec(l)[1].length;
      if (sangria === null) sangria = s;
      if (s < sangria) { i -= 1; break; }
      cuerpo.push(l.slice(sangria));
    }
    let script = cuerpo.join('\n').replace(/\$\$/g, '$');
    for (const [k, v] of Object.entries(sustituciones)) script = script.split(`\${${k}}`).join(v);
    bloques.push(script);
  }
  return bloques;
}

function bashDisponible() {
  for (const b of ['C:\\Program Files\\Git\\bin\\bash.exe', '/bin/bash', '/usr/bin/bash']) if (existsSync(b)) return b;
  return null;
}

test('cloudbuild.production.yaml construye y publica, pero NO despliega', () => {
  assert.ok(!/run deploy|services update|update-traffic/.test(PRODUCCION));
  assert.ok(!/_TRAFFIC_TAG/.test(PRODUCCION));
  for (const paso of ['descargar-fotos', 'verificar-fotos', 'construir-imagen', 'verificar-contenedor-final', 'publicar-imagen']) {
    assert.ok(PRODUCCION.includes(`id: ${paso}`), paso);
  }
  assert.match(PRODUCCION, /\nimages:\n\s+- \$\{_REGION\}-docker\.pkg\.dev\/\$\{PROJECT_ID\}\/\$\{_REPOSITORY\}\/\$\{_SERVICE\}:\$\{_GIT_SHA\}/);
  assert.match(PRODUCCION, /IMAGEN_PUBLICADA=/);
  assert.deepEqual(dolaresValidos(PRODUCCION), []);
});

test('verificar-exclusividad: control positivo, pruebas negativas y ningún token impreso', () => {
  assert.deepEqual(dolaresValidos(EXCLUSIVIDAD), []);
  for (const p of ['testIamPermissions', 'generateIdToken', '/v1/estado', 'Control, sobre sí misma', '"error"']) assert.ok(EXCLUSIVIDAD.includes(p), p);
  // Ningún `echo` recibe un token como argumento (sí pueden aparecer en condiciones).
  for (const linea of EXCLUSIVIDAD.split('\n')) {
    assert.ok(!/\becho\b[^;|&]*\$\$\{?(TOKEN|IDT)\b/.test(linea), `imprime un token: ${linea.trim()}`);
  }
  assert.ok(!/gcloud (run|iam|projects|secrets) [a-z-]*(add|remove|set|create|delete|update|deploy)/.test(EXCLUSIVIDAD), 'la verificación no debe modificar nada');
});

test('los scripts bash embebidos son sintácticamente válidos', { skip: !bashDisponible() && 'bash no disponible' }, () => {
  const bash = bashDisponible();
  const sust = {
    _GIT_SHA: 'a'.repeat(40), _REGION: 'us-central1', PROJECT_ID: 'p', _REPOSITORY: 'r', _SERVICE: 's',
    _CUENTA_COMPARTIDA: 'c@x', _CUENTA_BACKEND: 'b@x', _CUENTA_RENDER: 'r@x', _URL_RENDER: 'https://r.run.app',
  };
  const dir = mkdtempSync(join(tmpdir(), 'cloudbuild-bash-'));
  try {
    const bloques = [...bloquesBash(PRODUCCION, sust), ...bloquesBash(EXCLUSIVIDAD, sust)];
    assert.ok(bloques.length >= 4);
    bloques.forEach((b, i) => {
      const f = join(dir, `b${i}.sh`);
      writeFileSync(f, b);
      const r = spawnSync(bash, ['-n', f], { encoding: 'utf8' });
      assert.equal(r.status, 0, `bloque ${i}: ${r.stderr}`);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('desplegar-backend-produccion.ps1: nunca mueve tráfico y despliega con la cuenta dedicada por digest', () => {
  assert.ok(!/update-traffic|--to-revisions|--to-latest/.test(PS1.replace(/^\s*#.*$/gm, '')));
  assert.match(PS1, /ValidateSet\('Construir', 'Desplegar', 'Reversion', 'Completo'\)/);
  assert.match(PS1, /organigrama-backend@\$Project\.iam\.gserviceaccount\.com/);
  assert.match(PS1, /'validar-proyecto'/);
  assert.match(PS1, /'validar-secreto'/);
  assert.match(PS1, /'validar-revision'/);
  assert.match(PS1, /'validar-trafico'/);
  // La plantilla del servicio (con valores en texto plano) se analiza en memoria y no se imprime.
  assert.match(PS1, /\$plantilla = Invoke-GcloudTexto/);
  assert.ok(!/Write-Host[^\n]*\$plantilla/.test(PS1));
  assert.ok(!/Write-Host[^\n]*\$(rev|svc)\b/.test(PS1));
  assert.ok(!/Out-File|Set-Content|Add-Content/.test(PS1), 'el script no escribe archivos');
});

test('desplegar-backend-produccion.ps1 es PowerShell válido', { skip: process.platform !== 'win32' && 'solo Windows' }, () => {
  const ruta = join(RAIZ, 'scripts', 'release', 'desplegar-backend-produccion.ps1').replace(/'/g, "''");
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `$e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile('${ruta}', [ref]$null, [ref]$e); $e.Count`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '0');
});
