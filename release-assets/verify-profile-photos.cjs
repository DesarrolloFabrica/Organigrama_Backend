#!/usr/bin/env node
/**
 * Verificación de las fotografías manuales de perfil (release assets).
 *
 * Las fotos reales NO se versionan. El inventario versionado
 * (`profile-photos.manifest.json`) fija, para cada una, el id de la persona,
 * el archivo, el objeto privado de GCS y el SHA256 esperado.
 *
 * Modos:
 *   --mode required   (por defecto) La carpeta debe contener EXACTAMENTE las
 *                     fotos del inventario, con su SHA256. Cualquier faltante,
 *                     diferencia o archivo extra detiene la construcción.
 *   --mode synthetic  Solo para pruebas locales con datos sintéticos: la
 *                     carpeta NO debe contener fotografías reales. La imagen
 *                     resultante no es válida para producción.
 *   --list-objects    Imprime "<objeto>\t<archivo>" por foto (paso de descarga).
 *   --check-manifest  Solo valida el inventario.
 *
 * Sin dependencias: se ejecuta en Cloud Build, en el Dockerfile y en local.
 * Ver docs/FOTOS-MANUALES.md.
 */
'use strict';

const { createHash } = require('node:crypto');
const { existsSync, readdirSync, readFileSync, statSync } = require('node:fs');
const { join, resolve } = require('node:path');

const DEFAULT_MANIFEST = join(__dirname, 'profile-photos.manifest.json');
/** Mismo patrón que `LocalProfilePhotosIndex` en el backend. */
const PHOTO_FILE = /^(\d+)\.(webp|jpe?g|png|gif)$/i;
/** Archivos de imagen (cualquier nombre) que no pueden colarse sin inventario. */
const IMAGE_LIKE = /\.(webp|jpe?g|png|gif|avif|heic|bmp|tiff?)$/i;
const ALLOWED_EXTRA_FILES = new Set(['.gitkeep']);
const ALLOWED_PHOTO_KEYS = new Set(['personId', 'file', 'object', 'sha256']);

class PhotoVerificationError extends Error {
  constructor(problems) {
    super(problems.join('\n'));
    this.name = 'PhotoVerificationError';
    this.problems = problems;
  }
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Valida la forma del inventario. Devuelve la lista de fotos. */
function validateManifest(manifest) {
  const problems = [];
  if (!manifest || typeof manifest !== 'object') {
    throw new PhotoVerificationError(['El inventario no es un objeto JSON.']);
  }
  if (manifest.schemaVersion !== 1) {
    problems.push(`schemaVersion no soportado: ${manifest.schemaVersion}`);
  }
  const bucket = manifest.storage && manifest.storage.bucket;
  const prefix = manifest.storage && manifest.storage.prefix;
  if (typeof bucket !== 'string' || !/^[a-z0-9][a-z0-9._-]{1,220}$/.test(bucket)) {
    problems.push('storage.bucket ausente o inválido.');
  }
  if (typeof prefix !== 'string' || (prefix !== '' && !prefix.endsWith('/'))) {
    problems.push('storage.prefix debe terminar en "/".');
  }
  const photos = Array.isArray(manifest.photos) ? manifest.photos : null;
  if (!photos || photos.length === 0) {
    problems.push('El inventario no contiene fotografías.');
    throw new PhotoVerificationError(problems);
  }

  const seenIds = new Set();
  const seenFiles = new Set();
  photos.forEach((photo, index) => {
    const where = `photos[${index}]`;
    if (!photo || typeof photo !== 'object') {
      problems.push(`${where}: entrada inválida.`);
      return;
    }
    for (const key of Object.keys(photo)) {
      if (!ALLOWED_PHOTO_KEYS.has(key)) {
        problems.push(
          `${where}: campo no permitido "${key}" (solo personId, file, object, sha256).`,
        );
      }
    }
    const { personId, file, object, sha256 } = photo;
    if (typeof personId !== 'string' || !/^\d+$/.test(personId)) {
      problems.push(`${where}: personId debe ser un id numérico en texto.`);
    }
    const match = typeof file === 'string' ? PHOTO_FILE.exec(file) : null;
    if (!match) {
      problems.push(`${where}: file debe ser "<personId>.webp|jpg|png|gif".`);
    } else if (match[1] !== personId) {
      problems.push(`${where}: file "${file}" no corresponde a personId ${personId}.`);
    }
    if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
      problems.push(`${where}: sha256 debe tener 64 caracteres hexadecimales en minúscula.`);
    }
    const expectedObject = `gs://${bucket}/${prefix}${file}`;
    if (
      typeof object !== 'string' ||
      !(object === expectedObject || new RegExp(`^${escapeRegExp(expectedObject)}#\\d+$`).test(object))
    ) {
      problems.push(`${where}: object debe ser "${expectedObject}" (opcionalmente "#<generación>").`);
    }
    if (seenIds.has(personId)) problems.push(`${where}: personId ${personId} repetido.`);
    if (seenFiles.has(String(file).toLowerCase())) problems.push(`${where}: archivo ${file} repetido.`);
    seenIds.add(personId);
    seenFiles.add(String(file).toLowerCase());
  });

  if (problems.length > 0) throw new PhotoVerificationError(problems);
  return photos;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function loadManifest(manifestPath = DEFAULT_MANIFEST) {
  if (!existsSync(manifestPath)) {
    throw new PhotoVerificationError([`No existe el inventario: ${manifestPath}`]);
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    throw new PhotoVerificationError([
      `Inventario ilegible (${manifestPath}): ${err instanceof Error ? err.message : String(err)}`,
    ]);
  }
  return { manifest: parsed, photos: validateManifest(parsed) };
}

function listDirectory(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => statSync(join(dir, name)).isFile());
}

/**
 * Producción: la carpeta contiene exactamente las fotos del inventario.
 * Devuelve un resumen; lanza PhotoVerificationError con todos los problemas.
 */
function verifyRequired(dir, photos) {
  const problems = [];
  if (!existsSync(dir)) {
    throw new PhotoVerificationError([`No existe la carpeta de fotos: ${dir}`]);
  }
  const present = listDirectory(dir);
  const expectedFiles = new Set(photos.map((p) => p.file));

  for (const photo of photos) {
    const path = join(dir, photo.file);
    if (!existsSync(path)) {
      problems.push(`FALTA ${photo.file} (persona ${photo.personId}).`);
      continue;
    }
    const actual = sha256File(path);
    if (actual !== photo.sha256) {
      problems.push(
        `SHA256 DISTINTO en ${photo.file} (persona ${photo.personId}): esperado ${photo.sha256}, obtenido ${actual}.`,
      );
    }
  }
  for (const name of present) {
    if (expectedFiles.has(name) || ALLOWED_EXTRA_FILES.has(name)) continue;
    problems.push(`ARCHIVO NO INVENTARIADO en la carpeta de fotos: ${name}.`);
  }

  if (problems.length > 0) throw new PhotoVerificationError(problems);
  return { mode: 'required', verified: photos.length, dir };
}

/** Pruebas locales sintéticas: ninguna fotografía real en la carpeta. */
function verifySynthetic(dir) {
  const present = listDirectory(dir);
  const images = present.filter((name) => IMAGE_LIKE.test(name) || PHOTO_FILE.test(name));
  if (images.length > 0) {
    throw new PhotoVerificationError([
      `Modo synthetic con fotografías presentes (${images.join(', ')}). ` +
        'Una imagen sintética no debe contener fotos reales.',
    ]);
  }
  return { mode: 'synthetic', verified: 0, dir };
}

function parseArgs(argv) {
  const args = { mode: 'required', dir: null, manifest: DEFAULT_MANIFEST, listObjects: false, checkManifest: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--mode') args.mode = argv[++i];
    else if (arg === '--dir') args.dir = argv[++i];
    else if (arg === '--manifest') args.manifest = argv[++i];
    else if (arg === '--list-objects') args.listObjects = true;
    else if (arg === '--check-manifest') args.checkManifest = true;
    else throw new PhotoVerificationError([`Argumento desconocido: ${arg}`]);
  }
  if (!['required', 'synthetic'].includes(args.mode)) {
    throw new PhotoVerificationError([
      `Modo inválido "${args.mode}". Use required (producción) o synthetic (solo pruebas locales).`,
    ]);
  }
  return args;
}

function main(argv) {
  const args = parseArgs(argv);
  const { photos } = loadManifest(resolve(args.manifest));

  if (args.listObjects) {
    for (const photo of photos) process.stdout.write(`${photo.object}\t${photo.file}\n`);
    return 0;
  }
  if (args.checkManifest) {
    console.log(`[fotos-manuales] Inventario válido: ${photos.length} fotografías.`);
    return 0;
  }
  const dir = resolve(args.dir || join(process.cwd(), 'public', 'profile-photos'));
  if (args.mode === 'synthetic') {
    verifySynthetic(dir);
    console.warn(
      `[fotos-manuales] MODO SYNTHETIC: ${dir} sin fotografías reales. ` +
        'Esta imagen NO es válida para producción.',
    );
    return 0;
  }
  const result = verifyRequired(dir, photos);
  console.log(
    `[fotos-manuales] OK: ${result.verified}/${photos.length} fotografías verificadas por SHA256 en ${dir}.`,
  );
  return 0;
}

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    const problems = err instanceof PhotoVerificationError ? err.problems : [String(err && err.stack ? err.stack : err)];
    console.error('[fotos-manuales] CONSTRUCCIÓN BLOQUEADA. Problemas:');
    for (const problem of problems) console.error(`  - ${problem}`);
    console.error(
      '[fotos-manuales] Las fotografías manuales se descargan del bucket privado con ' +
        '`cloudbuild.production.yaml`. Ver docs/FOTOS-MANUALES.md.',
    );
    process.exitCode = 1;
  }
}

module.exports = {
  DEFAULT_MANIFEST,
  PhotoVerificationError,
  loadManifest,
  main,
  parseArgs,
  sha256File,
  validateManifest,
  verifyRequired,
  verifySynthetic,
};
