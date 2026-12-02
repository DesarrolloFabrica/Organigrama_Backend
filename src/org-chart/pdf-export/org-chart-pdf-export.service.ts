/**
 * Orquestación del PDF del organigrama activo.
 *
 *   datos del exportador (misma instantánea que Excel/HTML)
 *     → estructura (pdf-structure.builder.ts, función pura)
 *     → fotografías (pdf-photos.service.ts, sistema de fotos existente)
 *     → plantilla + datos (pdf-assets.service.ts, pdf-html.builder.ts)
 *     → Chromium (pdf-renderer.service.ts) → PDF
 *
 * Autorización y auditoría NO están aquí: las aplica
 * OrgChartDirectoryExportService.runAuditedExport, igual que a HTML y Excel.
 * Este servicio solo se invoca después de verificar el permiso.
 */
import { Injectable, Logger } from '@nestjs/common';
import type { CoordinationPlacement } from '../org-chart-directory-coordinations';
import type { PdfGenerationStats } from './pdf-document.model';
import { construirHtmlPdf } from './pdf-html.builder';
import { PdfAssetsService } from './pdf-assets.service';
import { PdfPhotosService } from './pdf-photos.service';
import { PdfRendererService } from './pdf-renderer.service';
import {
  construirEstructuraPdf,
  idsRetratoGrande,
  marcarFotos,
  personasDelDocumento,
  type PdfFuentePersona,
} from './pdf-structure.builder';

export type PdfEntrada = {
  personas: PdfFuentePersona[];
  placements: CoordinationPlacement[];
  rootPersonId: string;
  versionLabel: string;
  /** personId → profile_photo_url de la misma instantánea (para el control de destinos). */
  photoUrlById: ReadonlyMap<string, string | null>;
  generadoEn?: Date;
};

@Injectable()
export class OrgChartPdfExportService {
  private readonly log = new Logger(OrgChartPdfExportService.name);

  constructor(
    private readonly assets: PdfAssetsService,
    private readonly photos: PdfPhotosService,
    private readonly renderer: PdfRendererService,
  ) {}

  /**
   * Reserva un turno del generador para TODA la exportación (lectura de datos,
   * fotos y render). Sin turno disponible → 503 PDF_BUSY inmediato.
   */
  conTurno<T>(trabajo: () => Promise<T>): Promise<T> {
    return this.renderer.conTurno(trabajo);
  }

  /** Genera el PDF. Debe llamarse dentro de `conTurno`. */
  async generar(
    entrada: PdfEntrada,
  ): Promise<{ buffer: Buffer; personas: number; stats: PdfGenerationStats }> {
    const t0 = Date.now();
    const modelo = construirEstructuraPdf({
      personas: entrada.personas,
      placements: entrada.placements,
      rootPersonId: entrada.rootPersonId,
      versionLabel: entrada.versionLabel,
      generadoEn: entrada.generadoEn ?? new Date(),
    });
    const msDatos = Date.now() - t0;

    // Motor primero: si Chromium no arranca, se falla antes de descargar fotos.
    await this.renderer.preparar();

    const t1 = Date.now();
    const personas = personasDelDocumento(modelo);
    const grandes = idsRetratoGrande(modelo);
    const { fotos, omitidas, variantesGoogle } = await this.photos.obtener(
      personas.map((p) => ({
        id: p.id,
        photoUrl: entrada.photoUrlById.get(p.id) ?? null,
        grande: grandes.has(p.id),
      })),
    );
    const msObtencion = Date.now() - t1;

    const plantilla = this.assets.plantilla();
    const generacion = await this.renderer.generar({
      fotos,
      grandes,
      construirHtml: (fotosOptimizadas) => {
        marcarFotos(modelo, new Set(Object.keys(fotosOptimizadas)));
        return construirHtmlPdf({
          estilos: plantilla.estilos,
          script: plantilla.script,
          modelo,
          recursos: plantilla.recursos,
          fotos: fotosOptimizadas,
        });
      },
    });

    const stats: PdfGenerationStats = {
      paginas: generacion.paginas,
      bytes: generacion.pdf.length,
      personas: modelo.total,
      fotosIncrustadas: generacion.fotosIncrustadas,
      fotosOmitidas: {
        ...omitidas,
        ...(generacion.fotosDanadas ? { danada: generacion.fotosDanadas } : {}),
      },
      variantesGoogle,
      msDatos,
      msFotos: msObtencion + generacion.msFotos,
      msRender: generacion.msRender,
      avisosMaquetacion: generacion.avisosMaquetacion.length,
    };
    // Solo conteos y tiempos: nunca nombres, cargos ni URLs.
    this.log.log(
      `[OrgChartPdfExport] paginas=${stats.paginas} bytes=${stats.bytes} personas=${stats.personas} ` +
        `coordinaciones=${modelo.coordinaciones.length} anexo=${modelo.anexo?.personas ?? 0} ` +
        `fotos=${stats.fotosIncrustadas} omitidas=${JSON.stringify(stats.fotosOmitidas)} ` +
        `ms(datos=${msDatos} fotos=${stats.msFotos} render=${stats.msRender}) ` +
        `avisosMaquetacion=${stats.avisosMaquetacion}`,
    );
    return { buffer: generacion.pdf, personas: modelo.total, stats };
  }
}
