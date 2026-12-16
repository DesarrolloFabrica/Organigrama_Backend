/**
 * Lista (SOLO LECTURA) de personas activas del mapa vigente SIN hoja de vida:
 * ni en Drive oficial («Hojas de Vida D.O Organigrama»), ni en
 * organigrama.person_cv activo, ni en Orbit (core.person.cv_url).
 * Salida local con datos personales: salidas/personas-sin-hoja-de-vida-<fecha>.xls (no versionar).
 */
import * as dotenv from 'dotenv';
dotenv.config({ quiet: true } as any);
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { OrgChartDirectoryExportService } from '../../src/org-chart/org-chart-directory-export.service';
import { groupDirectoryByCoordination, type CoordinationPlacement } from '../../src/org-chart/org-chart-directory-coordinations';
import { isVacancyDisplayName, isVacancyRoleName } from '../../src/org-chart/org-chart-vacancy';
import { ORG_CHART_ROOT_PERSON_ID } from '../../src/org-chart/photos/photo.config';
import { createDriveCvClient, inventoryCvPdfFiles } from '../../src/database/scripts/utils/google-drive-cv-client';

const ORDENADA = '1ZNdLeKoR-KiUqoKnG4NBJT2-sWj6Yy5D';
const SALIDAS = join(__dirname, 'salidas');
const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function hoja(nombre: string, enc: string[], filas: string[][]): string {
  const c = (v: string, s?: string) => `<Cell${s ? ` ss:StyleID="${s}"` : ''}><Data ss:Type="String">${esc(v)}</Data></Cell>`;
  return `<Worksheet ss:Name="${esc(nombre)}"><Table>
<Row>${enc.map((h) => c(h, 'H')).join('')}</Row>
${filas.map((f) => `<Row>${f.map((v) => c(v)).join('')}</Row>`).join('\n')}
</Table><WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><FreezePanes/><SplitHorizontal>1</SplitHorizontal><TopRowBottomPane>1</TopRowBottomPane></WorksheetOptions></Worksheet>`;
}

(async () => {
  const inv = await inventoryCvPdfFiles(ORDENADA, createDriveCvClient());
  const enDrive = new Set(inv.files.map((f) => f.document).filter((d): d is string => !!d));
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const ds = app.get(DataSource);
    const pool = (ds.driver as any).master;
    if (pool?.options) pool.options.max = 2;
    const { placements, versionLabel } = await (app.get(OrgChartDirectoryExportService) as any)
      .loadActiveDirectoryPeople({ personId: '0', eduEmail: null, permissions: ['ORG_READ_ALL'] }) as { placements: CoordinationPlacement[]; versionLabel: string };
    const g = groupDirectoryByCoordination(placements, ORG_CHART_ROOT_PERSON_ID);
    const coordPorId = new Map<string, string>();
    for (const c of g.directions) for (const id of c.memberIds) if (!coordPorId.has(id)) coordPorId.set(id, `DIRECCIÓN · ${c.areaName}`);
    for (const c of g.coordinations) for (const id of c.memberIds) if (!coordPorId.has(id)) coordPorId.set(id, c.areaName);
    const jefePorId = new Map<string, string>();
    for (const p of placements) if (p.bossId && !jefePorId.has(p.personId)) jefePorId.set(p.personId, p.bossId);

    const ids = [...new Set(placements.map((p) => p.personId))];
    const rows: any[] = await ds.query(
      `SELECT p.id::text id, p.document, p.full_name, p.is_active, p.edu_email, r.name AS cargo, a.name AS area,
              p.created_at::date::text AS creado,
              NULLIF(btrim(p.cv_url), '') IS NOT NULL AS tiene_orbit,
              EXISTS (SELECT 1 FROM organigrama.person_cv pc WHERE pc.person_id = p.id AND pc.is_active) AS tiene_person_cv
         FROM core.person p LEFT JOIN core.role r ON r.id = p.role_id LEFT JOIN core.area a ON a.id = p.area_id
        WHERE p.id::text = ANY($1::text[])`, [ids]);
    const nombrePorId = new Map(rows.map((r) => [r.id, r.full_name as string]));
    const personas = rows.filter((r) => r.is_active && !isVacancyDisplayName(r.full_name) && !isVacancyRoleName(r.cargo)
      && !String(r.document ?? '').trim().toUpperCase().startsWith('VAC-'));
    const tipo = (r: any) => (/docente/i.test(r.cargo ?? '') ? 'Docente' : 'Administrativo');
    const coord = (r: any) => coordPorId.get(r.id) ?? `Fuera de coordinaciones · ${r.area ?? 'sin área'}`;
    const sinCv = personas.filter((r) => !enDrive.has(r.document) && !r.tiene_person_cv && !r.tiene_orbit)
      .map((r) => ({ ...r, coord: coord(r), tipo: tipo(r), jefe: nombrePorId.get(jefePorId.get(r.id) ?? '') ?? '' }))
      .sort((a, b) => a.coord.localeCompare(b.coord, 'es') || a.tipo.localeCompare(b.tipo) || a.full_name.localeCompare(b.full_name, 'es'));

    const res = new Map<string, { act: number; adm: number; doc: number }>();
    for (const r of personas) { const k = coord(r); res.set(k, res.get(k) ?? { act: 0, adm: 0, doc: 0 }); res.get(k)!.act++; }
    for (const r of sinCv) { const x = res.get(r.coord)!; if (r.tipo === 'Docente') x.doc++; else x.adm++; }
    const resFilas = [...res.entries()].sort((a, b) => a[0].localeCompare(b[0], 'es'))
      .map(([k, v]) => [k, String(v.act), String(v.adm), String(v.doc), String(v.adm + v.doc)]);
    const tot = [...res.values()].reduce((s, v) => ({ act: s.act + v.act, adm: s.adm + v.adm, doc: s.doc + v.doc }), { act: 0, adm: 0, doc: 0 });

    const libro = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet" xmlns:x="urn:schemas-microsoft-com:office:excel">
<Styles><Style ss:ID="H"><Font ss:Bold="1"/><Interior ss:Color="#D9E1F2" ss:Pattern="Solid"/></Style></Styles>
${hoja('Resumen', ['Coordinación', 'Personas activas', 'Sin HV · administrativos', 'Sin HV · docentes', 'Sin HV · total'], [
  ...resFilas, ['TOTAL', String(tot.act), String(tot.adm), String(tot.doc), String(tot.adm + tot.doc)], ['', '', '', '', ''],
  ['Sin HV = no está en el Drive oficial «Hojas de Vida D.O Organigrama», ni registrada en el Organigrama, ni en Orbit (Planta Activa).', '', '', '', ''],
  ['«Creado en el sistema» es la fecha de creación del registro (no hay fecha de ingreso en la base).', '', '', '', ''],
  ['Versión del organigrama', versionLabel, '', '', ''], ['Generado', new Date().toISOString(), '', '', ''],
])}
${hoja('Sin hoja de vida', ['Coordinación', 'Tipo', 'Persona', 'Cédula', 'Cargo', 'Área registrada', 'Jefe en el mapa', 'Correo institucional', 'Creado en el sistema'],
  sinCv.map((r) => [r.coord, r.tipo, r.full_name, r.document ?? '', r.cargo ?? '', r.area ?? '', r.jefe, r.edu_email ?? '', r.creado ?? '']))}
</Workbook>`;
    const archivo = join(SALIDAS, `personas-sin-hoja-de-vida-${new Date().toISOString().slice(0, 10)}.xls`);
    writeFileSync(archivo, libro, 'utf8');
    console.log(`Versión: ${versionLabel} · activas=${personas.length} · sin HV=${sinCv.length} (adm ${tot.adm}, doc ${tot.doc})`);
    for (const f of resFilas) console.log('  ' + f.join(' | '));
    console.log('Archivo:', archivo);
  } finally { await app.close(); }
})().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
