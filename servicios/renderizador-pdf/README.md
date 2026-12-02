# Renderizador PDF de Organigrama

Servicio interno e independiente. Recibe del backend el modelo del documento, ya autorizado y auditado, y devuelve el PDF.

- No tiene base de datos, credenciales, secretos, tokens de Drive ni almacenamiento.
- No conoce a los usuarios finales.
- El navegador del usuario nunca habla con él.

La arquitectura completa, el contrato, la identidad de servicio, la propuesta de Cloud Run y el procedimiento de despliegue están en [`docs/PDF-RENDERIZADOR-INDEPENDIENTE.md`](../../docs/PDF-RENDERIZADOR-INDEPENDIENTE.md).

## Qué hace (y qué no)

| Hace | No hace |
|---|---|
| Verificar la identidad del servicio que llama (JWT RS256 de Google o clave local en QA). | Consultar bases de datos, Orbit o Drive. |
| Validar el contrato `organigrama-pdf/1`: estructura, tipos, tamaños, lista blanca de iconos y colores. | Descargar recursos: no abre URLs; las fotos llegan como bytes. |
| Validar fotos: firma real, bytes y dimensiones leídas en la cabecera, antes de decodificarlas. | Guardar nada en disco: todo vive en memoria durante la solicitud. |
| Componer la plantilla, paginar, detectar desbordes y generar el PDF con Chromium. | Autorizar usuarios ni auditar (eso lo hace el backend, *fail-closed*). |
| Limitar la concurrencia, el tiempo, las páginas, las fotos y el tamaño; cancelar si el backend corta. | Registrar nombres, fotos o documentos en los logs. |

## Interfaz

| Método y ruta | Autenticación | Respuesta |
|---|---|---|
| `GET /salud` | ninguna (sondas) | `{estado, activos, navegadorAbierto, documentos}`, sin datos |
| `GET /v1/estado` | identidad del backend | `{estado, ocupado}`: comprobación previa del backend |
| `POST /v1/render` | identidad del backend | `application/pdf` o JSON `{codigo, mensaje, solicitud}` |

El formato de la solicitud se describe en [`src/contrato.ts`](src/contrato.ts) y en el documento de arquitectura (§Contrato).

## Variables de entorno

| Variable | Defecto | Uso |
|---|---|---|
| `PORT` | 8080 | Puerto HTTP (Cloud Run lo inyecta). |
| `RENDER_AUTH_MODO` | `google` | `google`: token de identidad de Google (Cloud Run). `clave-local`: JWT RS256 con clave pública local; prohibido si `K_SERVICE` existe, es decir, en Cloud Run. |
| `RENDER_AUTH_AUDIENCIA` | — (obligatoria) | Audiencia esperada: la URL del servicio en Cloud Run, o la de QA. |
| `RENDER_AUTH_INVOCADORES` | — (obligatoria) | Correos de las identidades admitidas, separados por comas: la cuenta de servicio del backend. |
| `RENDER_AUTH_CLAVE_PUBLICA` | — | PEM público (solo `clave-local`). |
| `RENDER_AUTH_JWKS_URL` | certificados de Google | JWKS para el modo `google`. |
| `PDF_CHROMIUM_PATH` | — | Ejecutable. En la imagen: `/usr/bin/chromium-headless-shell`; sin valor, Chrome local. |
| `PDF_CHROMIUM_NO_SANDBOX` | false | `true` en la imagen: gVisor no permite los namespaces del sandbox. |
| `RENDER_MAX_ACTIVOS` | 1 | Documentos a la vez por instancia. Si se supera, responde 429 `PDF_OCUPADO` de inmediato. |
| `RENDER_TIMEOUT_MS` | 90000 | Tiempo máximo del documento; al vencer, 504 `PDF_TIMEOUT` y un navegador nuevo. |
| `RENDER_MAX_BYTES` | 31457280 | Tamaño máximo de la solicitud (30 MiB: Cloud Run limita las solicitudes HTTP/1 a 32 MiB). |
| `RENDER_MAX_FOTOS` / `RENDER_MAX_FOTO_BYTES` | 1500 / 5 MB | Cantidad y peso por foto. |
| `RENDER_MAX_FOTO_LADO` / `RENDER_MAX_FOTO_PIXELES` | 6000 / 25 M | Dimensiones leídas en la cabecera, para evitar bombas de descompresión. |
| `RENDER_MAX_PAGINAS` | 300 | Si se supera, 422 `PDF_DEMASIADAS_PAGINAS`. |
| `RENDER_NAVEGADOR_INACTIVO_MS` / `RENDER_NAVEGADOR_MAX_DOCUMENTOS` | 120000 / 25 | Cierre por inactividad y reciclaje del navegador. |
| `RENDER_PERMITIR_DIAGNOSTICO` | false | Solo QA: detalle de avisos de maquetación en una cabecera. |

## Desarrollo y pruebas

```bash
cd servicios/renderizador-pdf
npm ci
npm test          # compila y ejecuta contrato, autenticación, HTML, servidor y aislamiento (Chrome local)
```

## Ejecución local en Docker (endurecida)

```powershell
# Desde la raíz del backend. Claves locales en C:\dev\Organigrama\_integracion\qa-pdf-servicio\claves (fuera de Git).
.\test\qa\pdf-export\iniciar-renderizador-qa.ps1 -Construir
```

El script publica el servicio solo en `127.0.0.1:3040` y aplica estas restricciones:

- `--read-only` con `/tmp` en `tmpfs noexec`;
- `--cap-drop ALL` y `no-new-privileges`;
- `--pids-limit 256`;
- 2 GiB sin *swap* y 2 CPU;
- usuario `node`.

## Seguridad: Chromium sin sandbox

Cloud Run (gVisor) no permite los namespaces del sandbox de Chromium; con sandbox, el navegador no arranca. Lo sustituyen varias capas, y ninguna depende solo de la red:

1. **Contenido controlado.** No se acepta HTML: solo el modelo validado.
   - Los textos van como JSON escapado para `<script>`, y la plantilla los inserta como texto.
   - Iconos y colores pasan por una lista blanca; los ids son numéricos.
2. **Contexto aislado por documento.**
   - Sin conexión (`offline`) y con toda petición abortada y contada.
   - CSP `default-src 'none'`, con `data:` solo para imágenes y fuentes.
   - Sin descargas ni *service workers*.
3. **Proceso y contenedor.**
   - Usuario sin privilegios, sin capacidades y sistema de archivos de solo lectura.
   - Sin credenciales: la cuenta de servicio del renderizador no tiene roles.
   - Límites de memoria, CPU, procesos y tiempo.
4. **Red, en Cloud Run.**
   - Ingreso solo interno, con autenticación IAM obligatoria.
   - Salida por VPC sin NAT ni rutas a Internet; ver el documento de arquitectura.

Las pruebas `test/aislamiento.test.ts` y `test/qa/pdf-export/probar-aislamiento-chromium.cjs` (dentro de la imagen) demuestran que el documento no alcanza estos destinos:

- el servidor de metadatos;
- loopback;
- Internet;
- `file://` (incluidos `/etc/passwd` y `/proc/self/environ`).
