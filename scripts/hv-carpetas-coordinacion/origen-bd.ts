import * as dotenv from 'dotenv';
dotenv.config({ quiet: true } as any);
import { Client } from 'pg';
import { createDriveCvClient } from '../../src/database/scripts/utils/google-drive-cv-client';
(async () => {
  const c = new Client({ host: '127.0.0.1', port: 5442, database: process.env.DB_NAME, user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, ssl: false, options: '-c default_transaction_read_only=on' });
  await c.connect();
  const r = await c.query(`select drive_parent_folder_id, coalesce(drive_area_folder,'(raíz)') area, coalesce(drive_subarea_folder,'') subarea, count(*)::int n
    from organigrama.person_cv where is_active group by 1,2,3 order by 2,3`);
  console.table(r.rows);
  const muestra = await c.query(`select drive_file_id from organigrama.person_cv where is_active and drive_parent_folder_id is not null and drive_parent_folder_id <> '1GzPn9hjZrE-LSTwV3f6tqQQjbi0RKJZv' limit 3`);
  await c.end();
  const drive = createDriveCvClient();
  const padres = new Set(r.rows.map((x: any) => x.drive_parent_folder_id).filter(Boolean));
  for (const id of padres) {
    try { const m = await drive.files.get({ fileId: id as string, fields: 'id,name,parents,trashed,owners(emailAddress)', supportsAllDrives: true });
      console.log('carpeta', id, JSON.stringify({ nombre: m.data.name, padres: m.data.parents, papelera: m.data.trashed, dueño: m.data.owners?.map(o=>o.emailAddress) }));
    } catch (e: any) { console.log('carpeta', id, 'NO ACCESIBLE:', e.message); }
  }
  for (const row of muestra.rows) {
    try { const m = await drive.files.get({ fileId: row.drive_file_id, fields: 'name,trashed,parents', supportsAllDrives: true }); console.log('archivo muestra', JSON.stringify(m.data)); }
    catch (e: any) { console.log('archivo muestra NO ACCESIBLE:', e.message); }
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
