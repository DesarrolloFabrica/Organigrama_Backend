/**
 * Configuración del renderizador PDF (todo por variables de entorno).
 *
 * El servicio NO recibe credenciales de base de datos, secretos JWT del
 * backend, tokens de Google Drive ni claves de cuentas de servicio. Solo:
 * cómo verificar quién lo llama (clave pública o JWKS de Google) y límites.
 *
 * | Variable                        | Defecto          | Uso |
 * |---------------------------------|------------------|-----|
 * | PORT                            | 8080             | Puerto HTTP (Cloud Run lo inyecta). |
 * | RENDER_AUTH_MODO                | google           | `google` (token de identidad de Google, Cloud Run) o `clave-local` (QA: JWT RS256 firmado con una clave local). |
 * | RENDER_AUTH_AUDIENCIA           | —                | `aud` exigida en el token (URL del servicio). Obligatoria. |
 * | RENDER_AUTH_INVOCADORES         | —                | Correos de las cuentas de servicio admitidas (coma). Obligatoria. |
 * | RENDER_AUTH_CLAVE_PUBLICA       | —                | (clave-local) ruta del PEM público. |
 * | RENDER_AUTH_JWKS_URL            | certs de Google  | (google) URL del JWKS. |
 * | PDF_CHROMIUM_PATH               | —                | Ejecutable de Chromium (imagen: /usr/bin/chromium-headless-shell). |
 * | PDF_CHROMIUM_NO_SANDBOX         | false            | `true` donde el sandbox no puede crear namespaces (contenedor). |
 * | RENDER_MAX_ACTIVOS              | 1                | Documentos a la vez por instancia; más → 429. |
 * | RENDER_TIMEOUT_MS               | 90000            | Tiempo máximo por documento (fotos + maquetación + PDF). |
 * | RENDER_MAX_BYTES                | 33554432         | Tamaño máximo de la solicitud completa (32 MiB). |
 * | RENDER_MAX_FOTOS                | 1500             | Fotos por solicitud. |
 * | RENDER_MAX_FOTO_BYTES           | 5242880          | Bytes por foto. |
 * | RENDER_MAX_FOTO_LADO            | 6000             | Lado máximo (px) leído en la cabecera de la imagen, antes de decodificar. |
 * | RENDER_MAX_FOTO_PIXELES         | 25000000         | Píxeles máximos por imagen (protección ante «bombas» de descompresión). |
 * | RENDER_MAX_PAGINAS              | 300              | Páginas máximas del documento. |
 * | RENDER_NAVEGADOR_INACTIVO_MS    | 120000           | Chromium se cierra tras este tiempo sin uso. |
 * | RENDER_NAVEGADOR_MAX_DOCUMENTOS | 25               | Chromium se reinicia tras N documentos. |
 */

function entero(nombre: string, defecto: number, min = 1): number {
  const crudo = process.env[nombre]?.trim();
  const valor = crudo ? Number.parseInt(crudo, 10) : Number.NaN;
  return Number.isFinite(valor) && valor >= min ? valor : defecto;
}

function booleano(nombre: string, defecto: boolean): boolean {
  const crudo = process.env[nombre]?.trim().toLowerCase();
  if (crudo === 'true' || crudo === '1') return true;
  if (crudo === 'false' || crudo === '0') return false;
  return defecto;
}

const lista = (nombre: string) =>
  (process.env[nombre] ?? '')
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);

export type ModoAutenticacion = 'google' | 'clave-local';

export type ConfigRenderizador = {
  puerto: number;
  auth: {
    modo: ModoAutenticacion;
    audiencia: string;
    invocadores: string[];
    clavePublicaRuta: string | null;
    jwksUrl: string;
  };
  chromiumPath: string | null;
  chromiumNoSandbox: boolean;
  maxActivos: number;
  timeoutMs: number;
  maxBytes: number;
  maxFotos: number;
  maxFotoBytes: number;
  maxFotoLado: number;
  maxFotoPixeles: number;
  maxPaginas: number;
  navegadorInactivoMs: number;
  navegadorMaxDocumentos: number;
};

export function leerConfig(): ConfigRenderizador {
  const modo = (process.env.RENDER_AUTH_MODO?.trim() || 'google') as ModoAutenticacion;
  if (modo !== 'google' && modo !== 'clave-local') {
    throw new Error(`RENDER_AUTH_MODO inválido: ${modo}`);
  }
  return {
    puerto: entero('PORT', 8080),
    auth: {
      modo,
      audiencia: process.env.RENDER_AUTH_AUDIENCIA?.trim() ?? '',
      invocadores: lista('RENDER_AUTH_INVOCADORES'),
      clavePublicaRuta: process.env.RENDER_AUTH_CLAVE_PUBLICA?.trim() || null,
      jwksUrl: process.env.RENDER_AUTH_JWKS_URL?.trim() || 'https://www.googleapis.com/oauth2/v3/certs',
    },
    chromiumPath: process.env.PDF_CHROMIUM_PATH?.trim() || null,
    chromiumNoSandbox: booleano('PDF_CHROMIUM_NO_SANDBOX', false),
    maxActivos: entero('RENDER_MAX_ACTIVOS', 1),
    timeoutMs: entero('RENDER_TIMEOUT_MS', 90_000, 5_000),
    maxBytes: entero('RENDER_MAX_BYTES', 30 * 1024 * 1024, 1024),
    maxFotos: entero('RENDER_MAX_FOTOS', 1500, 0),
    maxFotoBytes: entero('RENDER_MAX_FOTO_BYTES', 5 * 1024 * 1024, 1024),
    maxFotoLado: entero('RENDER_MAX_FOTO_LADO', 6000, 16),
    maxFotoPixeles: entero('RENDER_MAX_FOTO_PIXELES', 25_000_000, 256),
    maxPaginas: entero('RENDER_MAX_PAGINAS', 300),
    navegadorInactivoMs: entero('RENDER_NAVEGADOR_INACTIVO_MS', 120_000, 1_000),
    navegadorMaxDocumentos: entero('RENDER_NAVEGADOR_MAX_DOCUMENTOS', 25),
  };
}

/** Falla al arrancar si falta algo esencial (mejor no arrancar que aceptar a cualquiera). */
export function validarConfig(c: ConfigRenderizador): void {
  if (!c.auth.audiencia) throw new Error('Falta RENDER_AUTH_AUDIENCIA.');
  if (!c.auth.invocadores.length) throw new Error('Falta RENDER_AUTH_INVOCADORES.');
  if (c.auth.modo === 'clave-local' && !c.auth.clavePublicaRuta) {
    throw new Error('RENDER_AUTH_MODO=clave-local exige RENDER_AUTH_CLAVE_PUBLICA.');
  }
  // En Cloud Run (K_SERVICE definida) solo se aceptan tokens de Google: una
  // clave local mal configurada no puede abrir el servicio en producción.
  if (c.auth.modo === 'clave-local' && process.env.K_SERVICE) {
    throw new Error('RENDER_AUTH_MODO=clave-local no está permitido en Cloud Run.');
  }
}
