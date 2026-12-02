/**
 * Identidad del backend ante el renderizador PDF (autenticación de servicio a
 * servicio, SIN claves compartidas).
 *
 * - `metadata` (Cloud Run): token de identidad de Google de la cuenta de
 *   servicio del backend, pedido al servidor de metadatos con la audiencia del
 *   renderizador (`format=full` incluye email y email_verified). Cloud Run
 *   comprueba además `roles/run.invoker` antes de que la solicitud llegue al
 *   contenedor; el renderizador vuelve a verificar firma, audiencia, vigencia
 *   y que el correo sea el del backend.
 * - `clave-local` (desarrollo y QA): JWT RS256 firmado con una clave privada
 *   local (fuera de Git). El renderizador solo conoce la clave PÚBLICA: no hay
 *   secreto compartido y la clave no sirve en producción (el renderizador de
 *   producción solo acepta tokens de Google).
 *
 * Los tokens se reutilizan hasta 5 minutos antes de vencer.
 */
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { PdfExportConfig } from './pdf-export.config';

/** Emisor de los tokens locales (debe coincidir con el del renderizador). */
export const EMISOR_TOKEN_LOCAL = 'organigrama-backend-local';
const VIDA_TOKEN_LOCAL_S = 300;
const MARGEN_RENOVACION_S = 300;

const URL_METADATOS_IDENTIDAD =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity';

type Cache = { token: string; exp: number; audiencia: string } | null;

function expDe(token: string): number {
  try {
    const carga = JSON.parse(
      Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'),
    ) as { exp?: unknown };
    return typeof carga.exp === 'number' ? carga.exp : 0;
  } catch {
    return 0;
  }
}

export class ProveedorTokenRender {
  private cache: Cache = null;

  constructor(private readonly descargar: typeof fetch = fetch) {}

  async token(config: PdfExportConfig, senal?: AbortSignal): Promise<string> {
    const ahora = Math.floor(Date.now() / 1000);
    if (
      this.cache &&
      this.cache.audiencia === config.renderAudiencia &&
      this.cache.exp - MARGEN_RENOVACION_S > ahora
    ) {
      return this.cache.token;
    }
    const token =
      config.renderAuth === 'clave-local'
        ? this.tokenLocal(config, ahora)
        : await this.tokenMetadatos(config, senal);
    this.cache = { token, exp: expDe(token), audiencia: config.renderAudiencia };
    return token;
  }

  private tokenLocal(config: PdfExportConfig, ahora: number): string {
    if (!config.renderClavePrivada || !config.renderInvocador) {
      throw new Error(
        'PDF_RENDER_CLAVE_PRIVADA y PDF_RENDER_INVOCADOR son obligatorias con PDF_RENDER_AUTH=clave-local.',
      );
    }
    const b64 = (o: unknown) =>
      Buffer.from(JSON.stringify(o)).toString('base64url');
    const datos = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
      iss: EMISOR_TOKEN_LOCAL,
      aud: config.renderAudiencia,
      email: config.renderInvocador,
      iat: ahora,
      exp: ahora + VIDA_TOKEN_LOCAL_S,
    })}`;
    const firma = createSign('RSA-SHA256')
      .update(datos)
      .sign(readFileSync(config.renderClavePrivada, 'utf8'))
      .toString('base64url');
    return `${datos}.${firma}`;
  }

  private async tokenMetadatos(
    config: PdfExportConfig,
    senal?: AbortSignal,
  ): Promise<string> {
    const url = `${URL_METADATOS_IDENTIDAD}?audience=${encodeURIComponent(config.renderAudiencia)}&format=full`;
    const r = await this.descargar(url, {
      headers: { 'Metadata-Flavor': 'Google' },
      signal: senal ?? AbortSignal.timeout(5_000),
    });
    if (!r.ok) throw new Error(`Servidor de metadatos: HTTP ${r.status}.`);
    const token = (await r.text()).trim();
    if (token.split('.').length !== 3)
      throw new Error('Servidor de metadatos: token no válido.');
    return token;
  }
}
