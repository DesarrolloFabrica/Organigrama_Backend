import * as dotenv from 'dotenv';
dotenv.config({ quiet: true } as any);
import { createDriveCvClient, inventoryCvPdfFiles } from '../../src/database/scripts/utils/google-drive-cv-client';
(async () => {
  const inv = await inventoryCvPdfFiles('1ZNdLeKoR-KiUqoKnG4NBJT2-sWj6Yy5D', createDriveCvClient());
  const m = new Map<string, typeof inv.files>();
  for (const f of inv.files) { const k = f.document ?? `(nombre inválido) ${f.driveFileName}`; (m.get(k) ?? m.set(k, []).get(k)!).push(f); }
  for (const [k, fs] of m) if (fs.length > 1 || k.startsWith('(nombre')) console.log(k, fs.map((f) => `${f.relativePath} md5=${(f.md5Checksum ?? '').slice(0, 8)} mod=${f.modifiedTime}`));
})().catch((e) => { console.error(e.message); process.exit(1); });
