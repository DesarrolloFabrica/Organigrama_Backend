/**
 * Pasa las hojas de vida que solo estaban en «Hojas_De_Vida_OP_Organigrama» a
 * «Hojas de Vida D.O Organigrama» según salidas/plan-49-<fecha>.json.
 * Inactivas → subcarpeta INACTIVOS. Sin persona en el Organigrama → no se mueven.
 * Por defecto SIMULA; con --aplicar mueve (files.update addParents/removeParents:
 * conserva ID, enlace, nombre y permisos) y registra para revertir.cjs.
 *
 *   NODE_PATH=./node_modules node scripts/hv-carpetas-coordinacion/mover-49.cjs [--aplicar]
 */
const fs = require('node:fs');
const path = require('node:path');
const { google } = require('googleapis');

const SALIDAS = path.join(__dirname, 'salidas');
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const aplicar = process.argv.includes('--aplicar');

function destinoDe(f) {
  if (!f.activa) return null; // la cédula no existe en el Organigrama
  if (f.activa === 'No') return 'INACTIVOS';
  return f.destino.replace(/ \(carpeta nueva\)$/, '');
}

async function main() {
  const planFile = fs.readdirSync(SALIDAS).filter((n) => /^plan-49-.*\.json$/.test(n)).sort().pop();
  const plan = JSON.parse(fs.readFileSync(path.join(SALIDAS, planFile), 'utf8'));
  const raiz = plan.destinoRaiz;
  const origenRaiz = plan.origen;

  const t = JSON.parse(fs.readFileSync(path.resolve('secrets/google-drive-token-edicion.json'), 'utf8'));
  const auth = new google.auth.OAuth2(t.client_id, t.client_secret, t.redirect_uri);
  auth.setCredentials({ refresh_token: t.refresh_token });
  const drive = google.drive({ version: 'v3', auth });

  const cache = new Map();
  const creadas = [];
  async function subcarpeta(padre, nombre) {
    const k = `${padre}/${nombre}`;
    if (cache.has(k)) return cache.get(k);
    const r = await drive.files.list({
      q: `'${padre}' in parents and mimeType='${FOLDER_MIME}' and trashed=false and name='${nombre.replace(/'/g, "\\'")}'`,
      fields: 'files(id,name)', supportsAllDrives: true, includeItemsFromAllDrives: true,
    });
    let id = r.data.files && r.data.files[0] && r.data.files[0].id;
    if (!id && aplicar) {
      const c = await drive.files.create({ requestBody: { name: nombre, mimeType: FOLDER_MIME, parents: [padre] }, fields: 'id', supportsAllDrives: true });
      id = c.data.id;
      creadas.push({ nombre, id, padre });
    }
    if (!id) id = `(nueva:${nombre})`;
    cache.set(k, id);
    return id;
  }
  async function resolverRuta(ruta) {
    let padre = raiz;
    for (const parte of ruta.split(' / ')) padre = await subcarpeta(padre, parte);
    return padre;
  }

  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const rutaRegistro = path.join(SALIDAS, `registro-movimientos-49-${ts}.json`);
  const registro = { inicio: new Date().toISOString(), raiz, plan: planFile, aplicar, carpetasCreadas: creadas, movidos: [], omitidos: [], errores: [] };
  const guardar = () => aplicar && fs.writeFileSync(rutaRegistro, JSON.stringify(registro, null, 2), 'utf8');

  const porCarpeta = {};
  for (const f of plan.filas) {
    const destino = destinoDe(f);
    if (!destino) { registro.omitidos.push({ archivo: f.archivo, motivo: 'cédula sin persona: no se mueve' }); continue; }
    try {
      const meta = await drive.files.get({ fileId: f.driveFileId, fields: 'name,parents,trashed', supportsAllDrives: true });
      if (meta.data.trashed || meta.data.name !== f.archivo) { registro.omitidos.push({ archivo: f.archivo, motivo: 'en papelera o renombrado' }); continue; }
      const padres = meta.data.parents || [];
      const destinoId = await resolverRuta(destino);
      porCarpeta[destino] = (porCarpeta[destino] || 0) + 1;
      if (!aplicar) continue;
      await drive.files.update({ fileId: f.driveFileId, addParents: destinoId, removeParents: padres.join(','), fields: 'id', supportsAllDrives: true });
      registro.movidos.push({ driveFileId: f.driveFileId, archivo: f.archivo, desde: padres.join(','), hacia: destinoId, carpeta: destino });
      guardar();
    } catch (e) {
      registro.errores.push({ archivo: f.archivo, error: e.message });
      guardar();
    }
  }
  registro.fin = new Date().toISOString();
  guardar();
  console.log(`[mover-49] Modo: ${aplicar ? 'APLICAR' : 'SIMULACIÓN (no cambia nada)'} · destino raíz ${raiz} · origen ${origenRaiz}`);
  for (const [k, v] of Object.entries(porCarpeta).sort()) console.log(`  ${v}\t${k}${String(cache.get(`${raiz}/${k.split(' / ')[0]}`) || '').startsWith('(nueva') ? ' (carpeta nueva)' : ''}`);
  console.log(`[mover-49] Total: ${Object.values(porCarpeta).reduce((a, b) => a + b, 0)} · omitidos: ${registro.omitidos.length} · errores: ${registro.errores.length}`);
  for (const o of registro.omitidos) console.log(`  omitido: ${o.archivo} (${o.motivo})`);
  for (const e of registro.errores) console.log(`  error: ${e.archivo} (${e.error})`);
  if (creadas.length) console.log(`[mover-49] Carpetas creadas: ${creadas.map((c) => c.nombre).join(', ')}`);
  if (aplicar) console.log(`[mover-49] Registro: ${rutaRegistro}`);
}
main().catch((e) => { console.error('[mover-49] ERROR:', e.message); process.exit(1); });
