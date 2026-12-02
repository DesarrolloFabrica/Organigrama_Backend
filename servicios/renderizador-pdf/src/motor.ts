/**
 * Motor de generación: Chromium sin interfaz (playwright-core) → PDF.
 *
 * Ciclo de vida
 * - UN navegador por proceso, lanzado al primer documento (no al arrancar:
 *   el arranque en frío del servicio queda en ~1 s).
 * - Cada documento usa un CONTEXTO propio (aislado, sin caché ni cookies), que
 *   se cierra siempre al terminar, también si falla o se cancela.
 * - El navegador se cierra tras RENDER_NAVEGADOR_INACTIVO_MS sin uso, se
 *   reinicia tras RENDER_NAVEGADOR_MAX_DOCUMENTOS y se descarta si un documento
 *   excede el tiempo máximo (un renderer colgado no contamina al siguiente).
 *
 * Aislamiento de la página (complementa el del contenedor; ver docs):
 * - contexto `offline`, TODA petición de red abortada por `route` (se cuentan:
 *   `solicitudesBloqueadas`), CSP sin conexiones, sin descargas, sin service
 *   workers. La página se crea con setContent (origen about:blank): sin acceso
 *   a file://.
 * - El HTML lo construye el renderizador a partir del modelo VALIDADO (los
 *   datos viajan como JSON escapado; la plantilla escapa cada texto).
 * - `PDF_CHROMIUM_NO_SANDBOX=true` solo en el contenedor (sin namespaces).
 */
import type { Browser, BrowserContext, Page } from 'playwright-core';
import type { ConfigRenderizador } from './config';
import type { PdfDocumentModel } from './contrato';
import { construirHtmlPdf } from './html';
import { plantilla } from './plantilla';
import { registro } from './registro';

/** Error controlado con código (va a la respuesta y, en el backend, a la auditoría). */
export class ErrorRender extends Error {
  constructor(
    readonly codigo:
      | 'PDF_TIMEOUT'
      | 'PDF_RENDER_FAILED'
      | 'PDF_BROWSER_UNAVAILABLE'
      | 'PDF_LAYOUT_FAILED'
      | 'PDF_DEMASIADAS_PAGINAS'
      | 'PDF_CANCELADO',
    readonly estado: number,
    mensaje: string,
  ) {
    super(mensaje);
  }
}

export type FotoEntrada = { bytes: Buffer; tipo: string; grande: boolean };

export type Aviso = { pagina: number; clase: string; texto: string };
export type ResultadoRender = {
  pdf: Buffer;
  paginas: number;
  fotosIncrustadas: number;
  fotosDanadas: number;
  msFotos: number;
  /** Maquetación + impresión (compatibilidad). */
  msRender: number;
  /** Paginación en Chromium: carga del HTML hasta que la plantilla termina (fase 7.3). */
  msMaquetacion: number;
  /** Generación del PDF (`page.pdf`) (fase 7.3). */
  msImpresion: number;
  /** Textos que no caben en su caja (control de calidad; debería ser 0). Contienen datos: no se registran. */
  avisos: Aviso[];
  /** Intentos de la página de salir a la red (bloqueados). Debería ser 0. */
  solicitudesBloqueadas: number;
};

/** Lado máximo (px) de las fotos incrustadas y calidad JPEG. Nunca se amplía. */
export const FOTO_LADO_NORMAL = 360;
export const FOTO_LADO_GRANDE = 720;
export const FOTO_CALIDAD = 0.82;

const ARGS_CHROMIUM = [
  '--disable-dev-shm-usage', // /dev/shm pequeño en contenedores
  '--disable-gpu',
  '--disable-extensions',
  '--disable-background-networking',
  '--disable-default-apps',
  '--disable-sync',
  '--disable-component-update',
  '--disable-domain-reliability',
  '--disable-breakpad',
  '--no-first-run',
  '--no-default-browser-check',
  '--no-pings',
  '--mute-audio',
  '--hide-scrollbars',
  '--font-render-hinting=none', // métricas de texto estables entre Windows y Linux
];

/**
 * Contexto AISLADO para un documento (lo usan el motor y las pruebas de
 * seguridad): sin red (offline + toda petición abortada y contada), sin
 * descargas ni service workers. `contador.bloqueadas` cuenta los intentos.
 */
export async function contextoAislado(browser: Browser, contador: { bloqueadas: number }): Promise<BrowserContext> {
  const contexto = await browser.newContext({
    offline: true,
    javaScriptEnabled: true,
    acceptDownloads: false,
    serviceWorkers: 'block',
    viewport: { width: 1400, height: 1000 },
    deviceScaleFactor: 1,
  });
  await contexto.route('**/*', (route) => {
    contador.bloqueadas += 1;
    return route.abort();
  });
  return contexto;
}

export class MotorPdf {
  private browser: Browser | null = null;
  private lanzando: Promise<Browser> | null = null;
  private documentos = 0;
  private activos = 0;
  private temporizadorInactivo: NodeJS.Timeout | null = null;

  constructor(private readonly config: ConfigRenderizador) {}

  estado(): { navegadorAbierto: boolean; documentos: number } {
    return { navegadorAbierto: Boolean(this.browser), documentos: this.documentos };
  }

  async generar(entrada: {
    modelo: PdfDocumentModel;
    fotos: ReadonlyMap<string, FotoEntrada>;
    senal: AbortSignal;
  }): Promise<ResultadoRender> {
    if (this.temporizadorInactivo) clearTimeout(this.temporizadorInactivo);
    this.temporizadorInactivo = null;
    this.activos += 1;
    let contexto: BrowserContext | null = null;
    let temporizador: NodeJS.Timeout | undefined;
    const contador = { bloqueadas: 0 };
    const cancelar = () => {
      // Cancelación del backend: se cierra el contexto (corta evaluate/pdf en curso).
      if (contexto) void contexto.close().catch(() => undefined);
    };
    entrada.senal.addEventListener('abort', cancelar, { once: true });
    try {
      const trabajo = (async () => {
        // Ya cancelada (el aviso «abort» no se repite): no se abre Chromium.
        if (entrada.senal.aborted) throw new ErrorRender('PDF_CANCELADO', 499, 'Solicitud cancelada.');
        const browser = await this.navegador();
        if (entrada.senal.aborted) throw new ErrorRender('PDF_CANCELADO', 499, 'Solicitud cancelada.');
        contexto = await contextoAislado(browser, contador);
        // Cancelada MIENTRAS se creaba el contexto: `cancelar` no tenía nada que
        // cerrar. Sin esta comprobación el documento se generaba completo y
        // retenía el turno (fase 7.3, test/cancelacion.test.ts). El finally
        // cierra este contexto.
        if (entrada.senal.aborted) throw new ErrorRender('PDF_CANCELADO', 499, 'Solicitud cancelada.');
        const page = await contexto.newPage();

        const t0 = Date.now();
        const { html, fotos, danadas } = await this.prepararHtml(page, entrada.modelo, entrada.fotos);
        const msFotos = Date.now() - t0;

        const t1 = Date.now();
        await page.setContent(html, { waitUntil: 'load', timeout: this.config.timeoutMs });
        await page.waitForFunction(
          () => {
            const w = window as unknown as { __PDF_LISTO?: unknown; __PDF_ERROR?: unknown };
            return Boolean(w.__PDF_LISTO || w.__PDF_ERROR);
          },
          null,
          { timeout: this.config.timeoutMs, polling: 100 },
        );
        const resultado = await page.evaluate(() => {
          const w = window as unknown as {
            __PDF_LISTO?: { paginas: number; avisos?: Aviso[] };
            __PDF_ERROR?: string;
          };
          return { listo: w.__PDF_LISTO ?? null, error: w.__PDF_ERROR ?? null };
        });
        if (resultado.error || !resultado.listo) {
          // Traza del maquetador (sin datos personales) solo al log.
          registro.error('maquetacion_fallida', { detalle: String(resultado.error).slice(0, 300) });
          throw new ErrorRender('PDF_LAYOUT_FAILED', 422, 'La maquetación del documento falló.');
        }
        if (resultado.listo.paginas > this.config.maxPaginas) {
          throw new ErrorRender('PDF_DEMASIADAS_PAGINAS', 422, `El documento supera ${this.config.maxPaginas} páginas.`);
        }
        const msMaquetacion = Date.now() - t1;
        const t2 = Date.now();
        const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
        const msImpresion = Date.now() - t2;
        return {
          pdf,
          paginas: resultado.listo.paginas,
          fotosIncrustadas: Object.keys(fotos).length,
          fotosDanadas: danadas,
          msFotos,
          msRender: Date.now() - t1,
          msMaquetacion,
          msImpresion,
          avisos: resultado.listo.avisos ?? [],
          solicitudesBloqueadas: contador.bloqueadas,
        };
      })();

      const limite = new Promise<never>((_, rechazar) => {
        temporizador = setTimeout(
          () => rechazar(new ErrorRender('PDF_TIMEOUT', 504, `El documento superó ${this.config.timeoutMs} ms.`)),
          this.config.timeoutMs,
        );
      });
      const salida = await Promise.race([trabajo, limite]);
      this.documentos += 1;
      return salida;
    } catch (error) {
      if (error instanceof ErrorRender && error.codigo === 'PDF_TIMEOUT') {
        // Un documento colgado puede dejar procesos ocupados: navegador nuevo,
        // sin esperar su cierre (la respuesta no queda retenida).
        void this.cerrarNavegador('tiempo agotado');
      }
      if (entrada.senal.aborted) throw new ErrorRender('PDF_CANCELADO', 499, 'Solicitud cancelada.');
      if (error instanceof ErrorRender) throw error;
      registro.error('fallo_motor', { detalle: error instanceof Error ? error.message.slice(0, 300) : 'desconocido' });
      throw new ErrorRender('PDF_RENDER_FAILED', 500, 'El motor de PDF falló.');
    } finally {
      entrada.senal.removeEventListener('abort', cancelar);
      if (temporizador) clearTimeout(temporizador);
      if (contexto) await (contexto as BrowserContext).close().catch(() => undefined);
      this.activos -= 1;
      this.programarCierrePorInactividad();
    }
  }

  /**
   * HTML del documento, idéntico al que se imprime (mismas fotos optimizadas,
   * misma plantilla). NO se publica por HTTP: lo usan solo herramientas
   * locales de operador (vista de lectura de QA y de la copia de datos reales).
   */
  async documentoHtml(modelo: PdfDocumentModel, originales: ReadonlyMap<string, FotoEntrada>): Promise<string> {
    const browser = await this.navegador();
    const contexto = await contextoAislado(browser, { bloqueadas: 0 });
    try {
      return (await this.prepararHtml(await contexto.newPage(), modelo, originales)).html;
    } finally {
      await contexto.close().catch(() => undefined);
    }
  }

  private async prepararHtml(
    page: Page,
    modelo: PdfDocumentModel,
    originales: ReadonlyMap<string, FotoEntrada>,
  ): Promise<{ html: string; fotos: Record<string, string>; danadas: number }> {
    const { fotos, danadas } = await this.optimizarFotos(page, originales);
    const p = plantilla();
    return { html: construirHtmlPdf({ estilos: p.estilos, script: p.script, modelo, recursos: p.recursos, fotos }), fotos, danadas };
  }

  /**
   * Redimensiona y recomprime las fotos DENTRO de Chromium (canvas → JPEG):
   * nunca amplía (escala ≤ 1). Una imagen que no se decodifica se descarta
   * (la persona sale con sus iniciales). Las dimensiones ya se validaron en la
   * cabecera antes de llegar aquí.
   */
  private async optimizarFotos(page: Page, originales: ReadonlyMap<string, FotoEntrada>): Promise<{ fotos: Record<string, string>; danadas: number }> {
    const fotos: Record<string, string> = {};
    let danadas = 0;
    const lista = [...originales.entries()];
    for (let i = 0; i < lista.length; i += 16) {
      const lote = lista.slice(i, i + 16).map(([id, f]) => ({
        id,
        lado: f.grande ? FOTO_LADO_GRANDE : FOTO_LADO_NORMAL,
        src: `data:${f.tipo};base64,${f.bytes.toString('base64')}`,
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
              if (!img.naturalWidth || !img.naturalHeight) throw new Error('vacía');
              const escala = Math.min(1, f.lado / Math.max(img.naturalWidth, img.naturalHeight));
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
        { lote, calidad: FOTO_CALIDAD },
      );
      Object.assign(fotos, r.salida);
      danadas += r.fallidas.length;
    }
    return { fotos, danadas };
  }

  // ── Navegador ─────────────────────────────────────────────────────────

  /** Navegador del motor (también para las pruebas de aislamiento). */
  async navegador(): Promise<Browser> {
    if (this.browser?.isConnected()) {
      if (this.documentos < this.config.navegadorMaxDocumentos) return this.browser;
      await this.cerrarNavegador(`${this.documentos} documentos`);
    }
    if (!this.lanzando) {
      this.lanzando = (async () => {
        const { chromium } = await import('playwright-core');
        try {
          const browser = await chromium.launch({
            headless: true,
            ...(this.config.chromiumPath ? { executablePath: this.config.chromiumPath } : { channel: 'chrome' }),
            chromiumSandbox: !this.config.chromiumNoSandbox,
            args: ARGS_CHROMIUM,
            timeout: 30_000,
            // Las señales son del servicio: el manejador de playwright para
            // SIGTERM solo cierra navegadores y, al existir, Node deja de
            // terminar con SIGTERM. Al salir, playwright mata a Chromium y
            // tini recoge los restos.
            handleSIGINT: false,
            handleSIGTERM: false,
            handleSIGHUP: false,
          });
          browser.on('disconnected', () => {
            if (this.browser === browser) this.browser = null;
          });
          this.browser = browser;
          this.documentos = 0;
          registro.info('chromium_iniciado', { version: browser.version() });
          return browser;
        } catch (error) {
          registro.error('chromium_no_disponible', { detalle: error instanceof Error ? error.message.slice(0, 300) : 'desconocido' });
          throw new ErrorRender('PDF_BROWSER_UNAVAILABLE', 503, 'El motor de PDF no está disponible.');
        } finally {
          this.lanzando = null;
        }
      })();
    }
    return this.lanzando;
  }

  async cerrarNavegador(motivo: string): Promise<void> {
    const browser = this.browser;
    this.browser = null;
    if (this.temporizadorInactivo) clearTimeout(this.temporizadorInactivo);
    this.temporizadorInactivo = null;
    if (!browser) return;
    const t0 = Date.now();
    await browser.close().catch(() => undefined);
    registro.info('chromium_cerrado', { motivo, ms: Date.now() - t0 });
  }

  private programarCierrePorInactividad(): void {
    if (!this.browser || this.activos > 0) return;
    if (this.temporizadorInactivo) clearTimeout(this.temporizadorInactivo);
    this.temporizadorInactivo = setTimeout(() => void this.cerrarNavegador('inactividad'), this.config.navegadorInactivoMs);
    this.temporizadorInactivo.unref?.();
  }
}
