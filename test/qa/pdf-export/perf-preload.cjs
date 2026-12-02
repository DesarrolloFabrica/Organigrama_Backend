/**
 * QA del exportador PDF (fase 7.3) · Instrumentación de rendimiento SIN tocar
 * el código del producto. Se carga con `node -r ./perf-preload.cjs dist/main.js`.
 *
 * Escribe en PERF_SALIDA (JSONL, solo números y nombres de etapas; nunca datos
 * de personas):
 *  - cada 250 ms: memoria (rss, heap, externa), CPU del proceso (%) y retraso
 *    del event loop (p50/p99/máx de esa ventana, monitorEventLoopDelay);
 *  - por cada llamada a las etapas del exportador: su duración.
 *
 * Etapas (métodos envueltos al cargarse sus módulos compilados):
 *  autorizacion        OrgChartDirectoryExportService.ensureCanExport
 *  exportacion         OrgChartDirectoryExportService.runAuditedExport (todo, auditoría incluida)
 *  turno               OrgChartPdfExportService.conTurno (espera en cola + trabajo)
 *  trabajo             OrgChartDirectoryExportService.buildPdfFileConTurno (lectura + PDF)
 *  lectura             OrgChartDirectoryExportService.loadActiveDirectoryPeople (SQL + resolución)
 *  generacion          OrgChartPdfExportService.generar (modelo + fotos + renderizador)
 *  modelo              construirEstructuraPdf
 *  fotos               PdfPhotosService.obtener
 *  comprobacion        PdfRenderClient.comprobar
 *  llamada             PdfRenderClient.generar (preparación + envío + render + recepción)
 *  auditoria           OrgChartDirectoryExportAuditService.record
 */
'use strict';
const Module = require('node:module');
const fs = require('node:fs');
const path = require('node:path');
const { monitorEventLoopDelay, performance } = require('node:perf_hooks');

const SALIDA = process.env.PERF_SALIDA;
if (!SALIDA) throw new Error('perf-preload: falta PERF_SALIDA');
const fd = fs.openSync(SALIDA, 'a');
const emitir = (o) => fs.writeSync(fd, `${JSON.stringify({ t: Date.now(), ...o })}\n`);

const h = monitorEventLoopDelay({ resolution: 10 });
h.enable();
let cpu0 = process.cpuUsage();
let t0 = performance.now();
setInterval(() => {
  const cpu = process.cpuUsage(cpu0);
  const dt = performance.now() - t0;
  cpu0 = process.cpuUsage();
  t0 = performance.now();
  const m = process.memoryUsage();
  emitir({
    tipo: 'muestra',
    rssMb: +(m.rss / 1048576).toFixed(1),
    heapMb: +(m.heapUsed / 1048576).toFixed(1),
    externaMb: +(m.external / 1048576).toFixed(1),
    cpuPct: +(((cpu.user + cpu.system) / 1000 / dt) * 100).toFixed(1),
    eldP50: +(h.percentile(50) / 1e6).toFixed(1),
    eldP99: +(h.percentile(99) / 1e6).toFixed(1),
    eldMax: +(h.max / 1e6).toFixed(1),
  });
  h.reset();
}, 250).unref();

const envolver = (obj, metodo, etapa) => {
  const original = obj[metodo];
  if (typeof original !== 'function' || original.__perf) return;
  const envuelta = async function (...args) {
    const ini = performance.now();
    let ok = true;
    try {
      return await original.apply(this, args);
    } catch (e) {
      ok = false;
      throw e;
    } finally {
      emitir({ tipo: 'etapa', etapa, ms: +(performance.now() - ini).toFixed(1), ok });
    }
  };
  envuelta.__perf = true;
  obj[metodo] = envuelta;
};

const OBJETIVOS = {
  'org-chart-directory-export.service': (e) => {
    const p = e.OrgChartDirectoryExportService?.prototype;
    if (!p) return;
    envolver(p, 'ensureCanExport', 'autorizacion');
    envolver(p, 'runAuditedExport', 'exportacion');
    envolver(p, 'buildPdfFileConTurno', 'trabajo');
    envolver(p, 'loadActiveDirectoryPeople', 'lectura');
  },
  'org-chart-directory-export-audit.service': (e) => envolver(e.OrgChartDirectoryExportAuditService?.prototype ?? {}, 'record', 'auditoria'),
  'org-chart-pdf-export.service': (e) => {
    const p = e.OrgChartPdfExportService?.prototype;
    if (!p) return;
    envolver(p, 'conTurno', 'turno');
    envolver(p, 'generar', 'generacion');
  },
  'pdf-photos.service': (e) => envolver(e.PdfPhotosService?.prototype ?? {}, 'obtener', 'fotos'),
  'pdf-render.client': (e) => {
    const p = e.PdfRenderClient?.prototype;
    if (!p) return;
    envolver(p, 'comprobar', 'comprobacion');
    envolver(p, 'generar', 'llamada');
  },
  'pdf-structure.builder': (e) => {
    const f = e.construirEstructuraPdf;
    if (typeof f !== 'function' || f.__perf) return;
    const envuelta = function (...args) {
      const ini = performance.now();
      try {
        return f.apply(this, args);
      } finally {
        emitir({ tipo: 'etapa', etapa: 'modelo', ms: +(performance.now() - ini).toFixed(1), ok: true });
      }
    };
    envuelta.__perf = true;
    e.construirEstructuraPdf = envuelta;
  },
};

const cargar = Module._load;
Module._load = function (pedido, ...resto) {
  const exp = cargar.call(this, pedido, ...resto);
  const nombre = path.basename(String(pedido)).replace(/\.js$/, '');
  if (OBJETIVOS[nombre] && exp && typeof exp === 'object') OBJETIVOS[nombre](exp);
  return exp;
};
emitir({ tipo: 'inicio', pid: process.pid });
