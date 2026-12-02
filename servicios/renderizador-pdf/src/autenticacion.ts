/**
 * Autenticación entre servicios: solo el backend de Organigrama puede pedir PDF.
 *
 * El renderizador NO tiene secretos compartidos con el backend. Verifica un
 * token de identidad firmado (JWT RS256) con material PÚBLICO:
 *
 *  - Producción (`google`): token de identidad de Google de la cuenta de
 *    servicio del backend, obtenido del servidor de metadatos de Cloud Run con
 *    audiencia = URL del renderizador. Se verifica con el JWKS público de
 *    Google. Además Cloud Run exige `roles/run.invoker` (doble control).
 *  - QA local (`clave-local`): JWT RS256 firmado por el backend local con una
 *    clave privada que solo existe en la máquina de pruebas; el renderizador
 *    tiene solo la clave PÚBLICA. Mismas reglas de validación.
 *
 * Reglas: alg = RS256 (se rechaza `none`/HS*), firma válida, `aud` exacta,
 * emisor esperado, `exp`/`iat` vigentes (±60 s), vida ≤ 1 h, y el correo de la
 * identidad en la lista de invocadores (y verificado, en Google).
 */
import { createPublicKey, verify as verificarFirma, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { ConfigRenderizador } from './config';

export class ErrorAutenticacion extends Error {
  constructor(
    readonly estado: 401 | 403,
    readonly codigo: 'PDF_NO_AUTENTICADO' | 'PDF_NO_AUTORIZADO',
    mensaje: string,
  ) {
    super(mensaje);
  }
}

type Cabecera = { alg?: string; kid?: string; typ?: string };
type Reclamos = {
  iss?: string;
  aud?: string | string[];
  exp?: number;
  iat?: number;
  nbf?: number;
  email?: string;
  email_verified?: boolean;
  sub?: string;
};

const EMISORES_GOOGLE = new Set(['https://accounts.google.com', 'accounts.google.com']);
export const EMISOR_LOCAL = 'organigrama-backend-local';
const HOLGURA_S = 60;
const VIDA_MAXIMA_S = 3600;

const b64url = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

function partes(token: string): { cabecera: Cabecera; reclamos: Reclamos; firmado: Buffer; firma: Buffer } {
  const p = token.split('.');
  if (p.length !== 3 || p.some((x) => !x || !/^[A-Za-z0-9_-]+$/.test(x))) {
    throw new ErrorAutenticacion(401, 'PDF_NO_AUTENTICADO', 'Token mal formado.');
  }
  try {
    return {
      cabecera: JSON.parse(b64url(p[0]).toString('utf8')) as Cabecera,
      reclamos: JSON.parse(b64url(p[1]).toString('utf8')) as Reclamos,
      firmado: Buffer.from(`${p[0]}.${p[1]}`),
      firma: b64url(p[2]),
    };
  } catch {
    throw new ErrorAutenticacion(401, 'PDF_NO_AUTENTICADO', 'Token mal formado.');
  }
}

export class VerificadorIdentidad {
  private claveLocal: KeyObject | null = null;
  private jwks = new Map<string, KeyObject>();
  private jwksVence = 0;
  private ultimaRecarga = 0;

  constructor(
    private readonly config: ConfigRenderizador['auth'],
    private readonly descargar: typeof fetch = fetch,
  ) {
    if (config.modo === 'clave-local' && config.clavePublicaRuta) {
      this.claveLocal = createPublicKey(readFileSync(config.clavePublicaRuta));
    }
  }

  /** Verifica `Authorization: Bearer <jwt>`; devuelve la identidad que llama. */
  async verificar(autorizacion: string | undefined): Promise<{ correo: string }> {
    const m = /^Bearer ([A-Za-z0-9._-]{20,8192})$/.exec(autorizacion ?? '');
    if (!m) throw new ErrorAutenticacion(401, 'PDF_NO_AUTENTICADO', 'Falta el token de identidad.');
    const { cabecera, reclamos, firmado, firma } = partes(m[1]);
    if (cabecera.alg !== 'RS256') throw new ErrorAutenticacion(401, 'PDF_NO_AUTENTICADO', 'Algoritmo no admitido.');

    const clave = this.config.modo === 'clave-local' ? this.claveLocal : await this.claveGoogle(cabecera.kid);
    if (!clave || !verificarFirma('RSA-SHA256', firmado, clave, firma)) {
      throw new ErrorAutenticacion(401, 'PDF_NO_AUTENTICADO', 'Firma inválida.');
    }

    const ahora = Math.floor(Date.now() / 1000);
    const emisorValido =
      this.config.modo === 'clave-local' ? reclamos.iss === EMISOR_LOCAL : EMISORES_GOOGLE.has(reclamos.iss ?? '');
    if (!emisorValido) throw new ErrorAutenticacion(401, 'PDF_NO_AUTENTICADO', 'Emisor no admitido.');
    const auds = Array.isArray(reclamos.aud) ? reclamos.aud : [reclamos.aud];
    if (!auds.includes(this.config.audiencia)) throw new ErrorAutenticacion(401, 'PDF_NO_AUTENTICADO', 'Audiencia incorrecta.');
    if (typeof reclamos.exp !== 'number' || reclamos.exp < ahora - HOLGURA_S) {
      throw new ErrorAutenticacion(401, 'PDF_NO_AUTENTICADO', 'Token vencido.');
    }
    if (typeof reclamos.iat !== 'number' || reclamos.iat > ahora + HOLGURA_S || reclamos.exp - reclamos.iat > VIDA_MAXIMA_S + HOLGURA_S) {
      throw new ErrorAutenticacion(401, 'PDF_NO_AUTENTICADO', 'Vigencia del token no admitida.');
    }
    if (typeof reclamos.nbf === 'number' && reclamos.nbf > ahora + HOLGURA_S) {
      throw new ErrorAutenticacion(401, 'PDF_NO_AUTENTICADO', 'Token aún no válido.');
    }

    // Autorización: SOLO las identidades de servicio configuradas.
    const correo = (reclamos.email ?? '').toLowerCase();
    if (this.config.modo === 'google' && reclamos.email_verified !== true) {
      throw new ErrorAutenticacion(403, 'PDF_NO_AUTORIZADO', 'Identidad no verificada.');
    }
    if (!correo || !this.config.invocadores.includes(correo)) {
      throw new ErrorAutenticacion(403, 'PDF_NO_AUTORIZADO', 'Identidad no autorizada.');
    }
    return { correo };
  }

  /** Clave pública de Google por `kid` (JWKS en caché; recarga si aparece un kid nuevo). */
  private async claveGoogle(kid: string | undefined): Promise<KeyObject | null> {
    if (!kid) return null;
    const ahora = Date.now();
    if ((!this.jwks.has(kid) && ahora - this.ultimaRecarga > 60_000) || ahora > this.jwksVence) {
      await this.recargarJwks();
    }
    return this.jwks.get(kid) ?? null;
  }

  private async recargarJwks(): Promise<void> {
    this.ultimaRecarga = Date.now();
    const r = await this.descargar(this.config.jwksUrl, { signal: AbortSignal.timeout(5000), redirect: 'error' });
    if (!r.ok) throw new ErrorAutenticacion(401, 'PDF_NO_AUTENTICADO', 'No se pudo verificar la identidad.');
    const cuerpo = (await r.json()) as { keys?: Array<Record<string, string>> };
    const nuevas = new Map<string, KeyObject>();
    for (const k of cuerpo.keys ?? []) {
      if (k.kty === 'RSA' && k.kid && k.n && k.e) {
        nuevas.set(k.kid, createPublicKey({ key: { kty: 'RSA', n: k.n, e: k.e }, format: 'jwk' }));
      }
    }
    const maxAge = /max-age=(\d+)/.exec(r.headers.get('cache-control') ?? '');
    this.jwks = nuevas;
    this.jwksVence = Date.now() + Math.min(Number(maxAge?.[1] ?? 3600), 6 * 3600) * 1000;
  }
}
