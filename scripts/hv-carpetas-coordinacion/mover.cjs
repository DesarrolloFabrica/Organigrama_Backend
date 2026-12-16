/**
 * Mueve las hojas de vida a subcarpetas por coordinación según el plan de
 * propuesta.ts. Por defecto SIMULA (solo lee Drive). Con --aplicar mueve.
 *
 * - Crea las subcarpetas DENTRO de la carpeta raíz si no existen.
 * - Mueve con files.update(addParents/removeParents): conserva ID, enlace,
 *   nombre y permisos compartidos. Nunca copia ni renombra.
 * - Solo mueve archivos que siguen en la raíz (verifica el padre actual).
 * - Registra cada movimiento en salidas/registro-movimientos-<ts>.json
 *   (lo usa revertir.cjs).
 *
 * Opciones:
 *   --plan=<ruta>          plan JSON (por defecto el más reciente en salidas/)
 *   --areas-sin-coord      Prácticas/Proyección Social (activos sin coordinación)
 *                          van a una carpeta con su área registrada
 *   --inactivos=<carpeta>  mueve los inactivos a esa carpeta (p. ej. INACTIVOS)
 *   --aplicar              ejecuta los movimientos (sin esto, simula)
 *
 * Ejecutar desde Organigrama_Backend:
 *   NODE_PATH=./node_modules node scripts/hv-carpetas-coordinacion/mover.cjs [opciones]
 */
const fs = require('node:fs');
const path = require('node:path');
const { google } = require('googleapis');

const SALIDAS = path.join(__dirname, 'salidas');
const TOKEN = path.resolve('secrets/google-drive-token-edicion.json');
const FOLDER_MIME = 'application/vnd.google-apps.folder';

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, ...v] = a.replace(/^--/, '').split('=');
    return [k, v.length ? v.join('=') : true];
  }),
);
const aplicar = args.aplicar === true;

function planMasReciente() {
  const f = fs.readdirSync(SALIDAS).filter((n) => /^plan-movimientos-.*\.json$/.test(n)).sort().pop();
  if (!f) throw new Error('No hay plan en salidas/. Ejecute propuesta.ts primero.');
  return path.join(SALIDAS, f);
}

function nombreCarpeta(area) {
  return (area || '').replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim() || 'SIN AREA';
}

function destinoDe(fila) {
  if (fila.accion === 'MOVER') return fila.carpetaDestino;
  if (fila.accion !== 'QUEDA_EN_RAIZ') return null;
  if (args['areas-sin-coord'] && fila.observacion.startsWith('Activa, pero') && fila.areaRegistrada)
    return nombreCarpeta(fila.areaRegistrada);
  if (typeof args.inactivos === 'string' && fila.activa === 'No') return nombreCarpeta(args.inactivos);
  return null;
}

async function main() {
  const rutaPlan = typeof args.plan === 'string' ? path.resolve(args.plan) : planMasReciente();
  const plan = JSON.parse(fs.readFileSync(rutaPlan, 'utf8'));
  const raiz = plan.rootFolderId;

  const t = JSON.parse(fs.readFileSync(TOKEN, 'utf8'));
  const auth = new google.auth.OAuth2(t.client_id, t.client_secret, t.redirect_uri);
  auth.setCredentials({ refresh_token: t.refresh_token, access_token: t.access_token, expiry_date: t.expiry_date });
  const drive = google.drive({ version: 'v3', auth });

  // Subcarpetas existentes en la raíz.
  const existentes = new Map();
  let pageToken;
  do {
    const r = await drive.files.list({
      q: `'${raiz}' in parents and mimeType='${FOLDER_MIME}' and trashed=false`,
      fields: 'nextPageToken, files(id,name)', pageSize: 1000, pageToken,
      supportsAllDrives: true, includeItemsFromAllDrives: true,
    });
    for (const f of r.data.files || []) existentes.set(f.name, f.id);
    pageToken = r.data.nextPageToken;
  } while (pageToken);

  const movimientos = plan.filas
    .map((f) => ({ fila: f, destino: destinoDe(f) }))
    .filter((m) => m.destino);

  const carpetasNecesarias = [...new Set(movimientos.map((m) => m.destino))].sort();
  console.log(`[mover] Modo: ${aplicar ? 'APLICAR' : 'SIMULACIÓN (no cambia nada)'}`);
  console.log(`[mover] Plan: ${rutaPlan}`);
  console.log(`[mover] Carpetas destino: ${carpetasNecesarias.map((c) => `${c}${existentes.has(c) ? ' (ya existe)' : ' (nueva)'}`).join(', ')}`);

  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const rutaRegistro = path.join(SALIDAS, `registro-movimientos-${ts}.json`);
  const registro = { inicio: new Date().toISOString(), raiz, plan: rutaPlan, aplicar, carpetasCreadas: [], movidos: [], omitidos: [], errores: [] };
  const guardar = () => aplicar && fs.writeFileSync(rutaRegistro, JSON.stringify(registro, null, 2), 'utf8');

  for (const nombre of carpetasNecesarias) {
    if (existentes.has(nombre)) continue;
    if (!aplicar) continue;
    const r = await drive.files.create({
      requestBody: { name: nombre, mimeType: FOLDER_MIME, parents: [raiz] },
      fields: 'id,name', supportsAllDrives: true,
    });
    existentes.set(nombre, r.data.id);
    registro.carpetasCreadas.push({ nombre, id: r.data.id });
    guardar();
  }

  const porCarpeta = {};
  for (const { fila, destino } of movimientos) {
    try {
      const meta = await drive.files.get({ fileId: fila.driveFileId, fields: 'id,name,parents,trashed', supportsAllDrives: true });
      const padres = meta.data.parents || [];
      if (meta.data.trashed) { registro.omitidos.push({ archivo: fila.archivo, motivo: 'en la papelera' }); continue; }
      if (meta.data.name !== fila.archivo) { registro.omitidos.push({ archivo: fila.archivo, motivo: `cambió de nombre a ${meta.data.name}` }); continue; }
      if (!padres.includes(raiz)) { registro.omitidos.push({ archivo: fila.archivo, motivo: 'ya no está en la raíz' }); continue; }
      porCarpeta[destino] = (porCarpeta[destino] || 0) + 1;
      if (!aplicar) continue;
      const destinoId = existentes.get(destino);
      await drive.files.update({
        fileId: fila.driveFileId, addParents: destinoId, removeParents: raiz,
        fields: 'id,parents', supportsAllDrives: true,
      });
      registro.movidos.push({ driveFileId: fila.driveFileId, archivo: fila.archivo, desde: raiz, hacia: destinoId, carpeta: destino });
      guardar();
    } catch (e) {
      registro.errores.push({ archivo: fila.archivo, error: e.message });
      guardar();
    }
  }

  registro.fin = new Date().toISOString();
  guardar();
  console.log(`[mover] ${aplicar ? 'Movidos' : 'Se moverían'} por carpeta:`);
  for (const [k, v] of Object.entries(porCarpeta).sort()) console.log(`  ${v}\t${k}`);
  console.log(`[mover] Total: ${Object.values(porCarpeta).reduce((a, b) => a + b, 0)} · omitidos: ${registro.omitidos.length} · errores: ${registro.errores.length}`);
  for (const o of registro.omitidos) console.log(`  omitido: ${o.archivo} (${o.motivo})`);
  for (const e of registro.errores) console.log(`  error: ${e.archivo} (${e.error})`);
  if (aplicar) console.log(`[mover] Registro: ${rutaRegistro}`);
}

main().catch((e) => { console.error('[mover] ERROR:', e.message); process.exit(1); });
