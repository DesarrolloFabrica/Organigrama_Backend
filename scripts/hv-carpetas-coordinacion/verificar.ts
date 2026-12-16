import * as dotenv from 'dotenv';
dotenv.config({ quiet: true } as any);
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDriveCvClient, inventoryCvPdfFiles } from '../../src/database/scripts/utils/google-drive-cv-client';
(async () => {
  const plan = JSON.parse(readFileSync(join(__dirname, 'salidas/plan-movimientos-2026-12-15.json'), 'utf8'));
  const inv = await inventoryCvPdfFiles();
  const byId = new Map(inv.files.map((f) => [f.driveFileId, f]));
  let mismoId = 0, faltan = 0;
  for (const f of plan.filas) byId.has(f.driveFileId) ? mismoId++ : faltan++;
  const porCarpeta: Record<string, number> = {};
  for (const f of inv.files) { const k = f.folderPath.join(' / ') || '(raíz)'; porCarpeta[k] = (porCarpeta[k] ?? 0) + 1; }
  console.log(`Token del sistema (solo lectura): carpetas=${inv.foldersVisited} pdfs=${inv.pdfCount}`);
  console.log(`Mismo ID que antes: ${mismoId} · desaparecidos: ${faltan}`);
  console.log(porCarpeta);
  const drive = createDriveCvClient();
  let conPermisos = 0, sinPermisos = 0;
  for (const f of inv.files) {
    const r = await drive.files.get({ fileId: f.driveFileId, fields: 'shared,webViewLink', supportsAllDrives: true });
    r.data.shared ? conPermisos++ : sinPermisos++;
  }
  console.log(`Compartidos: ${conPermisos} · no compartidos: ${sinPermisos}`);
})().catch((e) => { console.error(e.message); process.exit(1); });
