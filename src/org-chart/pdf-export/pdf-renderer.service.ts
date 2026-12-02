/**
 * Motor de generación: Chromium sin interfaz (playwright-core) → PDF.
 *
 * Ciclo de vida
 * - UN navegador por proceso, lanzado al primer uso (no en el arranque de la
 *   API: no penaliza el arranque en frío de Cloud Run ni a quien no exporta).
 * - Cada documento usa un CONTEXTO propio (aislado, sin caché compartida), que
 *   se cierra siempre al terminar.
 * - El navegador se cierra tras PDF_BROWSER_IDLE_MS sin uso (libera memoria),
 *   se reinicia tras PDF_BROWSER_MAX_RENDERS documentos y se descarta si se
 *   cae o si un documento excede el tiempo máximo.
 * - onModuleDestroy lo cierra con la aplicación.
 *
 * Concurrencia
 * - Como máximo PDF_MAX_CONCURRENT_RENDERS documentos a la vez y
 *   PDF_MAX_QUEUE en espera; más allá → 503 «ocupado» (sin encolar sin
 *   límite: protege la memoria de la instancia).
 *
 * Seguridad
 * - El HTML lo genera el servidor (datos escapados como JSON) y la página no
 *   puede salir a la red: contexto `offline`, toda petición abortada por
 *   `route` y CSP sin conexiones. Solo hay data: URIs.
 * - Sin descargas, sin service workers, sin permisos.
 * - `PDF_CHROMIUM_NO_SANDBOX=true` solo en contenedores donde el sandbox de
 *   Chromium no puede crear namespaces (Cloud Run); el contenido es propio y
 *   sin red, que es lo que hace aceptable desactivarlo.
 */
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Browser, BrowserContext } from 'playwright-core';
import { getPdfExportConfig, type PdfExportConfig } from './pdf-export.config';
import type { PdfFotoOriginal } from './pdf-photos.service';

/** Error del motor con un código corto para la auditoría (sin datos personales). */
export class PdfRenderError extends Error {
  constructor(
    readonly codigoAuditoria:
      | 'PDF_TIMEOUT'
      | 'PDF_RENDER_FAILED'
      | 'PDF_BROWSER_UNAVAILABLE'
      | 'PDF_LAYOUT_FAILED',
    mensaje: string,
  ) {
    super(mensaje);
    this.name = 'PdfRenderError';
  }
}

export type PdfGeneracion = {
  pdf: Buffer;
  paginas: number;
  fotosIncrustadas: number;
  fotosDanadas: number;
  msFotos: number;
  msRender: number;
  /**
   * Textos que no caben en su caja según el control de calidad de la
   * plantilla (debería ser 0). Contiene textos del documento: no se registra
   * en logs, solo su cantidad.
   */
  avisosMaquetacion: Array<{ pagina: number; clase: string; texto: string }>;
};

/** Tamaño máximo (lado mayor, px) de las fotos incrustadas y calidad JPEG. */
export const PDF_FOTO_LADO_NORMAL = 360;
export const PDF_FOTO_LADO_GRANDE = 720;
export const PDF_FOTO_CALIDAD = 0.82;

const ARGS_CHROMIUM = [
  '--disable-dev-shm-usage', // /dev/shm pequeño en contenedores
  '--disable-gpu',
  '--disable-extensions',
  '--disable-background-networking',
  '--disable-default-apps',
  '--disable-sync',
  '--disable-component-update',
  '--no-first-run',
  '--no-default-browser-check',
  '--mute-audio',
  '--hide-scrollbars',
  '--font-render-hinting=none', // métricas de texto estables entre Windows y Linux
];

@Injectable()
export class PdfRendererService implements OnModuleDestroy {
  private readonly log = new Logger(PdfRendererService.name);
  private browser: Browser | null = null;
  private lanzando: Promise<Browser> | null = null;
  private activos = 0;
  private readonly cola: Array<() => void> = [];
  private documentos = 0;
  private temporizadorInactivo: NodeJS.Timeout | null = null;

  async onModuleDestroy(): Promise<void> {
    await this.cerrarNavegador('apagado');
  }

  /** Estado para pruebas y diagnóstico. */
  estado(): { activos: number; enCola: number; navegadorAbierto: boolean } {
    return {
      activos: this.activos,
      enCola: this.cola.length,
      navegadorAbierto: Boolean(this.browser),
    };
  }

  /**
   * Ejecuta `trabajo` con un turno del generador. La admisión ocurre ANTES de
   * leer la base y de descargar fotos: si no hay turno ni lugar en la cola, la
   * solicitud se rechaza de inmediato (503 PDF_BUSY) sin consumir conexiones
   * de base de datos ni red. `generar` solo se llama dentro de un turno.
   */
  async conTurno<T>(trabajo: () => Promise<T>): Promise<T> {
    const config = getPdfExportConfig();
    await this.adquirir(config);
    try {
      return await trabajo();
    } finally {
      this.liberar(config);
    }
  }

  /**
   * Asegura que Chromium esté disponible ANTES de descargar fotografías: si el
   * motor no puede iniciarse, la solicitud falla de inmediato
   * (PDF_BROWSER_UNAVAILABLE) sin gastar red ni tiempo. Debe llamarse dentro
   * de `conTurno`.
   */
  async preparar(): Promise<void> {
    await this.navegador(getPdfExportConfig());
  }

  /**
   * Optimiza las fotos y genera el PDF en UNA sesión de Chromium.
   * Debe llamarse dentro de `conTurno` (el turno limita navegadores y memoria).
   * @param construirHtml recibe las fotos ya optimizadas (personId → data URI)
   *                      y devuelve el HTML completo del documento.
   */
  async generar(entrada: {
    fotos: ReadonlyMap<string, PdfFotoOriginal>;
    grandes: ReadonlySet<string>;
    construirHtml: (fotos: Record<string, string>) => string;
  }): Promise<PdfGeneracion> {
    const config = getPdfExportConfig();
    if (this.activos === 0) {
      // Programación defensiva: sin turno no se lanza Chromium.
      throw new PdfRenderError(
        'PDF_RENDER_FAILED',
        'generar() se llamó sin turno del generador.',
      );
    }
    let contexto: BrowserContext | null = null;
    let temporizador: NodeJS.Timeout | undefined;
    try {
      const trabajo = (async () => {
        const browser = await this.navegador(config);
        contexto = await browser.newContext({
          offline: true,
          javaScriptEnabled: true,
          acceptDownloads: false,
          serviceWorkers: 'block',
          viewport: { width: 1400, height: 1000 },
          deviceScaleFactor: 1,
        });
        await contexto.route('**/*', (route) => route.abort());
        const page = await contexto.newPage();

        const t0 = Date.now();
        const { fotos, danadas } = await this.optimizarFotos(
          page,
          entrada.fotos,
          entrada.grandes,
        );
        const msFotos = Date.now() - t0;

        const t1 = Date.now();
        await page.setContent(entrada.construirHtml(fotos), {
          waitUntil: 'load',
          timeout: config.renderTimeoutMs,
        });
        await page.waitForFunction(
          () =>
            Boolean(
              (
                window as unknown as {
                  __PDF_LISTO?: unknown;
                  __PDF_ERROR?: unknown;
                }
              ).__PDF_LISTO ||
              (window as unknown as { __PDF_ERROR?: unknown }).__PDF_ERROR,
            ),
          null,
          { timeout: config.renderTimeoutMs, polling: 100 },
        );
        const resultado = await page.evaluate(() => {
          const w = window as unknown as {
            __PDF_LISTO?: {
              paginas: number;
              avisos?: Array<{ pagina: number; clase: string; texto: string }>;
            };
            __PDF_ERROR?: string;
          };
          return { listo: w.__PDF_LISTO ?? null, error: w.__PDF_ERROR ?? null };
        });
        if (resultado.error || !resultado.listo) {
          // El detalle técnico va al log (sin datos personales: es una traza del maquetador).
          this.log.error(
            `[PdfRenderer] maquetación fallida: ${String(resultado.error).slice(0, 500)}`,
          );
          throw new PdfRenderError(
            'PDF_LAYOUT_FAILED',
            'La maquetación del documento falló.',
          );
        }
        const pdf = await page.pdf({
          preferCSSPageSize: true,
          printBackground: true,
        });
        return {
          pdf,
          paginas: resultado.listo.paginas,
          fotosIncrustadas: Object.keys(fotos).length,
          fotosDanadas: danadas,
          msFotos,
          msRender: Date.now() - t1,
          avisosMaquetacion: resultado.listo.avisos ?? [],
        };
      })();

      const limite = new Promise<never>((_, rechazar) => {
        temporizador = setTimeout(
          () =>
            rechazar(
              new PdfRenderError(
                'PDF_TIMEOUT',
                `El documento superó ${config.renderTimeoutMs} ms.`,
              ),
            ),
          config.renderTimeoutMs,
        );
      });
      const salida = await Promise.race([trabajo, limite]);
      this.documentos += 1;
      return salida;
    } catch (error) {
      if (
        error instanceof PdfRenderError &&
        error.codigoAuditoria === 'PDF_TIMEOUT'
      ) {
        // Un documento colgado puede dejar procesos ocupados: navegador nuevo.
        // Sin esperar el cierre: un renderer colgado puede demorarlo y la
        // respuesta (503 PDF_TIMEOUT) no debe quedar retenida por eso. La
        // referencia se suelta de inmediato; el siguiente documento lanza otro.
        void this.cerrarNavegador('tiempo agotado');
      }
      if (error instanceof PdfRenderError) throw error;
      this.log.error(
        `[PdfRenderer] fallo del motor: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new PdfRenderError('PDF_RENDER_FAILED', 'El motor de PDF falló.');
    } finally {
      if (temporizador) clearTimeout(temporizador);
      if (contexto)
        await (contexto as BrowserContext).close().catch(() => undefined);
    }
  }

  /**
   * Redimensiona y recomprime las fotos DENTRO de Chromium (canvas → JPEG),
   * sin dependencias nativas. Una imagen que no se puede decodificar
   * (dañada) se descarta: la persona sale con sus iniciales.
   */
  private async optimizarFotos(
    page: import('playwright-core').Page,
    originales: ReadonlyMap<string, PdfFotoOriginal>,
    grandes: ReadonlySet<string>,
  ): Promise<{ fotos: Record<string, string>; danadas: number }> {
    const fotos: Record<string, string> = {};
    let danadas = 0;
    const lista = [...originales.entries()];
    for (let i = 0; i < lista.length; i += 16) {
      const lote = lista.slice(i, i + 16).map(([id, f]) => ({
        id,
        lado: grandes.has(id) ? PDF_FOTO_LADO_GRANDE : PDF_FOTO_LADO_NORMAL,
        src: `data:${f.contentType};base64,${f.bytes.toString('base64')}`,
      }));
      const r = await page.evaluate(
        async ({ lote, calidad }) => {
          const salida: Record<string, string> = {};
          const fallidas: string[] = [];
          for (const f of lote) {
            try {
              const img = new Image();
              img.src = f.src;
              await img.decode();
              if (!img.naturalWidth || !img.naturalHeight)
                throw new Error('vacía');
              const escala = Math.min(
                1,
                f.lado / Math.max(img.naturalWidth, img.naturalHeight),
              );
              const c = document.createElement('canvas');
              c.width = Math.max(1, Math.round(img.naturalWidth * escala));
              c.height = Math.max(1, Math.round(img.naturalHeight * escala));
              const ctx = c.getContext('2d')!;
              ctx.fillStyle = '#e2e8f0'; // fondo para PNG con transparencia
              ctx.fillRect(0, 0, c.width, c.height);
              ctx.imageSmoothingQuality = 'high';
              ctx.drawImage(img, 0, 0, c.width, c.height);
              salida[f.id] = c.toDataURL('image/jpeg', calidad);
            } catch {
              fallidas.push(f.id);
            }
          }
          return { salida, fallidas };
        },
        { lote, calidad: PDF_FOTO_CALIDAD },
      );
      Object.assign(fotos, r.salida);
      danadas += r.fallidas.length;
    }
    return { fotos, danadas };
  }

  // ── Navegador ─────────────────────────────────────────────────────────

  private async navegador(config: PdfExportConfig): Promise<Browser> {
    if (this.browser?.isConnected()) {
      if (this.documentos < config.browserMaxRenders) return this.browser;
      await this.cerrarNavegador(`${this.documentos} documentos`);
    }
    if (!this.lanzando) {
      this.lanzando = (async () => {
        const { chromium } = await import('playwright-core');
        try {
          const browser = await chromium.launch({
            headless: true,
            ...(config.chromiumPath
              ? { executablePath: config.chromiumPath }
              : { channel: 'chrome' }),
            chromiumSandbox: !config.chromiumNoSandbox,
            args: ARGS_CHROMIUM,
            timeout: 30_000,
            // Las señales son de la aplicación, no del motor: el manejador de
            // playwright para SIGTERM/SIGHUP solo cierra navegadores y, al
            // existir, Node deja de terminar con SIGTERM (medido: la API
            // seguía viva hasta el SIGKILL). Al salir el proceso, playwright
            // igual mata a Chromium (manejador de `exit`) y tini recoge los restos.
            handleSIGINT: false,
            handleSIGTERM: false,
            handleSIGHUP: false,
          });
          browser.on('disconnected', () => {
            if (this.browser === browser) this.browser = null;
          });
          this.browser = browser;
          this.documentos = 0;
          this.log.log(
            `[PdfRenderer] Chromium iniciado (${browser.version()})`,
          );
          return browser;
        } catch (error) {
          this.log.error(
            `[PdfRenderer] no se pudo iniciar Chromium: ${error instanceof Error ? error.message : String(error)}`,
          );
          throw new PdfRenderError(
            'PDF_BROWSER_UNAVAILABLE',
            'El motor de PDF no está disponible.',
          );
        } finally {
          this.lanzando = null;
        }
      })();
    }
    return this.lanzando;
  }

  private async cerrarNavegador(motivo: string): Promise<void> {
    const browser = this.browser;
    this.browser = null;
    if (this.temporizadorInactivo) clearTimeout(this.temporizadorInactivo);
    this.temporizadorInactivo = null;
    if (browser) {
      const t0 = Date.now();
      const aviso = setTimeout(
        () =>
          this.log.warn(
            `[PdfRenderer] el cierre de Chromium (${motivo}) tarda más de 10 s`,
          ),
        10_000,
      );
      aviso.unref?.();
      await browser.close().catch(() => undefined);
      clearTimeout(aviso);
      this.log.log(
        `[PdfRenderer] Chromium cerrado (${motivo}, ${Date.now() - t0} ms)`,
      );
    }
  }

  // ── Concurrencia ──────────────────────────────────────────────────────

  private async adquirir(config: PdfExportConfig): Promise<void> {
    if (this.temporizadorInactivo) {
      clearTimeout(this.temporizadorInactivo);
      this.temporizadorInactivo = null;
    }
    if (this.activos < config.maxConcurrentRenders) {
      this.activos += 1;
      return;
    }
    if (this.cola.length >= config.maxQueue) {
      throw new ServiceUnavailableException({
        message:
          'El generador de PDF está ocupado. Intenta de nuevo en un momento.',
        code: 'PDF_BUSY',
      });
    }
    await new Promise<void>((resolve) => this.cola.push(resolve));
    this.activos += 1;
  }

  private liberar(config: PdfExportConfig): void {
    this.activos = Math.max(0, this.activos - 1);
    const siguiente = this.cola.shift();
    if (siguiente) {
      siguiente();
      return;
    }
    if (this.activos === 0 && this.browser) {
      this.temporizadorInactivo = setTimeout(() => {
        if (this.activos === 0) void this.cerrarNavegador('inactividad');
      }, config.browserIdleMs);
      this.temporizadorInactivo.unref?.();
    }
  }
}
