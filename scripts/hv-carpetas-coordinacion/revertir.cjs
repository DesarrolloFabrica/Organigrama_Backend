/**
 * Deshace un registro de mover.cjs: devuelve cada archivo a la raíz.
 * Por defecto SIMULA. Con --aplicar revierte. Las carpetas creadas no se
 * borran: si quedan vacías se informan para quitarlas a mano.
 *
 *   NODE_PATH=./node_modules node scripts/hv-carpetas-coordinacion/revertir.cjs --registro=<ruta> [--aplicar]
 */
const fs = require('node:fs');
const path = require('node:path');
const { google } = require('googleapis');

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, ...v] = a.replace(/^--/, '').split('=');
  return [k, v.length ? v.join('=') : true];
}));
const aplicar = args.aplicar === true;

async function main() {
  if (typeof args.registro !== 'string') throw new Error('Falta --registro=<ruta>');
  const reg = JSON.parse(fs.readFileSync(path.resolve(args.registro), 'utf8'));
  const t = JSON.parse(fs.readFileSync(path.resolve('secrets/google-drive-token-edicion.json'), 'utf8'));
  const auth = new google.auth.OAuth2(t.client_id, t.client_secret, t.redirect_uri);
  auth.setCredentials({ refresh_token: t.refresh_token });
  const drive = google.drive({ version: 'v3', auth });
  let ok = 0, omitidos = 0;
  for (const m of reg.movidos) {
    const meta = await drive.files.get({ fileId: m.driveFileId, fields: 'parents', supportsAllDrives: true });
    if (!(meta.data.parents || []).includes(m.hacia)) { omitidos++; console.log(`  omitido: ${m.archivo} (ya no está en ${m.carpeta})`); continue; }
    if (aplicar) await drive.files.update({ fileId: m.driveFileId, addParents: m.desde, removeParents: m.hacia, supportsAllDrives: true });
    ok++;
  }
  console.log(`[revertir] ${aplicar ? 'Devueltos' : 'Se devolverían'} a la raíz: ${ok} · omitidos: ${omitidos}`);
  if (reg.carpetasCreadas.length) console.log(`[revertir] Carpetas creadas (no se borran): ${reg.carpetasCreadas.map((c) => c.nombre).join(', ')}`);
}
main().catch((e) => { console.error('[revertir] ERROR:', e.message); process.exit(1); });
