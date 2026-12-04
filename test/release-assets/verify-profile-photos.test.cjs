// Pruebas del verificador de fotografías manuales. Solo archivos sintéticos.
// Ejecutar: npm run test:release-assets
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { mkdtempSync, writeFileSync, rmSync, mkdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');

const verifier = require('../../release-assets/verify-profile-photos.cjs');

const SCRIPT = join(__dirname, '..', '..', 'release-assets', 'verify-profile-photos.cjs');
const BUCKET = 'bucket-sintetico';

function sha(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Crea carpeta + inventario sintéticos con dos "fotos" de bytes arbitrarios. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'fotos-manuales-'));
  const dir = join(root, 'public', 'profile-photos');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '.gitkeep'), '\r\n');
  const files = { '11.webp': Buffer.from('sintetica-11'), '22.webp': Buffer.from('sintetica-22') };
  for (const [name, bytes] of Object.entries(files)) writeFileSync(join(dir, name), bytes);
  const manifest = {
    schemaVersion: 1,
    description: 'sintético',
    storage: { bucket: BUCKET, prefix: 'profile-photos/' },
    photos: Object.entries(files).map(([file, bytes]) => ({
      personId: file.split('.')[0],
      file,
      object: `gs://${BUCKET}/profile-photos/${file}#123`,
      sha256: sha(bytes),
    })),
  };
  const manifestPath = join(root, 'manifest.json');
  writeFileSync(manifestPath, JSON.stringify(manifest));
  return { root, dir, manifest, manifestPath, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

function run(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
}

test('el inventario versionado es válido y tiene las 7 fotografías esperadas', () => {
  const { photos } = verifier.loadManifest();
  assert.deepEqual(
    photos.map((p) => p.personId).sort(),
    ['1080', '1118', '1129', '1141', '1144', '1154', '601'],
  );
  for (const p of photos) {
    assert.deepEqual(Object.keys(p).sort(), ['file', 'object', 'personId', 'sha256']);
    assert.match(p.object, /^gs:\/\/it-fab-contenido-edu-5-organigrama-release-assets\/profile-photos\/\d+\.webp#\d+$/);
  }
});

test('required: acepta la carpeta con exactamente las fotos del inventario', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const res = run(['--manifest', f.manifestPath, '--dir', f.dir]);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /OK: 2\/2/);
});

test('required: bloquea si falta una fotografía', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  rmSync(join(f.dir, '22.webp'));
  const res = run(['--manifest', f.manifestPath, '--dir', f.dir]);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /CONSTRUCCIÓN BLOQUEADA/);
  assert.match(res.stderr, /FALTA 22\.webp/);
});

test('required: bloquea si el SHA256 no coincide', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  writeFileSync(join(f.dir, '11.webp'), Buffer.from('alterada'));
  const res = run(['--manifest', f.manifestPath, '--dir', f.dir]);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /SHA256 DISTINTO en 11\.webp/);
});

test('required: bloquea una fotografía no inventariada', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  writeFileSync(join(f.dir, '33.webp'), Buffer.from('intrusa'));
  const res = run(['--manifest', f.manifestPath, '--dir', f.dir]);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /ARCHIVO NO INVENTARIADO.*33\.webp/);
});

test('required: bloquea una carpeta vacía (copia limpia sin fotos)', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  rmSync(join(f.dir, '11.webp'));
  rmSync(join(f.dir, '22.webp'));
  const res = run(['--manifest', f.manifestPath, '--dir', f.dir]);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /FALTA 11\.webp/);
  assert.match(res.stderr, /FALTA 22\.webp/);
});

test('synthetic: acepta una carpeta sin fotos reales', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  rmSync(join(f.dir, '11.webp'));
  rmSync(join(f.dir, '22.webp'));
  const res = run(['--manifest', f.manifestPath, '--dir', f.dir, '--mode', 'synthetic']);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stderr, /NO es válida para producción/);
});

test('synthetic: rechaza si hay fotografías en la carpeta', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const res = run(['--manifest', f.manifestPath, '--dir', f.dir, '--mode', 'synthetic']);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Modo synthetic con fotografías presentes/);
});

test('un modo desconocido no permite saltarse la verificación', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const res = run(['--manifest', f.manifestPath, '--dir', f.dir, '--mode', 'skip']);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Modo inválido/);
});

test('--list-objects imprime objeto y archivo por foto', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const res = run(['--manifest', f.manifestPath, '--list-objects']);
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(res.stdout.trim().split('\n'), [
    `gs://${BUCKET}/profile-photos/11.webp#123\t11.webp`,
    `gs://${BUCKET}/profile-photos/22.webp#123\t22.webp`,
  ]);
});

test('el inventario rechaza campos extra (datos personales) y referencias incoherentes', () => {
  const base = {
    schemaVersion: 1,
    storage: { bucket: BUCKET, prefix: 'profile-photos/' },
    photos: [{ personId: '11', file: '11.webp', object: `gs://${BUCKET}/profile-photos/11.webp`, sha256: 'a'.repeat(64) }],
  };
  assert.doesNotThrow(() => verifier.validateManifest(base));
  const conNombre = structuredClone(base);
  conNombre.photos[0].name = 'Persona Real';
  assert.throws(() => verifier.validateManifest(conNombre), /campo no permitido "name"/);
  const otroId = structuredClone(base);
  otroId.photos[0].file = '12.webp';
  assert.throws(() => verifier.validateManifest(otroId), /no corresponde a personId 11/);
  const otroBucket = structuredClone(base);
  otroBucket.photos[0].object = 'gs://bucket-publico/profile-photos/11.webp';
  assert.throws(() => verifier.validateManifest(otroBucket), /object debe ser/);
  const shaMalo = structuredClone(base);
  shaMalo.photos[0].sha256 = 'XYZ';
  assert.throws(() => verifier.validateManifest(shaMalo), /sha256/);
  const repetido = structuredClone(base);
  repetido.photos.push({ ...base.photos[0] });
  assert.throws(() => verifier.validateManifest(repetido), /repetido/);
});
