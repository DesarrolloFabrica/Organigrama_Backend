/**
 * Fotografías para el PDF.
 *
 * NO es un sistema de fotos nuevo: usa `OrgChartPhotoService.getPhotoPayload`,
 * el mismo que sirve las fotos del mapa (proveedores: foto subida, foto de
 * Google persistida, fotos manuales del disco verificadas por inventario,
 * directorio de Google Workspace), con su caché y su límite de concurrencia.
 * No modifica ese sistema ni sus recursos.
 *
 * Lo que agrega esta capa, porque el PDF incrusta las fotos en un archivo que
 * se descarga:
 *  - Destinos autorizados: antes de pedir la foto, la URL guardada en
 *    `person_profile_state.profile_photo_url` (leída en la misma instantánea
 *    del informe) debe apuntar a un host de la lista (PDF_PHOTO_ALLOWED_HOSTS
 *    + los hosts públicos ya configurados del sistema de fotos). Si no, NO se
 *    llama al servicio (los proveedores descargarían esa URL): solo se usa la
 *    foto manual del disco si existe.
 *  - Tiempo máximo por foto y para el conjunto; tamaño máximo; tipo real de
 *    imagen comprobado por sus primeros bytes (JPEG, PNG, WebP, GIF).
 *  - Concurrencia propia (PDF_PHOTO_CONCURRENCY) por encima del límite del
 *    servicio.
 *  - Nunca lanza: una foto que falla deja a la persona con sus iniciales.
 *
 * Sin credenciales propias: las de Google Workspace las maneja el proveedor
 * existente. Los registros solo cuentan motivos, nunca nombres ni URLs.
 */
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { OrgChartPhotoService } from '../photos/org-chart-photo.service';
import { LocalProfilePhotosIndex } from '../photos/local-profile-photos.index';
import {
  getApiPublicBaseUrl,
  getPublicAssetBaseUrl,
} from '../photos/photo.config';
import { getPdfExportConfig, type PdfExportConfig } from './pdf-export.config';

export type PdfFotoOriginal = { bytes: Buffer; contentType: string };

export type PdfMotivoOmision =
  | 'sin-foto'
  | 'destino-no-autorizado'
  | 'tiempo-agotado'
  | 'demasiado-grande'
  | 'formato-no-imagen'
  | 'error';

export type PdfFotosResultado = {
  fotos: Map<string, PdfFotoOriginal>;
  omitidas: Partial<Record<PdfMotivoOmision, number>>;
  /** Fotos de Google obtenidas en mayor resolución (PDF_PHOTO_GOOGLE_VARIANTES). */
  variantesGoogle: { usadas: number; fallidas: number };
};

/** Único host cuyas fotos admiten variantes de tamaño (fotos de cuenta de Google). */
export const HOST_FOTOS_GOOGLE = 'lh3.googleusercontent.com';
/** Lado de la variante para tarjetas (~22–28 mm impresos). */
export const VARIANTE_GOOGLE_TARJETA = 's256-c';
/** Retratos destacados: el ORIGINAL; la optimización lo reduce (nunca amplía). */
export const VARIANTE_GOOGLE_GRANDE = 's0';

/**
 * Variante de mayor resolución del MISMO recurso de Google: la URL guardada
 * (claim `picture` de Google Sign-In) termina en `=s96-c`; Google sirve el
 * mismo recurso con otro sufijo de tamaño. Solo para el host de fotos de
 * Google y URLs con sufijo de tamaño; si no, null (se usa la foto actual).
 * `=s256-c` puede venir AMPLIADA por Google si el original es menor: por eso
 * los retratos grandes piden el original y lo reduce la optimización.
 */
export function varianteGoogle(url: URL, grande: boolean): URL | null {
  if (url.hostname !== HOST_FOTOS_GOOGLE || url.protocol !== 'https:')
    return null;
  const m = /^(\/[^=]+)=s\d+(?:-[a-z-]+)?$/i.exec(url.pathname);
  if (!m) return null;
  const v = new URL(`https://${HOST_FOTOS_GOOGLE}`);
  v.pathname = `${m[1]}=${grande ? VARIANTE_GOOGLE_GRANDE : VARIANTE_GOOGLE_TARJETA}`;
  return v;
}

/** Descarga directa de una variante: sin redirecciones ni credenciales, con tope de bytes. */
async function descargarVariante(
  url: URL,
  timeoutMs: number,
  maxBytes: number,
): Promise<{ bytes: Buffer; contentType: string } | null> {
  // Node no envía cookies ni credenciales; sin redirecciones (no se sigue a otro host).
  const r = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) return null;
  const declarado = Number(r.headers.get('content-length') ?? '0');
  if (declarado > maxBytes) return null;
  const bytes = Buffer.from(await r.arrayBuffer());
  if (bytes.length === 0 || bytes.length > maxBytes) return null;
  const tipo = tipoImagen(bytes);
  return tipo ? { bytes, contentType: tipo } : null;
}

/** Tipo de imagen por firma (no por la cabecera Content-Type, que puede mentir). */
export function tipoImagen(bytes: Buffer): string | null {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  )
    return 'image/jpeg';
  if (
    bytes.length >= 8 &&
    bytes
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return 'image/png';
  if (
    bytes.length >= 12 &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP'
  )
    return 'image/webp';
  if (bytes.length >= 6 && /^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6)))
    return 'image/gif';
  return null;
}

/** ¿El host coincide con algún patrón? (`*.dominio` admite subdominios; sin comodín, exacto). */
export function hostPermitido(
  host: string,
  patrones: readonly string[],
): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return patrones.some((p) => {
    const patron = p.toLowerCase().trim();
    if (patron.startsWith('*.')) {
      const dominio = patron.slice(2);
      return h === dominio || h.endsWith(`.${dominio}`);
    }
    return h === patron;
  });
}

/**
 * URL efectiva de la foto guardada (misma regla que resolvePublicPhotoUrl del
 * sistema de fotos): absoluta http(s) tal cual; root-relativa contra la base
 * pública. Devuelve null si no hay URL o no es interpretable.
 */
export function urlEfectiva(
  raw: string | null | undefined,
  basePublica: string,
): URL | null {
  const valor = raw?.trim();
  if (!valor) return null;
  try {
    if (/^https?:\/\//i.test(valor)) return new URL(valor);
    if (valor.startsWith('/'))
      return new URL(`${basePublica.replace(/\/$/, '')}${valor}`);
  } catch {
    return null;
  }
  return null;
}

/** Hosts admitidos: los configurados + los públicos que ya usa el sistema de fotos. */
export function hostsAdmitidos(config: PdfExportConfig): string[] {
  const extra: string[] = [];
  for (const base of [getPublicAssetBaseUrl(), getApiPublicBaseUrl()]) {
    try {
      extra.push(new URL(base).hostname);
    } catch {
      /* base mal formada: se ignora */
    }
  }
  return [...new Set([...config.photoAllowedHosts, ...extra])];
}

@Injectable()
export class PdfPhotosService {
  private readonly log = new Logger(PdfPhotosService.name);

  constructor(
    private readonly photoService: OrgChartPhotoService,
    private readonly localPhotos: LocalProfilePhotosIndex,
  ) {}

  /**
   * @param personas  id + URL guardada de cada persona del documento (una vez cada una).
   */
  async obtener(
    personas: ReadonlyArray<{
      id: string;
      photoUrl: string | null;
      grande?: boolean;
    }>,
    /** Detiene la descarga (p. ej. el renderizador no está): no se piden más fotos. */
    detener?: AbortSignal,
  ): Promise<PdfFotosResultado> {
    const config = getPdfExportConfig();
    const hosts = hostsAdmitidos(config);
    const basePublica = getPublicAssetBaseUrl();
    const limite = Date.now() + config.photoTotalBudgetMs;
    const fotos = new Map<string, PdfFotoOriginal>();
    const omitidas: Partial<Record<PdfMotivoOmision, number>> = {};
    const omitir = (motivo: PdfMotivoOmision) =>
      (omitidas[motivo] = (omitidas[motivo] ?? 0) + 1);
    const variantesGoogle = { usadas: 0, fallidas: 0 };

    const cola = [...personas];
    const trabajador = async () => {
      for (let p = cola.shift(); p; p = cola.shift()) {
        if (detener?.aborted) return;
        const restante = limite - Date.now();
        if (restante <= 0) {
          omitir('tiempo-agotado');
          continue;
        }
        const r = await this.unaFoto(
          p,
          hosts,
          basePublica,
          config,
          Math.min(config.photoTimeoutMs, restante),
          variantesGoogle,
        );
        if ('motivo' in r) omitir(r.motivo);
        else fotos.set(p.id, r);
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(config.photoConcurrency, cola.length || 1) },
        trabajador,
      ),
    );

    this.log.log(
      `[PdfPhotos] solicitadas=${personas.length} incrustables=${fotos.size} omitidas=${JSON.stringify(omitidas)} ` +
        `variantesGoogle=${JSON.stringify(variantesGoogle)}`,
    );
    return { fotos, omitidas, variantesGoogle };
  }

  private async unaFoto(
    p: { id: string; photoUrl: string | null; grande?: boolean },
    hosts: string[],
    basePublica: string,
    config: PdfExportConfig,
    timeoutMs: number,
    variantes: { usadas: number; fallidas: number },
  ): Promise<PdfFotoOriginal | { motivo: PdfMotivoOmision }> {
    const url = urlEfectiva(p.photoUrl, basePublica);
    const autorizada =
      !url ||
      (['http:', 'https:'].includes(url.protocol) &&
        hostPermitido(url.hostname, hosts));

    let pendiente: Promise<{ bytes: Buffer; contentType: string } | null>;
    if (!autorizada) {
      // La URL guardada apunta fuera de la lista: no se le pide nada al
      // servicio (sus proveedores la descargarían). Solo la foto del disco.
      const local = this.localPhotos.get(p.id);
      if (!local) return { motivo: 'destino-no-autorizado' };
      pendiente = readFile(local.absolutePath).then((bytes) => ({
        bytes,
        contentType: local.contentType,
      }));
    } else {
      const delServicio = () =>
        this.photoService.getPhotoPayload(p.id).then(
          (payload) => ({
            bytes: payload.bytes,
            contentType: payload.contentType,
          }),
          (error: unknown) => {
            // NotFound = la persona no tiene foto en ningún proveedor.
            if (error instanceof NotFoundException) return null;
            throw error;
          },
        );
      // Mayor resolución (opcional): mismo recurso de Google, mismo host
      // autorizado. Ante cualquier fallo, la foto del sistema actual.
      const variante =
        config.photoGoogleVariants && url
          ? varianteGoogle(url, Boolean(p.grande))
          : null;
      pendiente = variante
        ? descargarVariante(variante, timeoutMs, config.photoMaxBytes)
            .catch(() => null)
            .then((v) => {
              if (v) {
                variantes.usadas += 1;
                return v;
              }
              variantes.fallidas += 1;
              return delServicio();
            })
        : delServicio();
    }

    let temporizador: NodeJS.Timeout | undefined;
    try {
      const tiempo = new Promise<'tiempo'>((resolve) => {
        temporizador = setTimeout(() => resolve('tiempo'), timeoutMs);
      });
      const resultado = await Promise.race([pendiente, tiempo]);
      if (resultado === 'tiempo') {
        pendiente.catch(() => undefined); // la descarga tardía se descarta sin ruido
        return { motivo: 'tiempo-agotado' };
      }
      if (!resultado || resultado.bytes.length === 0)
        return { motivo: 'sin-foto' };
      if (resultado.bytes.length > config.photoMaxBytes)
        return { motivo: 'demasiado-grande' };
      const tipo = tipoImagen(resultado.bytes);
      if (!tipo) return { motivo: 'formato-no-imagen' };
      return { bytes: resultado.bytes, contentType: tipo };
    } catch {
      return { motivo: 'error' };
    } finally {
      if (temporizador) clearTimeout(temporizador);
    }
  }
}
