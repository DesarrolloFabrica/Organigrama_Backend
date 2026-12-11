/**
 * Cliente del renderizador PDF independiente (servicios/renderizador-pdf).
 *
 * Contrato `organigrama-pdf/1` (ver docs/PDF-RENDERIZADOR-INDEPENDIENTE.md):
 *   POST {PDF_RENDER_URL}/v1/render
 *   Authorization: Bearer <token de identidad del backend>
 *   X-Request-Id:  <uuid de esta exportación>
 *   multipart/form-data:
 *     solicitud = {"contrato":"organigrama-pdf/1","modelo":{…},"fotos":{"<id>":{"grande":bool}}}
 *     foto      = bytes de la imagen (filename = id de la persona), una por foto
 *   → 200 application/pdf  (+ cabeceras X-Pdf-* con conteos y tiempos)
 *   → 4xx/5xx application/json {codigo, mensaje, solicitud}
 *
 * Reglas:
 * - El navegador del usuario NUNCA habla con el renderizador: solo el backend,
 *   después de autorizar, y antes de auditar y entregar.
 * - SIN reintentos: un fallo se informa una vez (no se amplifica la carga de
 *   un servicio saturado). El usuario puede volver a intentar.
 * - Tiempo máximo total (PDF_RENDER_TIMEOUT_MS); al vencer se corta la
 *   conexión y el renderizador cancela el trabajo.
 * - Transferencia asíncrona (fetch/undici, flujo): no bloquea el event loop.
 * - La respuesta se valida (tipo, tamaño, firma %PDF, versión del contrato).
 * - Logs: solo conteos, tiempos y códigos; nunca nombres, fotos ni el PDF.
 */
import { randomUUID } from 'node:crypto';
import type { PdfDocentesModel } from './pdf-docentes.builder';
import type { PdfDocumentModel } from './pdf-document.model';
import type { PdfExportConfig } from './pdf-export.config';
import type { PdfFotoOriginal } from './pdf-photos.service';
import { ProveedorTokenRender } from './pdf-render-token';

export const CONTRATO_RENDER = 'organigrama-pdf/1';
/** Docentes por líder (11-dic-2026): sin fotos; ver pdf-docentes.builder.ts. */
export const CONTRATO_RENDER_DOCENTES = 'organigrama-pdf-docentes/1';

export type ContratoRender =
  | typeof CONTRATO_RENDER
  | typeof CONTRATO_RENDER_DOCENTES;

/** Códigos cortos de fallo (van a la auditoría y a la respuesta; sin datos personales). */
export type PdfCodigoFallo =
  | 'PDF_TIMEOUT'
  | 'PDF_RENDER_FAILED'
  | 'PDF_BROWSER_UNAVAILABLE'
  | 'PDF_LAYOUT_FAILED'
  | 'PDF_DEMASIADAS_PAGINAS'
  | 'PDF_BUSY'
  | 'PDF_RENDER_UNAVAILABLE'
  | 'PDF_RENDER_NOT_CONFIGURED'
  | 'PDF_RENDER_AUTH_FAILED'
  | 'PDF_RENDER_CONTRACT_REJECTED'
  | 'PDF_RENDER_INVALID_RESPONSE';

/** Error del generador con un código corto para la auditoría. */
export class PdfRenderError extends Error {
  constructor(
    readonly codigoAuditoria: PdfCodigoFallo,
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
  /** Fotos no enviadas por superar el tamaño máximo de la solicitud. */
  fotosNoEnviadas: number;
  avisosMaquetacion: number;
  solicitudesBloqueadas: number;
  bytesEnviados: number;
  msFotos: number;
  msRender: number;
  /** Tiempo total de la llamada (envío + render + recepción). */
  msLlamada: number;
  /**
   * Desglose de la llamada (fase 7.3; solo tiempos):
   *  - preparacion: serializar modelo y multipart en el backend;
   *  - espera: desde el envío hasta las cabeceras de la respuesta (subida +
   *    trabajo completo del renderizador);
   *  - descarga: recepción del PDF;
   *  - lecturaRender / maquetacion / impresion: lo que informa el renderizador
   *    (lectura del cuerpo, paginación en Chromium y generación del PDF).
   */
  msDesglose?: {
    preparacion: number;
    espera: number;
    descarga: number;
    lecturaRender: number;
    maquetacion: number;
    impresion: number;
  };
  /** Detalle de avisos SOLO si PDF_RENDER_DIAGNOSTICO (QA). Contiene textos del documento: no se registra. */
  avisosDetalle?: Array<{ pagina: number; clase: string; texto: string }>;
};

/** Margen para la parte JSON y las cabeceras multipart. */
const RESERVA_MULTIPART = 64 * 1024;

const CODIGOS_RENDERIZADOR = new Set<PdfCodigoFallo>([
  'PDF_TIMEOUT',
  'PDF_RENDER_FAILED',
  'PDF_BROWSER_UNAVAILABLE',
  'PDF_LAYOUT_FAILED',
  'PDF_DEMASIADAS_PAGINAS',
]);

/**
 * Textos del frente de Cloud Run por saturación (vistos en 8D.1 y 8D.2):
 *  - 500 «The request was aborted after waiting too long for an available instance.»
 *  - 429 «Rate exceeded.»
 */
const SIN_INSTANCIA_DISPONIBLE = /\bavailable instance\b|\brate exceeded\b/i;

function numero(h: Headers, nombre: string): number {
  const v = Number(h.get(nombre));
  return Number.isFinite(v) && v >= 0 ? v : 0;
}

/** Lee el cuerpo con tope de bytes (no confía en Content-Length). */
async function leerConTope(r: Response, max: number): Promise<Buffer> {
  const declarado = Number(r.headers.get('content-length') ?? '0');
  if (declarado > max) {
    await r.body?.cancel();
    throw new PdfRenderError(
      'PDF_RENDER_INVALID_RESPONSE',
      'El PDF supera el tamaño máximo.',
    );
  }
  const trozos: Uint8Array[] = [];
  let total = 0;
  const lector = r.body?.getReader();
  if (!lector) return Buffer.alloc(0);
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      await lector.cancel();
      throw new PdfRenderError(
        'PDF_RENDER_INVALID_RESPONSE',
        'El PDF supera el tamaño máximo.',
      );
    }
    trozos.push(value);
  }
  return Buffer.concat(trozos, total);
}

export class PdfRenderClient {
  constructor(
    private readonly tokens = new ProveedorTokenRender(),
    private readonly descargar: typeof fetch = fetch,
  ) {}

  async generar(
    config: PdfExportConfig,
    entrada: {
      modelo: PdfDocumentModel | PdfDocentesModel;
      /** Por defecto organigrama-pdf/1. El de docentes no admite fotos. */
      contrato?: ContratoRender;
      fotos: ReadonlyMap<string, PdfFotoOriginal>;
      grandes: ReadonlySet<string>;
      idSolicitud?: string;
    },
  ): Promise<PdfGeneracion & { idSolicitud: string }> {
    if (!config.renderUrl) {
      throw new PdfRenderError(
        'PDF_RENDER_NOT_CONFIGURED',
        'PDF_RENDER_URL no está configurada.',
      );
    }
    const contrato = entrada.contrato ?? CONTRATO_RENDER;
    if (contrato === CONTRATO_RENDER_DOCENTES && entrada.fotos.size > 0) {
      throw new PdfRenderError(
        'PDF_RENDER_CONTRACT_REJECTED',
        'El documento de docentes no admite fotos.',
      );
    }
    const idSolicitud = entrada.idSolicitud ?? randomUUID();
    const t0 = Date.now();
    const senal = AbortSignal.timeout(config.renderTimeoutMs);

    // Fotos: retratos grandes primero; las que no quepan en el tamaño máximo
    // de la solicitud no se envían (la persona sale con iniciales) y se cuentan.
    const ordenadas = [...entrada.fotos.entries()].sort(
      ([a], [b]) =>
        Number(entrada.grandes.has(b)) - Number(entrada.grandes.has(a)),
    );
    const modeloJson = JSON.stringify(entrada.modelo);
    let presupuesto =
      config.renderMaxBytes - Buffer.byteLength(modeloJson) - RESERVA_MULTIPART;
    const anuncio: Record<string, { grande: boolean }> = {};
    const partes: Array<[string, Blob]> = [];
    let fotosNoEnviadas = 0;
    for (const [id, foto] of ordenadas) {
      if (foto.bytes.length + 256 > presupuesto) {
        fotosNoEnviadas += 1;
        continue;
      }
      presupuesto -= foto.bytes.length + 256;
      anuncio[id] = { grande: entrada.grandes.has(id) };
      partes.push([id, new Blob([new Uint8Array(foto.bytes)], { type: foto.contentType })]);
    }
    const solicitud = JSON.stringify({
      contrato,
      modelo: entrada.modelo,
      fotos: anuncio,
    });
    if (Buffer.byteLength(solicitud) + RESERVA_MULTIPART > config.renderMaxBytes) {
      throw new PdfRenderError(
        'PDF_RENDER_CONTRACT_REJECTED',
        'El modelo supera el tamaño máximo de la solicitud.',
      );
    }
    const fd = new FormData();
    fd.append('solicitud', solicitud);
    for (const [id, blob] of partes) fd.append('foto', blob, id);
    // El multipart se serializa COMPLETO antes de enviarlo (asíncrono, sin
    // bloquear el event loop). Enviar un FormData en flujo tiene un fallo
    // de undici (Node 22–24): si el renderizador responde antes de leer
    // todo el cuerpo (401/403/413/429), undici intenta seguir escribiendo
    // en un stream cerrado y lanza una excepción NO capturable que derriba
    // el proceso del backend. Con un cuerpo ya serializado no hay flujo.
    const serializado = new Request('http://multipart.local/', {
      method: 'POST',
      body: fd,
    });
    const cuerpo = new Uint8Array(await serializado.arrayBuffer());
    const tipoCuerpo = serializado.headers.get('content-type') ?? '';
    const bytesEnviados = cuerpo.byteLength;
    const msPreparacion = Date.now() - t0;
    let tEnvio = 0;
    let tCabeceras = 0;

    let token: string;
    try {
      token = await this.tokens.token(config, senal);
    } catch {
      throw new PdfRenderError(
        'PDF_RENDER_AUTH_FAILED',
        'No se pudo obtener la identidad de servicio para el renderizador.',
      );
    }

    let r: Response;
    try {
      tEnvio = Date.now();
      r = await this.descargar(
        new URL('/v1/render', config.renderUrl).toString(),
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'X-Request-Id': idSolicitud,
            'Content-Type': tipoCuerpo,
            ...(config.renderDiagnostico
              ? { 'X-Pdf-Diagnostico': 'avisos' }
              : {}),
          },
          body: cuerpo,
          signal: senal,
          redirect: 'error',
        },
      );
    } catch (error) {
      throw senal.aborted
        ? new PdfRenderError('PDF_TIMEOUT', 'El renderizador no respondió a tiempo.')
        : new PdfRenderError(
            'PDF_RENDER_UNAVAILABLE',
            `Renderizador no disponible (${(error as { cause?: { code?: string } })?.cause?.code ?? 'red'}).`,
          );
    }

    if (r.status !== 200) {
      let codigo: unknown;
      let texto = '';
      try {
        texto = (await r.text()).slice(0, 4096);
        codigo = (JSON.parse(texto) as { codigo?: unknown }).codigo;
      } catch {
        codigo = undefined;
      }
      throw new PdfRenderError(
        this.codigoDeEstado(r.status, codigo, texto),
        `Renderizador: HTTP ${r.status}${typeof codigo === 'string' ? ` ${codigo.slice(0, 60)}` : ''}.`,
      );
    }

    tCabeceras = Date.now();
    let pdf: Buffer;
    try {
      pdf = await leerConTope(r, config.renderMaxRespuestaBytes);
    } catch (error) {
      if (error instanceof PdfRenderError) throw error;
      throw senal.aborted
        ? new PdfRenderError('PDF_TIMEOUT', 'El renderizador no respondió a tiempo.')
        : new PdfRenderError('PDF_RENDER_INVALID_RESPONSE', 'Respuesta incompleta del renderizador.');
    }
    if (
      !/^application\/pdf\b/i.test(r.headers.get('content-type') ?? '') ||
      r.headers.get('x-pdf-contrato') !== contrato ||
      pdf.subarray(0, 5).toString('latin1') !== '%PDF-'
    ) {
      throw new PdfRenderError(
        'PDF_RENDER_INVALID_RESPONSE',
        'La respuesta del renderizador no es un PDF del contrato esperado.',
      );
    }

    let avisosDetalle: PdfGeneracion['avisosDetalle'];
    const detalle = r.headers.get('x-pdf-avisos-detalle');
    if (config.renderDiagnostico && detalle) {
      try {
        avisosDetalle = JSON.parse(
          Buffer.from(detalle, 'base64').toString('utf8'),
        ) as PdfGeneracion['avisosDetalle'];
      } catch {
        avisosDetalle = undefined;
      }
    }

    return {
      idSolicitud,
      pdf,
      paginas: numero(r.headers, 'x-pdf-paginas'),
      fotosIncrustadas: numero(r.headers, 'x-pdf-fotos'),
      fotosDanadas: numero(r.headers, 'x-pdf-fotos-danadas'),
      fotosNoEnviadas,
      avisosMaquetacion: numero(r.headers, 'x-pdf-avisos'),
      solicitudesBloqueadas: numero(r.headers, 'x-pdf-solicitudes-bloqueadas'),
      bytesEnviados,
      msFotos: numero(r.headers, 'x-pdf-ms-fotos'),
      msRender: numero(r.headers, 'x-pdf-ms-render'),
      msLlamada: Date.now() - t0,
      msDesglose: {
        preparacion: msPreparacion,
        espera: tCabeceras - tEnvio,
        descarga: Date.now() - tCabeceras,
        lecturaRender: numero(r.headers, 'x-pdf-ms-lectura'),
        maquetacion: numero(r.headers, 'x-pdf-ms-maquetacion'),
        impresion: numero(r.headers, 'x-pdf-ms-impresion'),
      },
      avisosDetalle,
    };
  }

  /**
   * Comprobación previa (GET /v1/estado, autenticada), en
   * paralelo con la descarga de fotos: si el renderizador no está, la
   * exportación falla en milisegundos en vez de después de descargar todas
   * las fotos; en Cloud Run, además, despierta una instancia (arranque en
   * frío) mientras el backend prepara las fotos. Sin reintentos.
   */
  async comprobar(config: PdfExportConfig): Promise<void> {
    if (!config.renderUrl) {
      throw new PdfRenderError(
        'PDF_RENDER_NOT_CONFIGURED',
        'PDF_RENDER_URL no está configurada.',
      );
    }
    const senal = AbortSignal.timeout(Math.min(15_000, config.renderTimeoutMs));
    let token: string;
    try {
      token = await this.tokens.token(config, senal);
    } catch {
      throw new PdfRenderError(
        'PDF_RENDER_AUTH_FAILED',
        'No se pudo obtener la identidad de servicio para el renderizador.',
      );
    }
    let r: Response;
    try {
      r = await this.descargar(new URL('/v1/estado', config.renderUrl).toString(), {
        headers: { Authorization: `Bearer ${token}` },
        signal: senal,
        redirect: 'error',
      });
      await r.body?.cancel();
    } catch {
      throw new PdfRenderError(
        'PDF_RENDER_UNAVAILABLE',
        senal.aborted
          ? 'El renderizador no respondió a la comprobación.'
          : 'Renderizador no disponible.',
      );
    }
    if (r.status !== 200) {
      throw new PdfRenderError(
        r.status === 401 || r.status === 403
          ? 'PDF_RENDER_AUTH_FAILED'
          : 'PDF_RENDER_UNAVAILABLE',
        `Renderizador: estado HTTP ${r.status}.`,
      );
    }
  }

  /**
   * Traduce la respuesta del renderizador a un código propio (lista cerrada).
   *
   * El renderizador SIEMPRE responde sus errores en JSON con `codigo`. Una
   * respuesta sin ese JSON la generó el frente de Cloud Run. Si su texto dice
   * que no hubo instancia disponible (máximo de instancias ocupado; Cloud Run
   * lo devuelve como 429 o 500, fase 8D.2), es saturación → PDF_BUSY, no un
   * fallo del motor. Sin reintentos: el usuario vuelve a intentar.
   */
  private codigoDeEstado(
    estado: number,
    codigo: unknown,
    texto = '',
  ): PdfCodigoFallo {
    if (
      typeof codigo === 'string' &&
      CODIGOS_RENDERIZADOR.has(codigo as PdfCodigoFallo)
    )
      return codigo as PdfCodigoFallo;
    if (
      codigo === undefined &&
      (estado === 429 || estado === 500 || estado === 503) &&
      SIN_INSTANCIA_DISPONIBLE.test(texto)
    )
      return 'PDF_BUSY';
    if (estado === 401 || estado === 403) return 'PDF_RENDER_AUTH_FAILED';
    if (estado === 429) return 'PDF_BUSY';
    if (estado === 400 || estado === 409 || estado === 413 || estado === 415)
      return 'PDF_RENDER_CONTRACT_REJECTED';
    if (estado === 504) return 'PDF_TIMEOUT';
    if (estado === 502 || estado === 503) return 'PDF_RENDER_UNAVAILABLE';
    return 'PDF_RENDER_FAILED';
  }
}
