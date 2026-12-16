/**
 * Propuesta (SOLO LECTURA) para ordenar la carpeta de hojas de vida por
 * coordinación. No mueve archivos ni escribe en la base.
 *
 * - Drive: inventario recursivo con el token actual (drive.readonly).
 * - Base: misma agrupación Dirección/coordinaciones que el Excel del
 *   organigrama (OrgChartDirectoryExportService + groupDirectoryByCoordination),
 *   dentro de una transacción REPEATABLE READ de solo lectura.
 *
 * Ejecutar desde Organigrama_Backend (usa su .env y sus secrets/):
 *   DB_HOST=127.0.0.1 DB_PORT=5442 DB_SSL=false \
 *   PGOPTIONS='-c default_transaction_read_only=on' \
 *   NODE_PATH=./node_modules node_modules/.bin/ts-node --transpile-only \
 *     scripts/hv-carpetas-coordinacion/propuesta.ts
 *
 * Salidas (datos personales: solo locales, no versionar):
 *   salidas/propuesta-hv-coordinaciones-<fecha>.xls
 *   salidas/plan-movimientos-<fecha>.json
 */
import * as dotenv from 'dotenv';
dotenv.config();

import { mkdirSync, writeFileSync } from 'node:fs';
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
  getDriveCvFolderId,
  inventoryCvPdfFiles,
} from '../../src/database/scripts/utils/google-drive-cv-client';

const SALIDAS = join(__dirname, 'salidas');
const RAIZ = '(raíz, sin mover)';

type Grupo = { tipo: 'Dirección' | 'Coordinación'; area: string };

type Fila = {
  archivo: string;
  driveFileId: string;
  ubicacionActual: string;
  cedula: string;
  persona: string;
  activa: string;
  areaRegistrada: string;
  coordinaciones: string;
  carpetaDestino: string;
  accesoDirectoEn: string;
  accion: 'MOVER' | 'YA_UBICADO' | 'QUEDA_EN_RAIZ';
  observacion: string;
};

/** Nombre de carpeta válido y estable a partir del área oficial. */
function nombreCarpeta(area: string): string {
  const limpio = area.replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim();
  return limpio || 'SIN AREA';
}

function xmlEsc(v: string): string {
  return v
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function hojaXml(nombre: string, encabezados: string[], filas: string[][]): string {
  const celda = (v: string, estilo?: string) =>
    `<Cell${estilo ? ` ss:StyleID="${estilo}"` : ''}><Data ss:Type="String">${xmlEsc(v)}</Data></Cell>`;
  return `<Worksheet ss:Name="${xmlEsc(nombre)}"><Table>
<Row>${encabezados.map((h) => celda(h, 'H')).join('')}</Row>
${filas.map((f) => `<Row>${f.map((v) => celda(v)).join('')}</Row>`).join('\n')}
</Table><WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><FreezePanes/><SplitHorizontal>1</SplitHorizontal><TopRowBottomPane>1</TopRowBottomPane></WorksheetOptions></Worksheet>`;
}

async function main(): Promise<void> {
  const fecha = new Date().toISOString().slice(0, 10);
  mkdirSync(SALIDAS, { recursive: true });

  // 1) Drive (solo lectura).
  const rootFolderId = getDriveCvFolderId();
  const inv = await inventoryCvPdfFiles(rootFolderId);
  console.log(
    `[propuesta] Drive: carpeta="${inv.rootFolderName}" carpetasVisitadas=${inv.foldersVisited} pdfs=${inv.pdfCount} otros=${inv.nonPdfFileCount}`,
  );

  // 2) Base (solo lectura) con el contexto Nest del backend.
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const ds = app.get(DataSource);
    // Como máximo 2 conexiones por proceso (AGENTS.md).
    const pool = (ds.driver as unknown as { master?: { options?: { max?: number } } }).master;
    if (pool?.options) pool.options.max = 2;

    const svc = app.get(OrgChartDirectoryExportService);
    const viewer = { personId: '0', eduEmail: null, permissions: ['ORG_READ_ALL'] };
    const { placements, versionLabel } = (await (
      svc as unknown as {
        loadActiveDirectoryPeople: (v: unknown) => Promise<{
          placements: CoordinationPlacement[];
          versionLabel: string;
        }>;
      }
    ).loadActiveDirectoryPeople(viewer));
    const grouping = groupDirectoryByCoordination(placements, ORG_CHART_ROOT_PERSON_ID);
    console.log(
      `[propuesta] Versión: ${versionLabel} · direcciones=${grouping.directions.length} coordinaciones=${grouping.coordinations.length}`,
    );

    const gruposPorPersona = new Map<string, Grupo[]>();
    const agregar = (ids: string[], g: Grupo) => {
      for (const id of ids) {
        const lista = gruposPorPersona.get(id) ?? [];
        if (!lista.some((x) => x.area === g.area && x.tipo === g.tipo)) lista.push(g);
        gruposPorPersona.set(id, lista);
      }
    };
    for (const d of grouping.directions) agregar(d.memberIds, { tipo: 'Dirección', area: d.areaName });
    for (const c of grouping.coordinations) agregar(c.memberIds, { tipo: 'Coordinación', area: c.areaName });

    // Jefe directo principal (para decidir a quien cuelga de dos coordinaciones).
    const documentos = [...new Set(inv.files.map((f) => f.document).filter((d): d is string => !!d))];
    const personas = await ds.query<
      { id: string; document: string; full_name: string; is_active: boolean; area_name: string | null }[]
    >(
      `SELECT p.id::text AS id, p.document, p.full_name, p.is_active, a.name AS area_name
         FROM core.person p LEFT JOIN core.area a ON a.id = p.area_id
        WHERE p.document = ANY($1::text[])`,
      [documentos],
    );
    const personasPorDoc = new Map<string, typeof personas>();
    for (const p of personas) {
      const l = personasPorDoc.get(p.document) ?? [];
      l.push(p);
      personasPorDoc.set(p.document, l);
    }

    const pdfsPorDoc = new Map<string, number>();
    for (const f of inv.files) if (f.document) pdfsPorDoc.set(f.document, (pdfsPorDoc.get(f.document) ?? 0) + 1);

    const filas: Fila[] = [];
    for (const f of inv.files) {
      const ubicacionActual = f.folderPath.length ? f.folderPath.join(' / ') : '(raíz)';
      const base = {
        archivo: f.driveFileName,
        driveFileId: f.driveFileId,
        ubicacionActual,
        cedula: f.document ?? '',
        persona: '',
        activa: '',
        areaRegistrada: '',
        coordinaciones: '',
        carpetaDestino: RAIZ,
        accesoDirectoEn: '',
      };
      const queda = (observacion: string): Fila => ({ ...base, accion: 'QUEDA_EN_RAIZ', observacion });

      if (!f.document) { filas.push(queda('El nombre del archivo no es una cédula')); continue; }
      if ((pdfsPorDoc.get(f.document) ?? 0) > 1) {
        filas.push(queda('Hay más de un PDF con esta cédula: revisar cuál es el vigente'));
        continue;
      }
      const ps = personasPorDoc.get(f.document) ?? [];
      if (ps.length === 0) { filas.push(queda('La cédula no existe en el Organigrama')); continue; }
      if (ps.length > 1) { filas.push(queda('La cédula está repetida en el Organigrama')); continue; }
      const p = ps[0];
      base.persona = p.full_name ?? '';
      base.activa = p.is_active ? 'Sí' : 'No';
      base.areaRegistrada = p.area_name ?? '';
      if (!p.is_active) { filas.push(queda('Persona inactiva en el Organigrama')); continue; }

      const grupos = (gruposPorPersona.get(p.id) ?? []).slice().sort((a, b) => a.area.localeCompare(b.area, 'es'));
      base.coordinaciones = grupos.map((g) => `${g.area} (${g.tipo})`).join(' | ');
      if (grupos.length === 0) {
        filas.push(queda('Activa, pero no cuelga de la Dirección ni de ninguna coordinación en el mapa vigente'));
        continue;
      }
      // Preferir la coordinación cuya área coincide con el área registrada.
      const preferida =
        grupos.find((g) => g.area.trim().toUpperCase() === (p.area_name ?? '').trim().toUpperCase()) ?? grupos[0];
      base.carpetaDestino = nombreCarpeta(preferida.area);
      base.accesoDirectoEn = grupos.filter((g) => g !== preferida).map((g) => nombreCarpeta(g.area)).join(' | ');
      const yaUbicado = f.folderPath.length === 1 && f.folderPath[0] === base.carpetaDestino;
      filas.push({
        ...base,
        accion: yaUbicado ? 'YA_UBICADO' : 'MOVER',
        observacion: grupos.length > 1 ? 'Depende de más de una coordinación: va a la de su área y acceso directo en las demás' : '',
      });
    }

    filas.sort(
      (a, b) =>
        a.carpetaDestino.localeCompare(b.carpetaDestino, 'es') || a.persona.localeCompare(b.persona, 'es'),
    );

    // 3) Resumen por carpeta.
    const resumen = new Map<string, number>();
    for (const f of filas) resumen.set(f.carpetaDestino, (resumen.get(f.carpetaDestino) ?? 0) + 1);
    const porMotivo = new Map<string, number>();
    for (const f of filas) if (f.accion === 'QUEDA_EN_RAIZ') porMotivo.set(f.observacion, (porMotivo.get(f.observacion) ?? 0) + 1);

    const encabezados = [
      'Carpeta destino', 'Persona', 'Cédula', 'Archivo', 'Acción', 'Ubicación actual',
      'Activa', 'Área registrada', 'Coordinación(es) en el mapa', 'Acceso directo también en', 'Observación',
    ];
    const libro = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet" xmlns:x="urn:schemas-microsoft-com:office:excel">
<Styles><Style ss:ID="H"><Font ss:Bold="1"/><Interior ss:Color="#D9E1F2" ss:Pattern="Solid"/></Style></Styles>
${hojaXml(
  'Resumen',
  ['Carpeta destino', 'Hojas de vida'],
  [
    ...[...resumen.entries()].sort((a, b) => a[0].localeCompare(b[0], 'es')).map(([k, v]) => [k, String(v)]),
    ['', ''],
    ['Total de PDFs en la carpeta', String(filas.length)],
    ['Versión del organigrama', versionLabel],
    ['Generado', new Date().toISOString()],
    ['', ''],
    ['Se quedan en la raíz, por motivo', ''],
    ...[...porMotivo.entries()].map(([k, v]) => [k, String(v)]),
  ],
)}
${hojaXml(
  'Propuesta',
  encabezados,
  filas.map((f) => [
    f.carpetaDestino, f.persona, f.cedula, f.archivo, f.accion, f.ubicacionActual,
    f.activa, f.areaRegistrada, f.coordinaciones, f.accesoDirectoEn, f.observacion,
  ]),
)}
</Workbook>`;

    const rutaXls = join(SALIDAS, `propuesta-hv-coordinaciones-${fecha}.xls`);
    const rutaPlan = join(SALIDAS, `plan-movimientos-${fecha}.json`);
    writeFileSync(rutaXls, libro, 'utf8');
    writeFileSync(
      rutaPlan,
      JSON.stringify({ generado: new Date().toISOString(), rootFolderId, versionLabel, filas }, null, 2),
      'utf8',
    );

    console.log('[propuesta] Resumen por carpeta destino:');
    for (const [k, v] of [...resumen.entries()].sort((a, b) => a[0].localeCompare(b[0], 'es'))) console.log(`  ${v}\t${k}`);
    console.log('[propuesta] Se quedan en la raíz, por motivo:');
    for (const [k, v] of porMotivo) console.log(`  ${v}\t${k}`);
    console.log(`[propuesta] Con más de una coordinación: ${filas.filter((f) => f.accesoDirectoEn).length}`);
    console.log(`[propuesta] Excel: ${rutaXls}`);
    console.log(`[propuesta] Plan:  ${rutaPlan}`);
  } finally {
    await app.close();
  }
}

main().catch((e) => {
  console.error('[propuesta] ERROR:', e instanceof Error ? e.message : e);
  process.exit(1);
});
