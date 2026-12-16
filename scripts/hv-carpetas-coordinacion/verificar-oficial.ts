import * as dotenv from 'dotenv';
dotenv.config({ quiet: true } as any);
import { createDriveCvClient, inventoryCvPdfFiles } from '../../src/database/scripts/utils/google-drive-cv-client';
(async () => {
  const drive = createDriveCvClient();
  const inv = await inventoryCvPdfFiles('1ZNdLeKoR-KiUqoKnG4NBJT2-sWj6Yy5D', drive);
  const por: Record<string, number> = {};
  for (const f of inv.files) { const k = f.folderPath.join(' / ') || '(raíz)'; por[k] = (por[k] ?? 0) + 1; }
  const docs = new Set(inv.files.map((f) => f.document));
  let comp = 0, noComp = 0;
  for (const f of inv.files) { const r = await drive.files.get({ fileId: f.driveFileId, fields: 'shared', supportsAllDrives: true }); r.data.shared ? comp++ : noComp++; }
  console.log(`carpetas=${inv.foldersVisited} pdfs=${inv.pdfCount} cedulasDistintas=${docs.size} compartidos=${comp} noCompartidos=${noComp}`);
  console.log(por);
})().catch((e) => { console.error(e.message); process.exit(1); });
