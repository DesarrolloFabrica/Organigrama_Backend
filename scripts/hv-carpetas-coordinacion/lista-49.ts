/**
 * Lista (SOLO LECTURA) de las hojas de vida que están solo en
 * «Hojas_De_Vida_OP_Organigrama» y no en «Hojas de Vida D.O Organigrama»,
 * con la subcarpeta destino sugerida dentro de la carpeta ordenada.
 *
 * Criterio, en orden:
 *  1. Compañeros: personas con el mismo jefe en el mapa vigente cuya hoja de
 *     vida ya está en la carpeta ordenada → subcarpeta mayoritaria.
 *  2. Jefe: subcarpeta donde está la hoja de vida del jefe.
 *  3. Área: subcarpeta mayoritaria de las personas con la misma área.
 *  4. Sin referencia → «POR DEFINIR».
 *
 * Ejecutar desde Organigrama_Backend con el proxy en 5442 (ver propuesta.ts).
 */
import * as dotenv from 'dotenv';
dotenv.config({ quiet: true } as any);

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { OrgChartDirectoryExportService } from '../../src/org-chart/org-chart-directory-export.service';
import {
  groupDirectoryByCoordination,
  type CoordinationPlacement,
} from '../../src/org-chart/org-chart-directory-coordinations';
import { ORG_CHART_ROOT_PERSON_ID } from '../../src/org-chart/photos/photo.config';
import {
  createDriveCvClient,
  inventoryCvPdfFiles,
} from '../../src/database/scripts/utils/google-drive-cv-client';

const PLANA = '1GzPn9hjZrE-LSTwV3f6tqQQjbi0RKJZv';
const ORDENADA = '1ZNdLeKoR-KiUqoKnG4NBJT2-sWj6Yy5D';
const SALIDAS = join(__dirname, 'salidas');

function xmlEsc(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function hojaXml(nombre: string, enc: string[], filas: string[][]): string {
  const c = (v: string, s?: string) => `<Cell${s ? ` ss:StyleID="${s}"` : ''}><Data ss:Type="String">${xmlEsc(v)}</Data></Cell>`;
  return `<Worksheet ss:Name="${xmlEsc(nombre)}"><Table>
<Row>${enc.map((h) => c(h, 'H')).join('')}</Row>
${filas.map((f) => `<Row>${f.map((v) => c(v)).join('')}</Row>`).join('\n')}
</Table><WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><FreezePanes/><SplitHorizontal>1</SplitHorizontal><TopRowBottomPane>1</TopRowBottomPane></WorksheetOptions></Worksheet>`;
}
function mayoria(vals: string[]): { valor: string; votos: number; total: number } | null {
  if (!vals.length) return null;
  const m = new Map<string, number>();
  for (const v of vals) m.set(v, (m.get(v) ?? 0) + 1);
  const [valor, votos] = [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  return { valor, votos, total: vals.length };
}

async function main(): Promise<void> {
  const drive = createDriveCvClient();
  const plana = await inventoryCvPdfFiles(PLANA, drive);
  const orden = await inventoryCvPdfFiles(ORDENADA, drive);
  const enOrden = new Map(orden.files.filter((f) => f.document).map((f) => [f.document!, f]));
  const soloPlana = plana.files.filter((f) => f.document && !enOrden.has(f.document));
  const subcarpetasOrden = [...new Set(orden.files.map((f) => f.folderPath.join(' / ') || '(raíz)'))].sort();

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const ds = app.get(DataSource);
    const pool = (ds.driver as unknown as { master?: { options?: { max?: number } } }).master;
    if (pool?.options) pool.options.max = 2;
    const svc = app.get(OrgChartDirectoryExportService);
    const { placements, versionLabel } = await (svc as unknown as {
      loadActiveDirectoryPeople: (v: unknown) => Promise<{ placements: CoordinationPlacement[]; versionLabel: string }>;
    }).loadActiveDirectoryPeople({ personId: '0', eduEmail: null, permissions: ['ORG_READ_ALL'] });
    const grouping = groupDirectoryByCoordination(placements, ORG_CHART_ROOT_PERSON_ID);
    const coordPorPersona = new Map<string, string>();
    for (const g of [...grouping.directions, ...grouping.coordinations])
      for (const id of g.memberIds) if (!coordPorPersona.has(id)) coordPorPersona.set(id, g.areaName);

    const todosDocs = [...new Set([...plana.files, ...orden.files].map((f) => f.document).filter((d): d is string => !!d))];
    const personas = await ds.query<
      { id: string; document: string; full_name: string; is_active: boolean; area_name: string | null; school_name: string | null }[]
    >(
      `SELECT p.id::text AS id, p.document, p.full_name, p.is_active, a.name AS area_name, s.name AS school_name
         FROM core.person p
         LEFT JOIN core.area a ON a.id = p.area_id
         LEFT JOIN core.school s ON s.id = p.school_id
        WHERE p.document = ANY($1::text[])`,
      [todosDocs],
    );
    const porDoc = new Map(personas.map((p) => [p.document, p]));
    const docPorId = new Map(personas.map((p) => [p.id, p.document]));

    const jefesDe = new Map<string, Set<string>>();
    const hijosDe = new Map<string, Set<string>>();
    for (const pl of placements) {
      if (!pl.bossId) continue;
      (jefesDe.get(pl.personId) ?? jefesDe.set(pl.personId, new Set()).get(pl.personId)!).add(pl.bossId);
      (hijosDe.get(pl.bossId) ?? hijosDe.set(pl.bossId, new Set()).get(pl.bossId)!).add(pl.personId);
    }
    const carpetaOrden = (personId: string): string | null => {
      const d = docPorId.get(personId);
      const f = d ? enOrden.get(d) : undefined;
      return f ? f.folderPath.join(' / ') || '(raíz)' : null;
    };
    // Mayoría por área (core.area) dentro de la carpeta ordenada.
    const carpetasPorArea = new Map<string, string[]>();
    for (const f of orden.files) {
      const p = f.document ? porDoc.get(f.document) : undefined;
      if (!p?.area_name) continue;
      (carpetasPorArea.get(p.area_name) ?? carpetasPorArea.set(p.area_name, []).get(p.area_name)!).push(f.folderPath.join(' / ') || '(raíz)');
    }
    const nombre = (id: string) => personas.find((p) => p.id === id)?.full_name ?? `id ${id}`;

    const filas: any[] = [];
    for (const f of soloPlana) {
      const p = porDoc.get(f.document!);
      let destino = 'POR DEFINIR';
      let criterio = 'Sin referencia';
      let jefe = '';
      let confianza = 'Revisar';
      if (p) {
        const jefes = [...(jefesDe.get(p.id) ?? [])];
        jefe = jefes.map(nombre).join(' | ');
        const companeros = jefes.flatMap((j) => [...(hijosDe.get(j) ?? [])]).filter((id) => id !== p.id);
        const vC = mayoria(companeros.map(carpetaOrden).filter((x): x is string => !!x));
        const vJ = mayoria(jefes.map(carpetaOrden).filter((x): x is string => !!x));
        const vA = p.area_name ? mayoria(carpetasPorArea.get(p.area_name) ?? []) : null;
        if (vC) { destino = vC.valor; criterio = `Compañeros del mismo jefe (${vC.votos} de ${vC.total})`; }
        else if (vJ) { destino = vJ.valor; criterio = 'Carpeta de su jefe'; }
        else if (vA) { destino = vA.valor; criterio = `Misma área (${vA.votos} de ${vA.total})`; }
        else if (p.area_name) { destino = `${p.area_name} (carpeta nueva)`; criterio = 'Su área no tiene subcarpeta: carpeta nueva'; }
        const v = vC ?? vJ ?? vA;
        confianza = v && v.total >= 3 && v.votos / v.total >= 0.5 ? 'Alta' : 'Revisar';
        if (!v) confianza = p.area_name ? 'Alta' : 'Revisar';
      } else {
        destino = 'Dejar donde está'; criterio = 'La cédula no existe en el Organigrama'; confianza = 'Revisar';
      }
      filas.push({
        destino, criterio, confianza,
        persona: p?.full_name ?? '(no existe en el Organigrama)',
        cedula: f.document, archivo: f.driveFileName, driveFileId: f.driveFileId,
        activa: p ? (p.is_active ? 'Sí' : 'No') : '',
        area: p?.area_name ?? '', escuela: p?.school_name ?? '',
        coordinacionMapa: p ? coordPorPersona.get(p.id) ?? '' : '',
        jefe, ubicacionActual: f.folderPath.join(' / ') || '(raíz)', modificado: f.modifiedTime ?? '',
      });
    }
    filas.sort((a, b) => a.destino.localeCompare(b.destino, 'es') || a.persona.localeCompare(b.persona, 'es'));

    const resumen = new Map<string, number>();
    for (const r of filas) resumen.set(r.destino, (resumen.get(r.destino) ?? 0) + 1);
    const enc = ['Subcarpeta destino sugerida', 'Confianza', 'Persona', 'Cédula', 'Activa', 'Área registrada', 'Escuela',
      'Coordinación en el mapa', 'Jefe en el mapa', 'Criterio', 'Ubicación actual (carpeta plana)', 'Modificado'];
    const libro = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet" xmlns:x="urn:schemas-microsoft-com:office:excel">
<Styles><Style ss:ID="H"><Font ss:Bold="1"/><Interior ss:Color="#D9E1F2" ss:Pattern="Solid"/></Style></Styles>
${hojaXml('Resumen', ['Subcarpeta destino', 'Hojas de vida'], [
  ['Para revisar (confianza «Revisar»)', String(filas.filter((r) => r.confianza === 'Revisar').length)], ['', ''],
  ...[...resumen.entries()].sort((a, b) => a[0].localeCompare(b[0], 'es')).map(([k, v]) => [k, String(v)]),
  ['', ''], ['Total', String(filas.length)], ['Versión del organigrama', versionLabel], ['Generado', new Date().toISOString()],
  ['', ''], ['Subcarpetas que ya existen en «Hojas de Vida D.O Organigrama»', ''], ...subcarpetasOrden.map((s) => [s, '']),
])}
${hojaXml('Lista 49', enc, filas.map((r) => [r.destino, r.confianza, r.persona, r.cedula, r.activa, r.area, r.escuela,
  r.coordinacionMapa, r.jefe, r.criterio, r.ubicacionActual, r.modificado]))}
</Workbook>`;
    const fecha = new Date().toISOString().slice(0, 10);
    writeFileSync(join(SALIDAS, `lista-49-a-carpeta-ordenada-${fecha}.xls`), libro, 'utf8');
    writeFileSync(join(SALIDAS, `plan-49-${fecha}.json`), JSON.stringify({ generado: new Date().toISOString(), origen: PLANA, destinoRaiz: ORDENADA, filas }, null, 2), 'utf8');

    console.log(`[lista-49] Solo en la plana: ${filas.length}`);
    for (const [k, v] of [...resumen.entries()].sort((a, b) => a[0].localeCompare(b[0], 'es'))) console.log(`  ${v}\t${k}`);
    const crit = new Map<string, number>();
    for (const r of filas) { const k = r.criterio.replace(/ \(.*\)$/, ''); crit.set(k, (crit.get(k) ?? 0) + 1); }
    console.log('[lista-49] Por criterio:', Object.fromEntries(crit));
    console.log('[lista-49] Activas:', filas.filter((r) => r.activa === 'Sí').length, '· inactivas:', filas.filter((r) => r.activa === 'No').length, '· sin persona:', filas.filter((r) => r.activa === '').length);
    console.log('[lista-49] Detalle (destino | área | coordinación | ubicación actual | criterio):');
    for (const r of filas) console.log(`  ${r.destino} | ${r.confianza} | ${r.area} | ${r.coordinacionMapa} | ${r.ubicacionActual} | ${r.activa} | ${r.criterio}`);
  } finally {
    await app.close();
  }
}
main().catch((e) => { console.error('[lista-49] ERROR:', e instanceof Error ? e.message : e); process.exit(1); });
