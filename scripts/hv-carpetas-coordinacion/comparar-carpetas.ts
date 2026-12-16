import * as dotenv from 'dotenv';
dotenv.config({ quiet: true } as any);
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDriveCvClient, inventoryCvPdfFiles } from '../../src/database/scripts/utils/google-drive-cv-client';
(async () => {
  const drive = createDriveCvClient();
  const plana = await inventoryCvPdfFiles('1GzPn9hjZrE-LSTwV3f6tqQQjbi0RKJZv', drive);
  const orden = await inventoryCvPdfFiles('1ZNdLeKoR-KiUqoKnG4NBJT2-sWj6Yy5D', drive);
  const P = new Map(plana.files.map((f) => [f.document ?? f.driveFileName, f]));
  const O = new Map(orden.files.map((f) => [f.document ?? f.driveFileName, f]));
  const docs = new Set([...P.keys(), ...O.keys()]);
  let ambas = 0, soloP = 0, soloO = 0, mismoContenido = 0, masNuevaP = 0, masNuevaO = 0;
  const filas: any[] = [];
  for (const d of docs) {
    const p = P.get(d), o = O.get(d);
    if (p && o) {
      ambas++;
      const igual = !!p.md5Checksum && p.md5Checksum === o.md5Checksum;
      if (igual) mismoContenido++;
      else if ((p.modifiedTime ?? '') > (o.modifiedTime ?? '')) masNuevaP++; else masNuevaO++;
    } else if (p) soloP++; else soloO++;
    filas.push({ cedula: d, plana: p ? p.folderPath.join('/') || '(raíz)' : null, ordenada: o ? o.folderPath.join('/') || '(raíz)' : null,
      igual: p && o ? p.md5Checksum === o.md5Checksum : null, modPlana: p?.modifiedTime, modOrdenada: o?.modifiedTime });
  }
  writeFileSync(join(__dirname, 'salidas/comparacion-carpetas-2026-12-15.json'), JSON.stringify(filas, null, 2));
  console.log({ total_cedulas_distintas: docs.size, plana: plana.pdfCount, ordenada: orden.pdfCount, en_ambas: ambas,
    solo_en_plana: soloP, solo_en_ordenada: soloO, ambas_mismo_archivo: mismoContenido, ambas_mas_reciente_en_plana: masNuevaP, ambas_mas_reciente_en_ordenada: masNuevaO });
})().catch((e) => { console.error(e.message); process.exit(1); });
