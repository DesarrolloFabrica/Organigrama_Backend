import * as dotenv from 'dotenv';
dotenv.config({ quiet: true } as any);
import { createDriveCvClient, inventoryCvPdfFiles } from '../../src/database/scripts/utils/google-drive-cv-client';
(async () => {
  const drive = createDriveCvClient();
  for (const id of ['1ZNdLeKoR-KiUqoKnG4NBJT2-sWj6Yy5D', '1Xed3UEQq8SITsElPRyZkaXwqTylsDw8L']) {
    const m = await drive.files.get({ fileId: id, fields: 'name,parents,trashed', supportsAllDrives: true });
    console.log(id, JSON.stringify(m.data));
  }
  const inv = await inventoryCvPdfFiles('1ZNdLeKoR-KiUqoKnG4NBJT2-sWj6Yy5D', drive);
  const por: Record<string, number> = {};
  for (const f of inv.files) { const k = f.folderPath.join(' / ') || '(raíz)'; por[k] = (por[k] ?? 0) + 1; }
  console.log(`carpetas=${inv.foldersVisited} pdfs=${inv.pdfCount}`); console.log(por);
})().catch((e) => { console.error(e.message); process.exit(1); });
