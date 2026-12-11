/**
 * Renderizador PDF de Organigrama · servidor HTTP interno.
 *
 *   GET  /salud      → 200 {estado:'ok'}   (sin autenticación; sin datos; sondas)
 *   GET  /v1/estado  → 200 {estado:'ok'}   (CON autenticación: comprobación previa del backend)
 *   POST /v1/render  → application/pdf     (contrato organigrama-pdf/1, ver contrato.ts)
 *
 * Responsabilidad ÚNICA: convertir un modelo ya autorizado y auditado por el
 * backend en un PDF. No consulta bases de datos, no descarga recursos, no
 * conoce usuarios finales y no guarda nada en disco: el modelo, las fotos y
 * el PDF viven solo en memoria durante la solicitud.
 *
 * Orden de los controles (lo barato y lo que rechaza a terceros, primero):
 *   1. Identidad del servicio que llama (JWT RS256) → 401/403.
 *   2. Admisión: RENDER_MAX_ACTIVOS a la vez; si no hay turno → 429 inmediato
 *      (sin leer el cuerpo). Mismo X-Request-Id en curso → 409 (no se duplica
 *      trabajo por reintentos).
 *   3. Content-Type multipart y tamaño: Content-Length y conteo mientras se
 *      lee; al pasar RENDER_MAX_BYTES se corta → 413.
 *   4. Contrato (validarSolicitud) → 400; fotos: firma real, bytes y
 *      dimensiones de cabecera (antes de decodificar); las inválidas se
 *      descartan (la persona sale con iniciales) y se cuentan.
 *   5. Motor (Chromium) con tiempo máximo; si el backend corta la conexión,
 *      se cancela y se libera.
 */
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { ErrorAutenticacion, VerificadorIdentidad } from './autenticacion';
import { leerConfig, validarConfig, type ConfigRenderizador } from './config';
import { CONTRATO_DOCENTES, dimensiones, ErrorContrato, tipoImagen, validarSolicitud } from './contrato';
import { ErrorRender, MotorPdf, type FotoEntrada } from './motor';
import { plantilla } from './plantilla';
import { registro } from './registro';

const MAX_JSON_BYTES = 8 * 1024 * 1024;
const ID_SOLICITUD = /^[A-Za-z0-9_-]{8,64}$/;

class ErrorSolicitud extends Error {
  constructor(
    readonly estado: number,
    readonly codigo: string,
    mensaje: string,
  ) {
    super(mensaje);
  }
}

function responderJson(res: ServerResponse, estado: number, cuerpo: Record<string, unknown>): void {
  if (res.headersSent) return void res.destroy();
  const datos = Buffer.from(JSON.stringify(cuerpo));
  res.writeHead(estado, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': datos.length });
  res.end(datos);
}

/** Lee el cuerpo con tope de bytes (corta al pasarlo; no confía en Content-Length). */
function leerCuerpo(req: IncomingMessage, max: number): Promise<Buffer> {
  return new Promise((resolver, rechazar) => {
    const declarado = Number(req.headers['content-length'] ?? '0');
    if (declarado > max) return rechazar(new ErrorSolicitud(413, 'PDF_SOLICITUD_DEMASIADO_GRANDE', `La solicitud supera ${max} bytes.`));
    const trozos: Buffer[] = [];
    let total = 0;
    req.on('data', (t: Buffer) => {
      total += t.length;
      if (total > max) {
        req.destroy();
        return rechazar(new ErrorSolicitud(413, 'PDF_SOLICITUD_DEMASIADO_GRANDE', `La solicitud supera ${max} bytes.`));
      }
      trozos.push(t);
    });
    req.on('end', () => resolver(Buffer.concat(trozos, total)));
    req.on('error', () => rechazar(new ErrorSolicitud(400, 'PDF_SOLICITUD_INVALIDA', 'Error leyendo la solicitud.')));
  });
}

export function crearServidor(config: ConfigRenderizador) {
  const verificador = new VerificadorIdentidad(config.auth);
  const motor = new MotorPdf(config);
  const p = plantilla(); // falla al arrancar si la plantilla no está
  let activos = 0;
  const enCurso = new Set<string>();

  async function render(req: IncomingMessage, res: ServerResponse, solicitud: string, t0: number): Promise<Record<string, unknown>> {
    const { correo } = await verificador.verificar(req.headers.authorization);
    if (activos >= config.maxActivos) throw new ErrorSolicitud(429, 'PDF_OCUPADO', 'El renderizador está ocupado.');
    if (enCurso.has(solicitud)) throw new ErrorSolicitud(409, 'PDF_SOLICITUD_DUPLICADA', 'Esa solicitud ya está en curso.');
    activos += 1;
    enCurso.add(solicitud);
    const control = new AbortController();
    // El backend cortó la conexión (tiempo agotado o usuario): se cancela el trabajo.
    res.on('close', () => {
      if (!res.writableEnded) control.abort();
    });
    try {
      const tipo = req.headers['content-type'] ?? '';
      if (!/^multipart\/form-data;\s*boundary=/i.test(tipo)) {
        throw new ErrorSolicitud(415, 'PDF_SOLICITUD_INVALIDA', 'Se esperaba multipart/form-data.');
      }
      const cuerpo = await leerCuerpo(req, config.maxBytes);
      const tLectura = Date.now() - t0;
      let partes: FormData;
      try {
        partes = await new Response(cuerpo.buffer.slice(cuerpo.byteOffset, cuerpo.byteOffset + cuerpo.length) as ArrayBuffer, { headers: { 'content-type': tipo } }).formData();
      } catch {
        throw new ErrorSolicitud(400, 'PDF_SOLICITUD_INVALIDA', 'multipart mal formado.');
      }
      const textoSolicitud = partes.get('solicitud');
      if (typeof textoSolicitud !== 'string' || Buffer.byteLength(textoSolicitud) > MAX_JSON_BYTES) {
        throw new ErrorSolicitud(400, 'PDF_SOLICITUD_INVALIDA', 'Falta la parte «solicitud» o es demasiado grande.');
      }
      let json: unknown;
      try {
        json = JSON.parse(textoSolicitud);
      } catch {
        throw new ErrorSolicitud(400, 'PDF_SOLICITUD_INVALIDA', 'La parte «solicitud» no es JSON.');
      }
      const s = validarSolicitud(json, p.clavesIconos);

      // Fotos: solo las anunciadas en la solicitud; firma, bytes y dimensiones.
      const archivos = partes.getAll('foto');
      if (s.contrato === CONTRATO_DOCENTES && archivos.length) {
        throw new ErrorSolicitud(400, 'PDF_SOLICITUD_INVALIDA', 'El documento de docentes no admite fotos.');
      }
      if (archivos.length > config.maxFotos) throw new ErrorSolicitud(413, 'PDF_SOLICITUD_DEMASIADO_GRANDE', `Más de ${config.maxFotos} fotos.`);
      const fotos = new Map<string, FotoEntrada>();
      let rechazadas = 0;
      for (const a of archivos) {
        if (typeof a === 'string') {
          rechazadas += 1;
          continue;
        }
        const id = a.name;
        const anuncio = s.fotos[id];
        if (!anuncio || fotos.has(id) || a.size > config.maxFotoBytes) {
          rechazadas += 1;
          continue;
        }
        const bytes = Buffer.from(await a.arrayBuffer());
        const tipoReal = tipoImagen(bytes);
        const dim = tipoReal ? dimensiones(bytes) : null;
        if (!tipoReal || !dim || dim.ancho < 1 || dim.alto < 1 || dim.ancho > config.maxFotoLado || dim.alto > config.maxFotoLado || dim.ancho * dim.alto > config.maxFotoPixeles) {
          rechazadas += 1;
          continue;
        }
        fotos.set(id, { bytes, tipo: tipoReal, grande: anuncio.grande });
      }

      const r = await motor.generar({ modelo: s.modelo, fotos, senal: control.signal });
      const diagnostico = process.env.RENDER_PERMITIR_DIAGNOSTICO === 'true' && req.headers['x-pdf-diagnostico'] === 'avisos';
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Length': r.pdf.length,
        'X-Pdf-Contrato': s.contrato,
        'X-Pdf-Paginas': String(r.paginas),
        'X-Pdf-Fotos': String(r.fotosIncrustadas),
        'X-Pdf-Fotos-Danadas': String(r.fotosDanadas + rechazadas),
        'X-Pdf-Avisos': String(r.avisos.length),
        'X-Pdf-Solicitudes-Bloqueadas': String(r.solicitudesBloqueadas),
        'X-Pdf-Ms-Lectura': String(tLectura),
        'X-Pdf-Ms-Fotos': String(r.msFotos),
        'X-Pdf-Ms-Render': String(r.msRender),
        'X-Pdf-Ms-Maquetacion': String(r.msMaquetacion),
        'X-Pdf-Ms-Impresion': String(r.msImpresion),
        // Solo en QA (RENDER_PERMITIR_DIAGNOSTICO): detalle de avisos para revisar la maquetación.
        ...(diagnostico ? { 'X-Pdf-Avisos-Detalle': Buffer.from(JSON.stringify(r.avisos.slice(0, 40))).toString('base64') } : {}),
      });
      res.end(r.pdf);
      return {
        invocador: correo,
        bytesEntrada: cuerpo.length,
        bytesPdf: r.pdf.length,
        paginas: r.paginas,
        fotos: r.fotosIncrustadas,
        fotosRechazadas: rechazadas + r.fotosDanadas,
        avisos: r.avisos.length,
        bloqueadas: r.solicitudesBloqueadas,
        msLectura: tLectura,
        msFotos: r.msFotos,
        msRender: r.msRender,
        msMaquetacion: r.msMaquetacion,
        msImpresion: r.msImpresion,
      };
    } finally {
      activos -= 1;
      enCurso.delete(solicitud);
    }
  }

  const servidor = createServer((req, res) => {
    const t0 = Date.now();
    const pedida = String(req.headers['x-request-id'] ?? '');
    const solicitud = ID_SOLICITUD.test(pedida) ? pedida : randomUUID();
    res.setHeader('X-Request-Id', solicitud);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const ruta = (req.url ?? '').split('?')[0];

    if (req.method === 'GET' && ruta === '/salud') {
      return responderJson(res, 200, { estado: 'ok', activos, ...motor.estado() });
    }
    if (req.method === 'GET' && ruta === '/v1/estado') {
      // Misma verificación de identidad que el render, sin cuerpo ni trabajo:
      // el backend la usa para fallar rápido (servicio caído, identidad o
      // audiencia mal configuradas) antes de descargar fotos.
      verificador.verificar(req.headers.authorization).then(
        () => responderJson(res, 200, { estado: 'ok', ocupado: activos >= config.maxActivos }),
        (error: unknown) => {
          const e = error instanceof ErrorAutenticacion ? error : new ErrorAutenticacion(401, 'PDF_NO_AUTENTICADO', 'Identidad no verificada.');
          registro.aviso('estado_rechazado', { solicitud, estado: e.estado, codigo: e.codigo });
          responderJson(res, e.estado, { codigo: e.codigo, solicitud });
        },
      );
      return;
    }
    if (ruta !== '/v1/render') return responderJson(res, 404, { codigo: 'NO_ENCONTRADO', solicitud });
    if (req.method !== 'POST') return responderJson(res, 405, { codigo: 'METODO_NO_PERMITIDO', solicitud });

    render(req, res, solicitud, t0).then(
      (campos) => registro.info('render', { solicitud, estado: 200, ms: Date.now() - t0, ...campos }),
      (error: unknown) => {
        let estado = 500;
        let codigo = 'PDF_RENDER_FAILED';
        let mensaje = 'El motor de PDF falló.';
        if (error instanceof ErrorAutenticacion || error instanceof ErrorSolicitud || error instanceof ErrorRender) {
          estado = error.estado;
          codigo = error.codigo;
          mensaje = error.message;
        } else if (error instanceof ErrorContrato) {
          estado = 400;
          codigo = 'PDF_SOLICITUD_INVALIDA';
          // La ruta del campo ayuda a diagnosticar y no contiene datos personales.
          mensaje = `Contrato no cumplido en ${error.ruta}.`;
        } else {
          registro.error('error_inesperado', { solicitud, detalle: error instanceof Error ? error.message.slice(0, 200) : 'desconocido' });
        }
        registro[estado >= 500 ? 'error' : 'aviso']('render_rechazado', { solicitud, estado, codigo, ms: Date.now() - t0 });
        if (estado === 499) return void res.destroy();
        // Antes de responder un error se descarta lo que quede del cuerpo.
        if (!req.complete) req.resume();
        responderJson(res, estado, { codigo, mensaje, solicitud });
      },
    );
  });
  // Tiempos del servidor HTTP: cabeceras rápidas; la solicitud completa, el máximo del render + margen.
  servidor.headersTimeout = 15_000;
  servidor.requestTimeout = config.timeoutMs + 30_000;
  servidor.keepAliveTimeout = 5_000;
  return { servidor, motor };
}

if (require.main === module) {
  const config = leerConfig();
  validarConfig(config);
  const { servidor, motor } = crearServidor(config);
  servidor.listen(config.puerto, () =>
    registro.info('renderizador_listo', { puerto: config.puerto, autenticacion: config.auth.modo, maxActivos: config.maxActivos }),
  );
  // Apagado ordenado (Cloud Run envía SIGTERM): deja de aceptar, cierra Chromium y sale.
  const apagar = (senal: string) => {
    registro.info('apagando', { senal });
    servidor.close();
    void motor.cerrarNavegador('apagado').finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 8000).unref();
  };
  process.on('SIGTERM', () => apagar('SIGTERM'));
  process.on('SIGINT', () => apagar('SIGINT'));
}
