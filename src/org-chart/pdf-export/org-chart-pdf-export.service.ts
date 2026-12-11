/**
 * Orquestación del PDF del organigrama activo.
 *
 *   datos del exportador (misma instantánea que Excel/HTML)
 *     → estructura (pdf-structure.builder.ts, función pura)
 *     → fotografías (pdf-photos.service.ts, sistema de fotos existente)
 *     → RENDERIZADOR INDEPENDIENTE (pdf-render.client.ts → servicios/renderizador-pdf)
 *     → PDF
 *
 * Autorización y auditoría NO están aquí: las aplica
 * OrgChartDirectoryExportService.runAuditedExport, igual que a HTML y Excel.
 * Este servicio solo se invoca después de verificar el permiso, y el archivo
 * se entrega al usuario solo después de registrar la auditoría.
 *
 * El backend no contiene Chromium: si el renderizador no está disponible, el
 * PDF responde 503 con un código claro y el resto de la aplicación
 * (organigrama, vacantes, fotos, videos, HTML y Excel) sigue igual.
 */
import {
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { CoordinationPlacement } from '../org-chart-directory-coordinations';
import type { PdfGenerationStats } from './pdf-document.model';
import { getPdfExportConfig } from './pdf-export.config';
import { PdfPhotosService } from './pdf-photos.service';
import {
  CONTRATO_RENDER_DOCENTES,
  PdfRenderClient,
  PdfRenderError,
} from './pdf-render.client';
import {
  construirModeloDocentes,
  type FuenteDocentes,
} from './pdf-docentes.builder';
import {
  construirEstructuraPdf,
  idsRetratoGrande,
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
  private readonly cliente: PdfRenderClient;
  private activos = 0;
  private readonly cola: Array<() => void> = [];

  constructor(
    private readonly photos: PdfPhotosService,
    @Optional() cliente?: PdfRenderClient,
  ) {
    this.cliente = cliente ?? new PdfRenderClient();
  }

  /** Estado de la admisión (pruebas y diagnóstico). */
  estado(): { activos: number; enCola: number } {
    return { activos: this.activos, enCola: this.cola.length };
  }

  /**
   * Reserva un turno para TODA la exportación (lectura de datos, fotos y
   * llamada al renderizador). La admisión ocurre ANTES de leer la base y de
   * descargar fotos: sin turno ni lugar en la cola → 503 PDF_BUSY inmediato,
   * sin consumir conexiones de base de datos ni red. Si el renderizador no
   * está configurado, también se rechaza antes de leer.
   */
  async conTurno<T>(trabajo: () => Promise<T>): Promise<T> {
    const config = getPdfExportConfig();
    if (!config.renderUrl) {
      throw Object.assign(
        new ServiceUnavailableException({
          message: 'La exportación PDF no está disponible en este entorno.',
          code: 'PDF_RENDER_NOT_CONFIGURED',
        }),
        { codigoAuditoria: 'PDF_RENDER_NOT_CONFIGURED' },
      );
    }
    if (this.activos >= config.maxConcurrentRenders) {
      if (this.cola.length >= config.maxQueue) {
        throw new ServiceUnavailableException({
          message:
            'El generador de PDF está ocupado. Intenta de nuevo en un momento.',
          code: 'PDF_BUSY',
        });
      }
      // El turno se TRANSFIERE al liberar (activos no baja ni sube): nadie
      // puede colarse entre la liberación y el despertar del que esperaba.
      await new Promise<void>((resolve) => this.cola.push(resolve));
    } else {
      this.activos += 1;
    }
    try {
      return await trabajo();
    } finally {
      const siguiente = this.cola.shift();
      if (siguiente) siguiente();
      else this.activos = Math.max(0, this.activos - 1);
    }
  }

  /** Genera el PDF. Debe llamarse dentro de `conTurno`. */
  async generar(
    entrada: PdfEntrada,
  ): Promise<{ buffer: Buffer; personas: number; stats: PdfGenerationStats }> {
    const config = getPdfExportConfig();
    const t0 = Date.now();
    const modelo = construirEstructuraPdf({
      personas: entrada.personas,
      placements: entrada.placements,
      rootPersonId: entrada.rootPersonId,
      versionLabel: entrada.versionLabel,
      generadoEn: entrada.generadoEn ?? new Date(),
    });
    const msDatos = Date.now() - t0;

    const t1 = Date.now();
    const personas = personasDelDocumento(modelo);
    const grandes = idsRetratoGrande(modelo);
    // Comprobación del renderizador EN PARALELO con las fotos: si no está, se
    // falla de inmediato y se deja de pedir fotos (en Cloud Run, además, la
    // comprobación despierta una instancia mientras se descargan las fotos).
    const parar = new AbortController();
    const salud = this.cliente.comprobar(config).catch((error: unknown) => {
      parar.abort();
      throw error;
    });
    const fotosPendientes = this.photos.obtener(
      personas.map((p) => ({
        id: p.id,
        photoUrl: entrada.photoUrlById.get(p.id) ?? null,
        grande: grandes.has(p.id),
      })),
      parar.signal,
    );
    fotosPendientes.catch(() => undefined);
    await salud;
    const { fotos, omitidas, variantesGoogle } = await fotosPendientes;
    const msObtencion = Date.now() - t1;

    const g = await this.cliente.generar(config, { modelo, fotos, grandes });

    const stats: PdfGenerationStats = {
      paginas: g.paginas,
      bytes: g.pdf.length,
      personas: modelo.total,
      fotosIncrustadas: g.fotosIncrustadas,
      fotosOmitidas: {
        ...omitidas,
        ...(g.fotosDanadas ? { danada: g.fotosDanadas } : {}),
        ...(g.fotosNoEnviadas ? { 'limite-envio': g.fotosNoEnviadas } : {}),
      },
      variantesGoogle,
      msDatos,
      msFotos: msObtencion + g.msFotos,
      msRender: g.msRender,
      msLlamada: g.msLlamada,
      bytesEnviados: g.bytesEnviados,
      avisosMaquetacion: g.avisosMaquetacion,
      solicitudesBloqueadas: g.solicitudesBloqueadas,
      ...(g.avisosDetalle ? { avisosDetalle: g.avisosDetalle } : {}),
    };
    // Solo conteos, tiempos y el id de la solicitud: nunca nombres, cargos ni URLs.
    this.log.log(
      `[OrgChartPdfExport] solicitud=${g.idSolicitud} paginas=${stats.paginas} bytes=${stats.bytes} ` +
        `personas=${stats.personas} coordinaciones=${modelo.coordinaciones.length} ` +
        `anexo=${modelo.anexo?.personas ?? 0} fotos=${stats.fotosIncrustadas} ` +
        `omitidas=${JSON.stringify(stats.fotosOmitidas)} enviados=${g.bytesEnviados} ` +
        `ms(datos=${msDatos} fotos=${stats.msFotos} render=${stats.msRender} llamada=${g.msLlamada}) ` +
        `desglose(obtencionFotos=${msObtencion} preparacion=${g.msDesglose?.preparacion ?? -1} ` +
        `espera=${g.msDesglose?.espera ?? -1} descarga=${g.msDesglose?.descarga ?? -1} ` +
        `lecturaRender=${g.msDesglose?.lecturaRender ?? -1} fotosRender=${g.msFotos} ` +
        `maquetacion=${g.msDesglose?.maquetacion ?? -1} impresion=${g.msDesglose?.impresion ?? -1}) ` +
        `avisosMaquetacion=${stats.avisosMaquetacion} bloqueadas=${stats.solicitudesBloqueadas}`,
    );
    return { buffer: g.pdf, personas: modelo.total, stats };
  }

  /**
   * PDF «Docentes por líder» (contrato organigrama-pdf-docentes/1). Sin fotos:
   * no se descargan ni se envían. Debe llamarse dentro de `conTurno`.
   */
  async generarDocentes(
    entrada: FuenteDocentes,
  ): Promise<{ buffer: Buffer; docentes: number; paginas: number }> {
    const config = getPdfExportConfig();
    const t0 = Date.now();
    const modelo = construirModeloDocentes(entrada);
    const msDatos = Date.now() - t0;
    await this.cliente.comprobar(config);
    const g = await this.cliente.generar(config, {
      modelo,
      contrato: CONTRATO_RENDER_DOCENTES,
      fotos: new Map(),
      grandes: new Set(),
    });
    // Solo conteos y tiempos: nunca nombres ni cargos.
    this.log.log(
      `[OrgChartPdfExport] informe=docentes solicitud=${g.idSolicitud} paginas=${g.paginas} bytes=${g.pdf.length} ` +
        `docentes=${modelo.totalDocentes} lideres=${modelo.lideres.length} sinLider=${modelo.sinLider.length} ` +
        `enviados=${g.bytesEnviados} ms(datos=${msDatos} render=${g.msRender} llamada=${g.msLlamada}) ` +
        `avisosMaquetacion=${g.avisosMaquetacion} bloqueadas=${g.solicitudesBloqueadas}`,
    );
    return { buffer: g.pdf, docentes: modelo.totalDocentes, paginas: g.paginas };
  }
}

export { PdfRenderError };
