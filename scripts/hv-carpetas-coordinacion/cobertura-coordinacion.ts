/**
 * Cobertura de hojas de vida de una coordinación (SOLO LECTURA).
 * Uso: ... cobertura-coordinacion.ts "ESPECIALIZACIONES"
 */
import * as dotenv from 'dotenv';
dotenv.config({ quiet: true } as any);
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { OrgChartDirectoryExportService } from '../../src/org-chart/org-chart-directory-export.service';
import { groupDirectoryByCoordination, areaKey, type CoordinationPlacement } from '../../src/org-chart/org-chart-directory-coordinations';
import { ORG_CHART_ROOT_PERSON_ID } from '../../src/org-chart/photos/photo.config';
import { createDriveCvClient, inventoryCvPdfFiles } from '../../src/database/scripts/utils/google-drive-cv-client';

const objetivo = process.argv[2] ?? 'ESPECIALIZACIONES';

(async () => {
  const inv = await inventoryCvPdfFiles('1ZNdLeKoR-KiUqoKnG4NBJT2-sWj6Yy5D', createDriveCvClient());
  const carpetaPorDoc = new Map(inv.files.filter((f) => f.document).map((f) => [f.document!, f.folderPath.join(' / ')]));
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const ds = app.get(DataSource);
    const pool = (ds.driver as any).master;
    if (pool?.options) pool.options.max = 2;
    const cols = await ds.query(`SELECT column_name, data_type FROM information_schema.columns
      WHERE table_schema='core' AND table_name='person' AND (data_type LIKE '%date%' OR data_type LIKE 'timestamp%') ORDER BY 1`);
    console.log('Columnas de fecha en core.person:', cols.map((c: any) => c.column_name).join(', '));

    const { placements } = await (app.get(OrgChartDirectoryExportService) as any).loadActiveDirectoryPeople({ personId: '0', eduEmail: null, permissions: ['ORG_READ_ALL'] }) as { placements: CoordinationPlacement[] };
    const g = groupDirectoryByCoordination(placements, ORG_CHART_ROOT_PERSON_ID);
    const coord = [...g.coordinations, ...g.directions].find((c) => areaKey(c.areaName) === areaKey(objetivo));
    if (!coord) throw new Error(`No hay coordinación ${objetivo}. Hay: ${g.coordinations.map((c) => c.areaName).join(', ')}`);

    const fechaCols = cols.map((c: any) => c.column_name).filter((n: string) => /start|hire|ingreso|admission|created/i.test(n));
    const sel = fechaCols.map((c: string) => `p.${c}::date::text AS "${c}"`).join(', ');
    const rows = await ds.query(
      `SELECT p.id::text id, p.document, p.is_active, r.name AS cargo, a.name AS area,
              NULLIF(btrim(p.cv_url), '') IS NOT NULL AS tiene_orbit,
              EXISTS (SELECT 1 FROM organigrama.person_cv pc WHERE pc.person_id = p.id AND pc.is_active) AS tiene_person_cv
              ${sel ? ', ' + sel : ''}
         FROM core.person p LEFT JOIN core.role r ON r.id = p.role_id LEFT JOIN core.area a ON a.id = p.area_id
        WHERE p.id::text = ANY($1::text[])`, [coord.memberIds]);

    const activos = rows.filter((r: any) => r.is_active && (process.env.SOLO_ADMIN ? !/docente/i.test(r.cargo ?? "") : true));
    const tipo = (r: any) => (/docente/i.test(r.cargo ?? '') ? 'Docente' : 'Administrativo/otro');
    const estado = (r: any) => carpetaPorDoc.has(r.document) ? 'En Drive oficial' : r.tiene_orbit ? 'Solo en Orbit (Planta Activa)' : r.tiene_person_cv ? 'Solo person_cv (otra carpeta)' : 'Sin hoja de vida';
    const tabla: Record<string, Record<string, number>> = {};
    for (const r of activos) { const t = tipo(r), e = estado(r); tabla[t] ??= {}; tabla[t][e] = (tabla[t][e] ?? 0) + 1; }
    console.log(`Coordinación ${coord.areaName}: miembros=${coord.memberIds.length} activos=${activos.length}`);
    console.table(tabla);
    const carpetas: Record<string, number> = {};
    for (const r of activos) if (carpetaPorDoc.has(r.document)) carpetas[carpetaPorDoc.get(r.document)!] = (carpetas[carpetaPorDoc.get(r.document)!] ?? 0) + 1;
    console.log('Subcarpetas donde están sus hojas de vida en Drive:', carpetas);
    const cargos: Record<string, number> = {};
    for (const r of activos.filter((x: any) => estado(x) === 'Sin hoja de vida')) cargos[r.cargo ?? '(sin cargo)'] = (cargos[r.cargo ?? '(sin cargo)'] ?? 0) + 1;
    console.log('Cargos de quienes no tienen hoja de vida:', cargos);
    for (const c of fechaCols) {
      const porAnio = (filtro: (r: any) => boolean) => {
        const m: Record<string, number> = {};
        for (const r of activos.filter(filtro)) { const k = r[c] ? String(r[c]).slice(0, 7) : '(vacía)'; m[k] = (m[k] ?? 0) + 1; }
        return Object.fromEntries(Object.entries(m).sort());
      };
      console.log(`${c} por mes · SIN hoja de vida:`, porAnio((r) => estado(r) === 'Sin hoja de vida'));
      console.log(`${c} por mes · CON hoja de vida:`, porAnio((r) => estado(r) !== 'Sin hoja de vida'));
    }
  } finally { await app.close(); }
})().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
