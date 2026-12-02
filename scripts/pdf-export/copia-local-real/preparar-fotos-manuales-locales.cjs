/**
 * Fotografías manuales · Preparación LOCAL de una foto nueva (fase 6: Director).
 *
 * Sigue el procedimiento oficial (docs/FOTOS-MANUALES.md §7) en lo que se puede
 * hacer SIN tocar producción y deja preparados los pasos que requieren
 * autorización:
 *
 *  - Copia las fotos manuales ya verificadas (inventario versionado, SHA256)
 *    a una carpeta LOCAL protegida (datos-reales-pdf, fuera de Git).
 *  - Agrega la foto nueva con el nombre del procedimiento (`<id>.webp`).
 *  - Escribe un inventario LOCAL (mismo formato; la entrada nueva sin
 *    generación porque el objeto aún no existe en el bucket) y lo verifica
 *    con el verificador oficial (`--mode required --manifest`).
 *  - Imprime la entrada exacta que habría que agregar al inventario
 *    versionado DESPUÉS de subir la foto al bucket privado con autorización.
 *
 * No sube nada, no modifica el bucket ni `release-assets/profile-photos.manifest.json`,
 * y no copia la foto a ningún repositorio.
 *
 * Uso:
 *   node scripts/pdf-export/copia-local-real/preparar-fotos-manuales-locales.cjs \
 *     --id 1144 --origen C:/dev/Organigrama/_integracion/frontend-pdf/public/img/Iron.webp \
 *     [--verificadas C:/dev/Organigrama/_integracion/backend/public/profile-photos] \
 *     [--destino C:/dev/Organigrama/_integracion/datos-reales-pdf/fotos-manuales-fase6]
 */
'use strict';
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const ID = String(arg('id', ''));
const ORIGEN = path.resolve(String(arg('origen', '')));
const VERIFICADAS = path.resolve(arg('verificadas', 'C:/dev/Organigrama/_integracion/backend/public/profile-photos'));
const DESTINO = path.resolve(arg('destino', 'C:/dev/Organigrama/_integracion/datos-reales-pdf/fotos-manuales-fase6'));
const RAIZ = path.resolve(__dirname, '../../..');
const MANIFIESTO = path.join(RAIZ, 'release-assets', 'profile-photos.manifest.json');
const VERIFICADOR = path.join(RAIZ, 'release-assets', 'verify-profile-photos.cjs');

if (!/^\d{1,15}$/.test(ID)) throw new Error('--id: id numérico de la persona.');
if (!fs.existsSync(ORIGEN)) throw new Error(`No existe el origen ${ORIGEN}.`);
if (!/[\\/]datos-reales-pdf[\\/]/.test(DESTINO + path.sep)) throw new Error('El destino debe estar dentro de la carpeta protegida datos-reales-pdf.');

const bytes = fs.readFileSync(ORIGEN);
if (bytes.subarray(0, 4).toString('latin1') !== 'RIFF' || bytes.subarray(8, 12).toString('latin1') !== 'WEBP') {
  throw new Error('El origen no es WebP (el procedimiento usa <id>.webp).');
}

// 1) Fotos ya verificadas: se comprueban ANTES de copiarlas.
execFileSync(process.execPath, [VERIFICADOR, '--mode', 'required', '--dir', VERIFICADAS], { stdio: 'pipe' });
const carpeta = path.join(DESTINO, 'profile-photos');
fs.mkdirSync(carpeta, { recursive: true });
const manifiesto = JSON.parse(fs.readFileSync(MANIFIESTO, 'utf8'));
if (manifiesto.photos.some((p) => p.personId === ID)) throw new Error(`La persona ${ID} ya está en el inventario versionado.`);
for (const p of manifiesto.photos) fs.copyFileSync(path.join(VERIFICADAS, p.file), path.join(carpeta, p.file));

// 2) Foto nueva con el nombre del procedimiento.
const archivo = `${ID}.webp`;
fs.copyFileSync(ORIGEN, path.join(carpeta, archivo));
const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
const objeto = `gs://${manifiesto.storage.bucket}/${manifiesto.storage.prefix}${archivo}`;
const entrada = { personId: ID, file: archivo, object: objeto, sha256 };

// 3) Inventario LOCAL (formato oficial) y verificación oficial.
const local = { ...manifiesto, photos: [...manifiesto.photos, entrada] };
const rutaLocal = path.join(DESTINO, 'profile-photos.manifest.local.json');
fs.writeFileSync(rutaLocal, `${JSON.stringify(local, null, 2)}\n`);
execFileSync(process.execPath, [VERIFICADOR, '--mode', 'required', '--dir', carpeta, '--manifest', rutaLocal], { stdio: 'inherit' });

console.log(
  JSON.stringify(
    {
      carpetaLocal: carpeta,
      inventarioLocal: rutaLocal,
      fotos: local.photos.length,
      nueva: { ...entrada, bytes: bytes.length },
      pendienteConAutorizacion: [
        `gcloud storage cp ${archivo} ${objeto} --content-type=image/webp --cache-control="private, no-store"`,
        `gcloud storage objects describe ${objeto} --format="value(generation)"`,
        `Agregar al inventario versionado: ${JSON.stringify({ ...entrada, object: `${objeto}#<generación>` })}`,
        'Actualizar la prueba que fija los ids (npm run test:release-assets) y desplegar con el procedimiento oficial.',
      ],
    },
    null,
    1,
  ),
);
