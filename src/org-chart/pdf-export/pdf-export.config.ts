/**
 * Configuración del exportador PDF del organigrama activo.
 *
 * Todos los límites se pueden ajustar por variables de entorno sin tocar el
 * código. El documento lo genera el RENDERIZADOR INDEPENDIENTE
 * (servicios/renderizador-pdf): el backend no contiene Chromium. Aquí quedan
 * la admisión (una exportación a la vez por instancia y una cola corta), las
 * fotografías y la conexión con el renderizador.
 *
 * | Variable                         | Defecto | Uso                                             |
 * |----------------------------------|---------|-------------------------------------------------|
 * | PDF_RENDER_URL                   | —       | URL base del renderizador (Cloud Run interno o http://127.0.0.1:3040 en QA). Sin valor, el PDF responde 503 PDF_RENDER_NOT_CONFIGURED; el resto de la aplicación no se ve afectado. |
 * | PDF_RENDER_AUTH                  | metadata | `metadata`: token de identidad de Google de la cuenta de servicio (Cloud Run). `clave-local`: JWT RS256 con clave privada local (solo desarrollo/QA). |
 * | PDF_RENDER_AUDIENCIA             | = URL   | Audiencia del token (la URL del servicio renderizador en Cloud Run). |
 * | PDF_RENDER_CLAVE_PRIVADA         | —       | Ruta del PEM privado (solo `clave-local`; nunca en Git). |
 * | PDF_RENDER_INVOCADOR             | —       | Identidad que declara el token local (solo `clave-local`). |
 * | PDF_RENDER_TIMEOUT_MS            | 120000  | Tiempo máximo de la llamada (envío + render + recepción). Mayor que RENDER_TIMEOUT_MS del renderizador. |
 * | PDF_RENDER_MAX_BYTES             | 31457280 | Tamaño máximo de la solicitud (modelo + fotos, 30 MiB; Cloud Run limita HTTP/1 a 32 MiB). Igual o menor que RENDER_MAX_BYTES del renderizador. |
 * | PDF_RENDER_MAX_RESPUESTA_BYTES   | 52428800 | Tamaño máximo aceptado del PDF (50 MiB). |
 * | PDF_RENDER_DIAGNOSTICO           | false   | Solo QA: pide el detalle de avisos de maquetación (contiene textos; no se registra). |
 * | PDF_MAX_CONCURRENT_RENDERS       | 1       | Exportaciones PDF a la vez por instancia del backend. |
 * | PDF_MAX_QUEUE                    | 2       | Solicitudes en espera; más allá → 503 PDF_BUSY. |
 * | PDF_PHOTO_TIMEOUT_MS             | 4000    | Tiempo máximo por fotografía.                   |
 * | PDF_PHOTO_TOTAL_BUDGET_MS        | 45000   | Tiempo máximo para todas las fotografías.       |
 * | PDF_PHOTO_MAX_BYTES              | 5242880 | Tamaño máximo de una fotografía original (5 MB).|
 * | PDF_PHOTO_CONCURRENCY            | 4       | Fotografías obtenidas en paralelo.              |
 * | PDF_PHOTO_ALLOWED_HOSTS          | ver abajo | Dominios de origen admitidos (lista con comas; `*.dominio` admite subdominios). |
 * | PDF_PHOTO_GOOGLE_VARIANTES       | false   | Fotos de Google en mayor resolución SOLO para el PDF: `=s256-c` en tarjetas y el original (`=s0`) en retratos destacados, del mismo recurso y host. Si falla, la foto actual. |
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

/**
 * Orígenes de fotografía admitidos por defecto: fotos de Google (perfil y
 * Workspace) y Cloud Storage. A estos se suman, en tiempo de ejecución, el
 * host de PUBLIC_ASSET_BASE_URL / FRONTEND_PUBLIC_BASE_URL y el de
 * API_PUBLIC_BASE_URL, que son los que ya usa el sistema de fotos para las
 * rutas relativas (ver photo.config.ts). Las fotos del disco local (manuales)
 * no salen por la red y no dependen de esta lista.
 */
export const PDF_PHOTO_DEFAULT_ALLOWED_HOSTS = [
  '*.googleusercontent.com',
  'storage.googleapis.com',
];

export type PdfExportConfig = {
  renderUrl: string | null;
  renderAuth: 'metadata' | 'clave-local';
  renderAudiencia: string;
  renderClavePrivada: string | null;
  renderInvocador: string | null;
  renderTimeoutMs: number;
  renderMaxBytes: number;
  renderMaxRespuestaBytes: number;
  renderDiagnostico: boolean;
  maxConcurrentRenders: number;
  maxQueue: number;
  photoTimeoutMs: number;
  photoTotalBudgetMs: number;
  photoMaxBytes: number;
  photoConcurrency: number;
  photoAllowedHosts: string[];
  /** Variantes de mayor resolución de las fotos de Google (ver tabla). */
  photoGoogleVariants: boolean;
};

export function getPdfExportConfig(): PdfExportConfig {
  const hosts = (process.env.PDF_PHOTO_ALLOWED_HOSTS ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  const renderUrl = process.env.PDF_RENDER_URL?.trim() || null;
  return {
    renderUrl,
    renderAuth:
      process.env.PDF_RENDER_AUTH?.trim() === 'clave-local'
        ? 'clave-local'
        : 'metadata',
    renderAudiencia:
      process.env.PDF_RENDER_AUDIENCIA?.trim() || (renderUrl ?? ''),
    renderClavePrivada: process.env.PDF_RENDER_CLAVE_PRIVADA?.trim() || null,
    renderInvocador: process.env.PDF_RENDER_INVOCADOR?.trim() || null,
    renderTimeoutMs: entero('PDF_RENDER_TIMEOUT_MS', 120_000, 5_000),
    renderMaxBytes: entero('PDF_RENDER_MAX_BYTES', 30 * 1024 * 1024, 1_048_576),
    renderMaxRespuestaBytes: entero(
      'PDF_RENDER_MAX_RESPUESTA_BYTES',
      50 * 1024 * 1024,
      1_048_576,
    ),
    renderDiagnostico: booleano('PDF_RENDER_DIAGNOSTICO', false),
    maxConcurrentRenders: entero('PDF_MAX_CONCURRENT_RENDERS', 1),
    maxQueue: entero('PDF_MAX_QUEUE', 2, 0),
    photoTimeoutMs: entero('PDF_PHOTO_TIMEOUT_MS', 4_000, 100),
    photoTotalBudgetMs: entero('PDF_PHOTO_TOTAL_BUDGET_MS', 45_000, 1_000),
    photoMaxBytes: entero('PDF_PHOTO_MAX_BYTES', 5 * 1024 * 1024, 1_024),
    photoConcurrency: entero('PDF_PHOTO_CONCURRENCY', 4),
    photoAllowedHosts: hosts.length
      ? hosts
      : [...PDF_PHOTO_DEFAULT_ALLOWED_HOSTS],
    photoGoogleVariants: booleano('PDF_PHOTO_GOOGLE_VARIANTES', false),
  };
}
