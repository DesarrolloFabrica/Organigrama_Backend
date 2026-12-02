# Exportador PDF del organigrama

> **Fase 6 (2-dic-2026): el motor salió del backend.**
> - El PDF lo genera el **renderizador independiente** (`servicios/renderizador-pdf`).
> - El backend ya no contiene Chromium.
> - Arquitectura, contrato, identidad de servicio, Cloud Run, costos y despliegue: [`PDF-RENDERIZADOR-INDEPENDIENTE.md`](PDF-RENDERIZADOR-INDEPENDIENTE.md).
> - En este documento, las secciones §1 (diagrama), §3 (motor) y §10 (imagen) describen la fase 5. Datos, fotografías, seguridad del contenido, permiso, auditoría, frontend y diseño siguen vigentes.

> **Estado (1-dic-2026): implementado y probado solo en QA aislado.**
> - No está desplegado.
> - La migración 041 no se ha ejecutado en producción.
> - Nadie tiene el permiso `ORG_DIRECTORY_EXPORT_PDF` en producción.
> - Los textos explicativos son borradores sin aprobar.
> - Habilitarlo requiere autorización explícita (ver §11).

Tercer exportador, junto al Excel y al HTML. Genera un documento A4
horizontal con:
- portada (órbita de coordinaciones);
- índice con enlaces internos;
- página de la Dirección General de Operaciones;
- página de la Coordinación General;
- una sección por coordinación, con fotografías, iconos y colores oficiales;
- un anexo con las personas que no cuelgan de ninguna coordinación.

El diseño es el del prototipo aprobado (`_integracion/prototipo-pdf`, copia
congelada en `_integracion/prototipo-pdf-aprobado-20261201` con SHA256SUMS).

## 1. Arquitectura

```
GET /api/org-chart/export/pdf  (OrgChartController)
  └─ OrgChartDirectoryExportService.exportActivePdf
       └─ runAuditedExport  ── permiso ORG_DIRECTORY_EXPORT_PDF (BD, cada descarga)
            │                 auditoría SUCCESS fail-closed / DENIED / ERROR <código>
            └─ OrgChartPdfExportService.conTurno ── admisión: 1 en curso + 2 en cola, si no 503 PDF_BUSY
                 ├─ loadActiveDirectoryPeople    ← MISMA lectura que Excel/HTML (instantánea REPEATABLE READ)
                 └─ OrgChartPdfExportService.generar
                      ├─ construirEstructuraPdf       (función pura: datos → modelo del documento)
                      ├─ PdfRendererService.preparar  (Chromium disponible antes de pedir fotos)
                      ├─ PdfPhotosService.obtener     (sistema de fotos existente + controles)
                      ├─ PdfAssetsService.plantilla   (estilos, fuentes, iconos, scripts; en memoria)
                      ├─ construirHtmlPdf             (HTML autónomo, datos como JSON escapado)
                      └─ PdfRendererService.generar   (Chromium: optimiza fotos, maqueta, pagina, PDF)
```

Separación pedida (datos / plantillas / estilos / paginación / motor):

| Capa | Archivo(s) en `src/org-chart/pdf-export/` |
|---|---|
| Datos → estructura | `pdf-structure.builder.ts` (función pura), `pdf-document.model.ts` (contrato) |
| Identidad (nombres, iconos, colores, equipos) | `pdf-sections.config.ts` (reutiliza los emblemas y colores del HTML) |
| Textos explicativos | `pdf-texts.config.ts` (`aprobado: false` → sello «Borrador · por validar») |
| Plantilla: estilos | `plantilla/estilos/base.css`, `composiciones.css` |
| Plantilla: composición y paginación | `plantilla/js/utilidades.js`, `paginas.js`, `arranque.js` (portados del prototipo) |
| Recursos | `plantilla/fuentes/` (WOFF2 estáticos, OFL), `plantilla/iconos/` (WebP 288/144 px + siluetas) |
| HTML del documento | `pdf-html.builder.ts` |
| Fotografías | `pdf-photos.service.ts` |
| Motor | `pdf-renderer.service.ts`, `pdf-export.config.ts` |
| Orquestación | `org-chart-pdf-export.service.ts`, `org-chart-pdf-export.module.ts` |

La plantilla se copia a `dist/` como asset de Nest (`nest-cli.json`).
`scripts/pdf-export/generar-recursos-pdf.cjs` regenera los iconos a partir de
los emblemas oficiales y mide sus colores.

## 2. Datos: la misma fuente que el Excel y el HTML

No hay un tercer sistema de lectura. `buildPdfFile` usa
`loadActiveDirectoryPeople`, que es la misma función que el Excel y el HTML.
Eso implica:
- versión vigente;
- Planta de Orbit, overlays y excepciones jerárquicas;
- cargos con overrides;
- exclusión de docentes de planta y vacantes;
- una sola instantánea `REPEATABLE READ` de solo lectura.

Al generador llegan solo id, nombre, cargo, área y escuela; nunca cédula,
correos ni teléfonos. La única otra entrada es la URL de foto de esa misma
instantánea, que se usa para el control de destinos.

Reglas (documentadas en la cabecera de `pdf-structure.builder.ts` y probadas
en su *spec*):

1. **Dirección y coordinaciones.** Mismas reglas que las pestañas del Excel
   (`groupDirectoryByCoordination`): la cabeza de una coordinación es quien
   tiene jefe en la Dirección y un área distinta, y los miembros son todo su
   subárbol.
2. **Coordinación General.** Es la persona de la Dirección, distinta de la
   raíz, de la que cuelgan más cabezas de coordinación. Las demás personas de
   la Dirección aparecen como «directos de la Dirección».
3. **No elegibles.** El árbol de cada coordinación solo contiene personas
   elegibles. Quien cuelga de un no elegible (por ejemplo, de un docente) sube
   a la persona elegible más cercana.
4. **Varios jefes.**
   - Dentro de una coordinación, la persona aparece una sola vez.
   - Con jefes en dos coordinaciones aparece en ambas, como en el Excel.
5. **Indicadores sin duplicados.**
   - `personas` cuenta personas distintas de toda la estructura.
   - El staff son solo los directos sin equipo.
   - Los equipos con líder se cuentan en todos los niveles.
   - Los niveles son la profundidad del árbol.
   - En la Coordinación General, «Personas en coordinaciones» cuenta personas
     distintas: quien está en dos coordinaciones cuenta una vez.
   - El total del documento son las personas distintas.
6. **Anexo «Otras personas del organigrama».** Reúne a las personas activas
   que no quedan ni en la Dirección ni en ninguna coordinación (por ejemplo,
   bajo un jefe inactivo). El Excel las deja solo en «Base general».
7. **Áreas sin icono oficial.** Se muestran con monograma y color neutro;
   nada queda escrito a mano por persona ni por área.

Los nombres de equipo salen de los datos:
- la escuela del líder, cuando él la «abre»;
- si no, su cargo sin el «LÍDER DE»;
- si no, «Equipo de <nombre>».

## 3. Motor: Chromium mediante playwright-core

**Dependencia nueva:** `playwright-core@1.60.0`, versión fija.
- No tiene dependencias transitivas y pesa unos 12 MB en `node_modules`.
- No descarga navegadores: usa el Chromium del sistema (`PDF_CHROMIUM_PATH`).
  En Windows/desarrollo, sin esa variable, usa el Chrome instalado
  (`channel: 'chrome'`).

**Por qué Chromium.** Es el único motor que reproduce el diseño aprobado tal
cual: CSS moderno, rejillas, recortes, fuentes, paginación medida y enlaces
internos. La paginación se mide en el navegador con las mismas funciones del
prototipo.

**Ciclo de vida** (`pdf-renderer.service.ts`):
- Un navegador por proceso. Se lanza con la primera solicitud, no al arrancar
  la API, para no penalizar el arranque en frío.
- Un contexto aislado por documento, que se cierra siempre al terminar.
- El navegador se cierra tras `PDF_BROWSER_IDLE_MS` sin uso y se reinicia tras
  `PDF_BROWSER_MAX_RENDERS` documentos.
- Si un documento excede el tiempo máximo, el navegador se descarta.
  - La respuesta (503 `PDF_TIMEOUT`) sale al cumplirse el límite, medido en
    ~5,1–5,4 s con un límite de 5 s.
  - El cierre de ese navegador sigue en segundo plano. En Windows tarda
    8–13 s, y si pasa de 10 s queda una advertencia en el log.
- `onModuleDestroy` lo cierra al apagar la aplicación.
- **Admisión** (`conTurno`): se reserva el turno antes de leer la base. Con la
  cola llena, la respuesta es 503 `PDF_BUSY` inmediata (~60 ms), sin abrir
  conexiones a la base, sin descargar fotos y sin lanzar Chromium.
- Si Chromium no está disponible, `PDF_BROWSER_UNAVAILABLE` se detecta antes
  de descargar fotos (~1,4 s).

| Variable | Defecto | Uso |
|---|---|---|
| `PDF_CHROMIUM_PATH` | — | Ejecutable de Chromium (en la imagen: `/usr/bin/chromium-headless-shell`) |
| `PDF_CHROMIUM_NO_SANDBOX` | `false` | `true` en contenedores sin namespaces (Cloud Run); ver §5 |
| `PDF_RENDER_TIMEOUT_MS` | 90000 (mín. 5000) | Tiempo máximo de un documento |
| `PDF_MAX_CONCURRENT_RENDERS` | 1 | Documentos simultáneos por instancia |
| `PDF_MAX_QUEUE` | 2 | En espera; más → 503 `PDF_BUSY` |
| `PDF_BROWSER_IDLE_MS` | 120000 | Cierre por inactividad |
| `PDF_BROWSER_MAX_RENDERS` | 25 | Reinicio preventivo del navegador |
| `PDF_PHOTO_TIMEOUT_MS` | 4000 | Por fotografía |
| `PDF_PHOTO_TOTAL_BUDGET_MS` | 45000 | Para todas las fotografías |
| `PDF_PHOTO_MAX_BYTES` | 5242880 | Tamaño máximo de una foto original |
| `PDF_PHOTO_CONCURRENCY` | 4 | Fotos en paralelo |
| `PDF_PHOTO_ALLOWED_HOSTS` | `*.googleusercontent.com,storage.googleapis.com` | Destinos admitidos (más los hosts públicos ya configurados) |

Un valor inválido o por debajo del mínimo vuelve al defecto. Así una mala
configuración no rompe todas las exportaciones.

## 4. Fotografías

**Auditoría del mecanismo actual.** El mapa sirve las fotos con
`OrgChartPhotoService.getPhotoPayload`. Sus proveedores, en orden, son:
1. foto subida (`profile_photo_url`);
2. foto de Google persistida;
3. fotos manuales del disco, verificadas contra el inventario SHA256;
4. directorio de Google Workspace, con credenciales propias del proveedor.

Tiene caché y su propio límite de concurrencia. **No se modificó**: el PDF lo
reutiliza. El único cambio fue exportar el servicio desde
`OrgChartPhotosModule`.

**Controles que agrega el PDF** (`pdf-photos.service.ts`):

| Riesgo | Control |
|---|---|
| SSRF | Si la URL guardada apunta a un host que no está en la lista, **no se llama** al servicio (sus proveedores la descargarían). Solo se usa la foto manual del disco, si existe. Las URL `file:`, `javascript:` o `ftp:` no son interpretables y el propio sistema de fotos las descarta. |
| Foto lenta | `PDF_PHOTO_TIMEOUT_MS` por foto y `PDF_PHOTO_TOTAL_BUDGET_MS` para el total |
| Foto enorme | `PDF_PHOTO_MAX_BYTES` |
| No es imagen | Se valida la firma real (JPEG, PNG, WebP o GIF), no la cabecera |
| Imagen dañada | Chromium no la decodifica: se descarta (`danada`) |
| Inaccesible / 404 | `sin-foto` / `error` |
| Concurrencia | `PDF_PHOTO_CONCURRENCY` |
| Credenciales | La capa PDF no maneja ninguna; las del Workspace siguen en su proveedor |

Siempre hay respaldo: **iniciales** y, si no, silueta. El servicio nunca lanza
errores. Los registros solo cuentan motivos; nunca nombres ni URLs.

**Optimización.** Se hace dentro del mismo Chromium, en lotes de 16: cada foto
se redibuja en un canvas a JPEG de calidad 0,82, a 360 px (720 px para los
retratos grandes).

**Incrustación.** Las fotos van en el PDF como data URIs. El render no depende
de Internet:
- el contexto es `offline`;
- toda petición se aborta por `route`;
- la CSP no admite conexiones.

## 5. Seguridad

- **Permiso propio e independiente.** `ORG_DIRECTORY_EXPORT_PDF` se consulta
  en `core.person_permission` en cada descarga; los códigos del JWT no
  autorizan. Ni HTML/Excel, ni `ORG_ADMIN`, ni `ORG_READ_ALL` habilitan el
  PDF, y el PDF tampoco habilita los otros formatos.
- **Auditoría fail-closed.** El archivo solo se entrega si quedó registrado el
  evento SUCCESS. Las denegaciones y errores se registran con un código corto:
  `FORBIDDEN`, `PDF_BUSY`, `PDF_TIMEOUT`, `PDF_BROWSER_UNAVAILABLE`,
  `PDF_LAYOUT_FAILED`, `PDF_RENDER_FAILED`, `GENERATION_FAILED`.
- **Respuestas sin detalles internos.** El usuario recibe 503 con un mensaje y
  el código; la traza técnica va al log del servidor.
- **HTML del documento.** Los datos viajan como JSON dentro de
  `<script type="application/json">`, escapando `<`, U+2028 y U+2029. La
  plantilla además escapa cada texto. La CSP es `default-src 'none'`, solo con
  `data:` para imágenes y fuentes.
- **Chromium.** Sin red, sin descargas, sin service workers y con un contexto
  por documento.
  - `PDF_CHROMIUM_NO_SANDBOX=true` es necesario en Cloud Run, que no permite
    los namespaces del sandbox.
  - Es aceptable porque el contenido es propio (generado por el servidor y
    escapado) y la página no puede salir a la red.
  - En un equipo de desarrollo se deja el sandbox activo.

## 6. Permiso, endpoint, auditoría y migración

- **Endpoint:** `GET /api/org-chart/export/pdf` devuelve
  `application/pdf; attachment; filename="organigrama-AAAA-MM-DD.pdf"` con la
  fecha de Colombia y `Cache-Control: no-store`.
- **Permisos de la sesión:** `GET /api/org-chart/export/permissions` devuelve
  `{ html, xls, pdf }`.
- **Migración `migrations/041_org_chart_directory_export_audit_pdf.sql`:**
  admite `'pdf'` en `ck_org_chart_directory_export_audit_format`. Es
  idempotente, requiere la 040 e incluye la nota de reversión.
  - **Resultado en QA:**
    - antes, `'pdf'` era rechazado;
    - después, se acepta;
    - `'docx'` sigue rechazado;
    - las filas html/xls no cambian;
    - es idempotente.
  - **Sin la 041,** una descarga autorizada responde 503: el CHECK impide
    auditar el SUCCESS y nunca se entrega el archivo sin auditoría.
- **Script de concesión:** `npm run org:grant-directory-export -- correo
  --format=html|xls|pdf|both|all`.
  - `both` mantiene su significado histórico (HTML + Excel, **sin** PDF), de
    modo que nadie recibe el PDF sin pedirlo.
  - `pdf` concede solo el PDF.
  - `all` concede los tres.

## 7. Frontend

`OrgChartDirectoryExportBar` agrega el tercer botón, **Descargar PDF**, después
de Excel y HTML, con el mismo estilo (no se rediseñó la barra).
- Solo es visible con el permiso, según la sesión y los permisos vigentes que
  consulta al montar.
- Durante la generación muestra «Generando PDF…», usa `aria-busy` y deshabilita
  los tres botones.
- Una guardia síncrona impide que un doble clic dispare dos solicitudes.
- Mensajes:
  - 503 `PDF_BUSY` y `PDF_TIMEOUT` tienen su propio texto;
  - los demás 503 muestran un mensaje genérico;
  - un 403 muestra «Acceso denegado…» y retira el botón.
- La descarga es asíncrona y no bloquea la app.

Un backend sin PDF (como el actual de producción) no devuelve `pdf` en
`/export/permissions`; el frontend lo toma como `false` y no muestra el botón.

## 8. Peso del PDF

| | Prototipo | Implementación |
|---|---|---|
| Documento sintético de 17 páginas y 197 personas | ~9,2 MB | **~4,6 MB** |

Hallazgos de Chromium/Skia aplicados (detalle en la memoria del proyecto):
- **Fuentes.** Las variables se incrustaban como Type3; se cambiaron por
  fuentes estáticas, que se incrustan como TrueType/CIDFontType2 en
  subconjunto: 8 fuentes, ~33 KB.
- **Efectos que se rasterizan.** Las sombras difusas y los degradados con
  transparencia se reemplazaron por sombras nítidas y degradados opacos con
  `color-mix`.
- **Fondos.** Los `<pattern>` SVG se cambiaron por una retícula SVG en línea,
  y los anillos por un PNG dibujado en canvas y reutilizado (Chromium
  deduplica las imágenes idénticas).
- **Iconos** al tamaño de impresión: 288 px para las medallas grandes y 144 px
  para las pequeñas.
- **Recorte de las fotos.** El recorte redondeado con `overflow:hidden` genera
  una máscara por foto; `clip-path` en un contenedor interno la evita.
- **Fotos** a 360/720 px en JPEG de calidad 0,82.

Hoy el peso lo dominan las fotos: unas 178 imágenes JPEG suman ~1,5 MB.

## 9. Rendimiento y recursos (medidos)

**Local** (Windows, Chrome 158, 197 personas):
- sin servidor ni base: render de ~3 s y total de ~6–7 s;
- por HTTP con fotos: 10–12 s.

**Contenedor** (imagen local, Linux, 1 CPU, `chromium-headless-shell` 158):

| Memoria | 1.er PDF (lanza Chromium, fotos en frío) | Siguientes | 3 simultáneas | Pico de memoria |
|---|---|---|---|---|
| 512 MiB (el valor actual de Cloud Run) | **sin respuesta en 240 s** (thrashing; también se degrada la API) | — | — | al límite |
| 1 GiB | 42,8 s (fotos 30 s) | 10–12 s (fotos 3–4 s, render ~6 s) | 3 × 200 en 33,7 s (en cola) | ~980 MB: **al límite** |
| 2 GiB | 18,2 s (fotos 8 s) | ~10,4 s (fotos 3–4 s, render ~6,3 s) | 3 × 200 en 36,5 s (en cola) | **~950–960 MB** |

- **Consumo real.** Con 2 GiB, sin presión de memoria, la API más un documento
  en curso usan unos 950 MB. Con 1 GiB funciona, pero sin margen: la primera
  generación se alarga a 42 s.
  - **Recomendación:** 2 GiB y `PDF_MAX_CONCURRENT_RENDERS=1`.
- La API en reposo usa ~115–125 MB. Arranca en 4,5–7 s, igual que antes:
  Chromium no se lanza al arrancar.
- La CPU se mantiene cerca del 100 % de 1 vCPU durante la generación. En una
  instancia con una sola vCPU, el PDF compite con las demás solicitudes de la
  API durante ~10 s.
- Peso del PDF: 4,6 MB (17 páginas, 197 personas, 168–169 fotos).

Fuente: `node test/qa/pdf-export/medir-contenedor.cjs --memoria <512m|1g|2g>`
contra la base QA del host, con fotos del servidor sintético (el primer
documento de cada instancia descarga las fotos en frío).

## 10. Imagen Docker

**Cambios en `Dockerfile`** (etapa *runner*, solo en la rama; no se ha
construido para producción):
- `apk add chromium-headless-shell font-dejavu tini`;
- `PDF_CHROMIUM_PATH` y `PDF_CHROMIUM_NO_SANDBOX`;
- `ENTRYPOINT ["/sbin/tini","--"]`.

**Por qué `tini`.** Con Node como PID 1, cada cierre o reinicio de Chromium
dejaba 2 procesos zombi (medido). Además, SIGTERM no detenía el contenedor y
Docker lo mataba a los 15 s con código 137. Con `tini` quedan 0 zombis.

**Señales de playwright.** Además, Chromium se lanza con
`handleSIGTERM/SIGINT/SIGHUP: false`. El manejador de playwright solo cierra
los navegadores y, mientras existe, Node no termina con SIGTERM: con Chromium
abierto la API seguía viva hasta el SIGKILL. Con ambos arreglos el contenedor
se detiene en 1 s (código 143), aun con Chromium abierto.

**Tamaño:**

| Imagen | Comprimida | Capa del motor sin comprimir |
|---|---|---|
| Base actual (sin PDF) | ~100 MB | — |
| `chromium` completo de Alpine | ~479 MB | 912 MB |
| **`chromium-headless-shell` de Alpine (elegida)** | **~416 MB** | 793 MB |
| Alternativa medida: Debian slim + `chrome-headless-shell` de Playwright | (similar) | +571 MB, más una base más pesada y un cambio de musl a glibc |

El peso viene de dependencias obligatorias de los paquetes de Alpine:
Mesa/LLVM (182 MB), GTK4 y FFmpeg. No se pueden quitar sin romper el paquete.

## 11. Habilitación futura (NO autorizada todavía)

Orden propuesto, cada paso con aprobación explícita:

1. Aprobar los textos de `pdf-texts.config.ts` (o mantener el sello de
   borrador).
2. **Decidir el despliegue del motor** (ver §12, riesgo 1):
   - subir la memoria del servicio actual a ≥ 1 GiB (recomendado 2 GiB), o
   - separar el generador en un servicio propio.
3. Respaldo de Cloud SQL y luego aplicar la **migración 041** en producción.
4. Desplegar el backend con `scripts/release/desplegar-backend-produccion.ps1`
   (imagen con Chromium) y el frontend.
5. Conceder el permiso a las personas aprobadas:
   `npm run org:grant-directory-export -- correo --format=pdf --dry-run`,
   luego sin `--dry-run`.
6. Verificar la descarga y las filas de auditoría.

## 12. Riesgos, limitaciones y pendientes

1. **Memoria y CPU de Cloud Run.** El servicio actual tiene 512 MiB, 1 CPU y
   concurrencia 80. Con 512 MiB el PDF no termina y además degrada la API de
   toda la instancia. Opciones:
   - 2 GiB (mínimo 1 GiB) con `PDF_MAX_CONCURRENT_RENDERS=1`, revisando la
     concurrencia o subiendo a 2 vCPU;
   - un servicio dedicado al PDF, que aísla memoria, CPU e imagen de la API.
2. **Imagen.** Sube de ~100 MB a ~416 MB comprimida, lo que afecta el tiempo
   de descarga en arranques en frío.
3. **Primera descarga lenta.** Llega a ~40 s en frío (lanzar Chromium y bajar
   todas las fotos); las siguientes tardan ~10–12 s.
4. **Textos.** Todos están marcados como borrador.
5. **Fotos lentas.** Una foto que excede el tiempo sale con iniciales en esa
   descarga. Si el sistema de fotos la termina en segundo plano y la cachea,
   aparece en la siguiente.
6. **Sandbox.** Desactivado en contenedores (ver §5).
7. **Fuentes.** Se incrustan los subconjuntos latino y latino extendido. Un
   carácter fuera de ellos usa DejaVu como respaldo.
8. **Detalle previo, fuera del PDF.** En desarrollo local, `JwtModule` lee
   `AUTH_JWT_SECRET` antes de que `ConfigModule` cargue `.env`, así que firma
   con el secreto de desarrollo. En Cloud Run las variables existen desde el
   arranque, por lo que producción no se ve afectada.

## 13. Pruebas que ya fallaban en la base (ajenas al PDF)

La suite completa del backend (`npx jest`) termina con **17 pruebas fallidas
en 8 suites de MC1**. Las mismas 17 fallan en la base `4edf9e3` sin ningún
cambio de esta rama: se verificó en un worktree temporal de `4edf9e3` el
1-dic-2026, con el mismo resultado de 8 suites y 17 pruebas. Ya estaban
registradas desde `eb1669b`.

| Suite | Pruebas que fallan |
|---|---|
| `mc-catalog/mc-evaluation-context.spec.ts` | fingerprints publicados coinciden con configs actuales |
| `mc-catalog/mc-historical-evaluation-set-classifier.spec.ts` | clasifica STRONG con cadena única y universo de época · preserva qualification NULL · summary no implica writes; fingerprint ≠ hash moderno completo |
| `mc-catalog/mc-pa2.engine.spec.ts` | pa2-software-1.1.0: default Backend; métricas invariantes · reproduce distribución esperada MC1.1 y default FRONTEND |
| `mc-pipeline/experimental/deterministic-resolver/shadow/shadow-mode.spec.ts` | offline simulation matches hardened controls and does not call Gemini · two simulations are byte-equivalent |
| `mc-pipeline/preview/mc1-profile-preview.service.spec.ts` | never classifies PROFILE_AVAILABLE packs as PIPELINE_NOT_READY · selects latest valid pack by producedAt · selects single-field pack for snapshot 6 |
| `mc-pipeline/shadow-resolver/larger-validation.spec.ts` | inventory finds P1+P2 historical snapshots without Gemini |
| `mc-pipeline/shadow-resolver/shadow-resolver.spec.ts` | critical controls via runtime · wouldSkip is true only when RESOLVED and skip flag stays false |
| `mc-pipeline/shadow-resolver/skip-eligibility.spec.ts` | P2 ambiguous blocks P3 skip independently · competitor blocks skip · RESOLVED with strong competitor is NOT_SKIP_ELIGIBLE |

Resultado de esta rama (2-dic-2026, tras la corrección de identidad): 1702
pruebas OK, 17 fallidas (las de la tabla) y 29 omitidas, en 154 suites. Ninguna falla nueva. Todas las pruebas de los
exportadores pasan, las del PDF y las de HTML/Excel.

## 14. Validación con datos reales (2-dic-2026, copia local aislada)

**Mecanismo:** `scripts/pdf-export/copia-local-real/README.md`.
- Instantánea con `pg_dump` en una sesión de solo lectura forzada por el
  servidor, con evidencia de 0 xid.
- Copia en `127.0.0.1:5450`, con datos minimizados.
- Generación por el flujo funcional completo: permiso, lectura y auditoría,
  todo en la copia.
- El operador es una persona real con autorización registrada.
- **Producción no recibió ninguna escritura**, y la aplicación nunca tuvo sus
  credenciales.

**Resultados (versión 4, «periodo-agosto-2026»):**

| Indicador | Valor |
|---|---|
| Personas (PDF = Excel = HTML, misma instantánea) | **196 = 196 = 196** |
| Coordinaciones | 8 (todas en la portada y en el índice) |
| Equipos con líder | 8: Operación Académica 6 (5 escuelas más 1 subequipo), Fábrica 2 |
| Coordinación General | 1 responsable, equipo directo de 4, 190 personas en coordinaciones (suma 190: **sin duplicados**) |
| Anexo | 0 personas |
| Páginas | 16; 47 enlaces internos, 0 rotos |
| Fotos | 194 de 196 incrustadas. Falta la del Director (sin foto en ningún proveedor: aparece con iniciales) y una URL alojada en el frontend `run.app`, destino no autorizado, igual que en producción |
| Fotos manuales | Las 6, verificadas por SHA256 contra el inventario |
| Peso y tiempo | 3,4 MB, 12–17 s (fotos 6–13 s, render 1,8–2,7 s) |
| Restos de datos sintéticos | Ninguno |

**Corrección funcional aplicada: identidad de equipos.**
- **Antes:** el PDF nombraba los equipos por `core.school`. En Fábrica ese
  campo agrupa equipos («DATOS», «DESARROLLO»), y salían «Escuela de Datos»
  (sin icono) y «Escuela de Desarrollo».
- **Ahora:** usa las **mismas reglas que el frontend vigente**
  (`resolveCoordinationEmblem`, desplegado en 3e17843):
  - escuelas por id y cargo, como en la corrección CP-004;
  - equipos de Fábrica por persona.
  Ver `identidadDeLider` en `pdf-sections.config.ts`.
- **Resultado real:**
  - Operación Académica: Escuela de Bellas Artes, de Ingenierías, de Negocios
    (1079, cargo «Transformación Negocios»), de Transformación Empresarial y
    de Transversales;
  - Fábrica: Desarrollo y GIF.
- **Sin cambios:** los colores y el diseño son los aprobados.

**Hallazgos que no se corrigieron (requieren decisión).** Ver §15.

## 15. Mejoras propuestas (no aplicadas: pendientes de revisión)

1. **Calidad de fotos.** Las 237 fotos de Google están guardadas como
   miniaturas de 96 px (`=s96-c`). En tarjetas se ven aceptables; en los
   retratos grandes (Dirección, Coordinación General y responsables) se ven
   blandas.
   - **Propuesta:** solo para el PDF, pedir la variante `=s720-c` del mismo
     host permitido, con la de 96 px como respaldo.
   - **Costo:** más bytes por documento (~200 fotos de ~60 KB) y unos
     segundos más.
2. **Textos recortados.** Se detectaron 9 casos con datos reales:
   - 7 **cargos largos** cortados en dos líneas («Líder de innovación y
     transformación edu. esp. analítica de datos…», «Coordinador escuela
     transformación empresarial», «Profesional competencias lectura
     crítica»);
   - 2 **nombres de escuela** en la lista lateral de equipos («Escuela de
     Transforma…», «Escuela de Transversa…»).

   **Opciones:**
   - permitir 3 líneas o reducir un punto la letra de los cargos largos;
   - permitir 2 líneas en la lista lateral;
   - mostrar en la lista lateral un nombre corto («Transformación
     Empresarial»).
3. **Subequipo sin regla de identidad.** El subequipo de Negocios encabezado
   por la persona 1093 (cargo «LITE») se llama «Equipo de <nombre>». Confirmar
   el nombre o si debe mostrarse como subequipo.
4. **Textos explicativos.** Hay 3 borradores que contradicen los datos reales:
   Fábrica, Homologaciones y Operación Académica. Ver
   `docs/EXPORTADOR-PDF-TEXTOS.md`.
5. **Etiqueta «Fábrica · Analistas»** por `assignment_label`: hoy no aplica
   (solo existe en la versión 6, inactiva). Si llega a la versión vigente, el
   PDF necesitaría recibir las etiquetas de posición.
6. **Infraestructura.** Ver `docs/EXPORTADOR-PDF-INFRAESTRUCTURA.md`
   (recomendación: servicio de render separado).

## 16. Fase 5 (2-dic-2026): refinamiento con datos reales

### 16.1 Legibilidad sin recortes (regla general)

- **Sin recortes por CSS.** Se quitaron los `line-clamp` y `text-overflow:
  ellipsis` de la plantilla. Ningún nombre, cargo, equipo o descripción se
  oculta con «…».
- **Tarjetas** (`P.ajustarTextos`). Nombre y cargo se ajustan al alto
  reservado bajo la foto (`--alto-texto`) reduciendo la letra por pasos
  proporcionales, hasta los **mínimos legibles: nombre 7 pt y cargo 6 pt**.
  Si aun así no caben, la tarjeta crece (`tarjeta--extendida`):
  - en el flujo, crece su fila y la paginación medida pasa lo que no cabe a la
    página de continuación;
  - en las rejillas (Foco y Coordinación General), `P.reajustarRejillas`
    reserva más alto de texto y recalcula la rejilla, con fotos algo menores.
- **Otros textos:**
  - lista lateral de equipos: hasta 2 líneas, mín. 6 pt (después, más líneas);
  - lomos: 1 o 2 columnas, mín. 4,4 pt;
  - descripción: 3 líneas, mín. 7,6 pt;
  - pies y subtítulos de una línea: mín. 5 pt;
  - lista «Cargos del equipo» (Foco): se compacta y, si hace falta, el retrato
    se reduce manteniendo 4:5.
- **Control de calidad** (`P.detectarDesbordes`). Al terminar la maquetación
  revisa tres cosas: texto fuera de la caja que lo recorta (o de la página),
  texto de una línea que no cabe y texto que invade el pie. El resultado viaja
  como `avisosMaquetacion`: el log registra solo la cantidad y la herramienta
  de datos reales guarda el detalle en la carpeta protegida.
- **Prueba** `test/qa/pdf-export/probar-textos-extremos.cjs`:
  - con nombres, cargos y nombres de escuela extremos: 0 avisos y 19 páginas;
  - con un recorte reintroducido a propósito: el detector lo reporta.
- **Defecto previo corregido.** En la fase 4, la lista «Cargos del equipo» de
  Saber Pro invadía el pie de página.

### 16.2 Fotografías

**Origen de los 96 px.** El claim `picture` del ID token de Google Sign-In,
que `ProfilePhotoSync` guarda al iniciar sesión. Google lo entrega con el
sufijo `=s96-c`: la limitación es de la URL, no del almacenamiento ni del
procesamiento. La optimización del PDF nunca amplía (`escala = min(1, …)`).

**Mayor resolución.** La misma URL acepta otros sufijos de tamaño (`=s256-c`,
`=s512-c`, `=s0` para el original):
- mismo host ya autorizado, sin credenciales;
- originales de 375 a 3072 px en la muestra;
- **ojo**: si el original es menor que el tamaño pedido, Google lo amplía.

**Opción implementada, desactivada por defecto** (`PDF_PHOTO_GOOGLE_VARIANTES`):
- **Qué pide:** `=s256-c` para tarjetas y `=s0` (original, reducido a 720 px)
  para retratos destacados.
- **Restricciones:** sin redirecciones, mismo host, tope de bytes y firma de
  imagen.
- **Respaldo:** la foto actual ante cualquier fallo.
- **Lo que no cambia:** las URL guardadas, el sistema de fotos y el frontend.

**Prueba con el documento real:** 188 de 188 variantes obtenidas.

| | Fotos actuales | Variantes |
|---|---|---|
| Peso del PDF | 3,53 MB | 5,32 MB |
| Tiempo total | ~4–5 s | ~18 s (las variantes no usan la caché del sistema de fotos) |

**Fotos manuales:** las 6 están entre las 194 personas con foto.
- 601 y 1080 tienen URL relativa `/public/profile-photos`.
- 1118, 1129, 1141 y 1154 no tienen URL.
- Todas las sirve el índice verificado por SHA256.

**Sin foto:**
- **Director (1144).** Su URL guardada apunta a un recurso estático del
  **frontend** (`organigrama-frontend-…run.app/img/…`), que no está en la lista
  de destinos permitidos. El mapa sí la muestra, porque el proveedor de fotos
  subidas la descarga sin esa lista.
- **Persona 1893.** Nunca inició sesión: no tiene foto en ningún proveedor.

**Retratos destacados sin foto.** Ahora muestran el emblema de su sección como
marca de agua, las iniciales y «Fotografía no disponible». No se genera
ninguna imagen de la persona.

**Alternativas para el Director (no aplicadas; requieren autorización):**
1. **Recomendada:** registrar su foto como **foto manual**, en el bucket
   privado con inventario SHA256 (`docs/FOTOS-MANUALES.md` §7).
2. Que la persona la suba desde su perfil.
3. Agregar **solo** el host exacto del frontend a `PDF_PHOTO_ALLOWED_HOSTS`.
   No es recomendable: la compilación del frontend no es un repositorio de
   fotos, y el PDF dependería de sus despliegues.

### 16.3 Vista de lectura

La herramienta genera, junto a cada PDF, `….vista.html`: el mismo documento
con la experiencia aprobada en el prototipo.
- Páginas al 96 % del ancho, con escala por `zoom` (proporción A4 intacta).
- Scroll vertical.
- Sin cabecera ni barras.
- Índice funcional.
- Al imprimir vuelve a escala 1.

Es una vista de revisión: no forma parte del producto.

## 17. Fase 7.1 (2-dic-2026): agrupación funcional en Fábrica

Implementada solo en local, con la copia protegida de datos reales.

### 17.1 Diagnóstico

**El problema está en la construcción del modelo del PDF, no en los datos ni solo en el dibujo.**

- Cada equipo se armaba con los subordinados directos de un líder y tomaba un único nombre.
- En Fábrica, ese nombre venía de una regla del frontend que identifica a dos líderes **por su nombre de persona** y les asigna un emblema:
  - «Fábrica · Desarrollo» y «Fábrica · GIF»;
  - `coordinationEmblems.ts`, copiada en `pdf-sections.config.ts`.
- Así, todo el equipo recibía la etiqueta de la función de su líder.

En cambio, la base de datos **sí tiene una agrupación funcional explícita.** El catálogo `core.school`, con agrupadores por área, define 6 agrupadores en «FABRICA Y DESARROLLO»:

| id | Agrupador |
|---|---|
| 1 | DESARROLLO |
| 2 | CREACION DE CONTENIDOS ACADEMICOS |
| 3 | DISEÑADORES DE CONTENIDO (ANALISTAS) |
| 4 | PRODUCCION AUDIOVISUAL DE CONTENIDO (EDITORES Y PRESENTADORAS) |
| 82 | DATOS |
| 83 | MARKETING |

**«Desarrollo» y «GIF» no son equipos oficiales:**

- «Desarrollo» coincide con el agrupador 1 y con el cargo del líder («LIDER DE DESARROLLO»).
- «GIF» no corresponde a nada del líder: su cargo es «LIDER DE CONTENIDOS ACADEMICOS» y su agrupador es «DATOS». Los cargos «GIF …» son de 5 colaboradores del agrupador 2.

**Otros exportadores y el mapa.**

- El HTML agrupa por coordinación y jerarquía, sin etiquetas de equipo.
- El Excel muestra `core.school` por persona en la columna «Escuela», coherente con la nueva clasificación.
- El mapa del frontend usa los mismos emblemas por persona en los nodos de los dos líderes. Esto queda fuera del alcance de esta fase.
- La regla del frontend por `assignment_label` («Analistas de diseño», «Presentador de contenido»…) no tiene etiquetas activas en la versión vigente.
- No hay códigos (`core.role.code` y `core.school.code` vacíos) ni `category`.

### 17.2 Regla implementada (`pdf-functional-groups.config.ts`)

- **Jerarquía intacta.** Cada líder sigue a cargo de las mismas personas: no hay líderes, sub-equipos ni relaciones nuevas.
- **Agrupación funcional:** una partición de los miembros de cada equipo. Fuentes, en orden de prioridad:
  1. **Agrupador `core.school.id`** de la persona, con su nombre oficial de la base.
  2. **Id de cargo** `core.role.id`, solo si la versión no cambió el cargo, porque los overrides solo exponen el nombre. Se usa para clasificar a quien no tiene agrupador y para detectar contradicciones.
  3. **Sin fuente fiable** → grupo «Por clasificar», por ejemplo un cargo nuevo.
  4. **Fuentes contradictorias** → grupo «Clasificación por confirmar».
- **Sin ids ni nombres de personas.** Una persona nueva en un agrupador o cargo conocido se clasifica sola.
- **Nombres visibles:** los oficiales de la base, en tipo título.
  - Una lista ortográfica explícita (`PDF_ORTOGRAFIA_AGRUPADORES`) restituye las tildes que la base no guarda, sin cambiar ninguna denominación.
  - Las denominaciones visuales cortas se configuran aparte desde la fase 7.2 (§18).
- **Cuándo se aplica:** solo en las coordinaciones configuradas (hoy, Fábrica), y solo a equipos con 2 o más grupos y al menos una función reconocida. Un equipo de una sola función se presenta como antes.
- **Nombre del equipo agrupado:** al dejar de ser una sola función, el equipo se llama «Equipo de &lt;nombre&gt;», el mismo formato de la regla 8. Conserva el icono del aplicativo.
- **Contrato con el renderizador:** `organigrama-pdf/1` admite el campo opcional `grupos` (extensión compatible). El renderizador exige una partición exacta: nadie falta, nadie se repite, nadie ajeno y ningún grupo vacío.
- **Diseño:**
  - el líder abre el equipo una vez (bloque oscuro con «Líder»);
  - cada grupo es un bloque del mismo color, con título claro, filete lateral y la etiqueta «Grupo funcional», sin emblema propio;
  - «Pendiente de clasificación» sale en ámbar y con trazo discontinuo;
  - la leyenda lateral muestra los grupos bajo su equipo, con su número de personas y su página;
  - la paginación y la continuación son las existentes.

### 17.3 Resultado con datos reales (versión 4)

**Equipo de Johan** (12 personas: el líder y 11):

| Grupo | Personas | Cargos |
|---|---|---|
| Desarrollo (agrupador 1) | 5 | fullstack ×2, IA ×1, QA y automatización ×2 |
| Producción Audiovisual de Contenido (Editores y Presentadoras) (agrupador 4) | 6 | editor de videos ×3, realizador audiovisual ×2, presentador de contenido ×1 |

**Equipo de Sara** (28 personas: la líder y 27):

| Grupo | Personas | Cargos |
|---|---|---|
| Diseñadores de Contenido (Analistas) (agrupador 3) | 21 | analista de diseño ×18, diseñador UX/UI ×3 |
| Creación de Contenidos Académicos (agrupador 2) | 5 | GIF humanidades y transversales, matemáticas, multimedia, negocios y administración, publicidad |
| Clasificación por confirmar | 1 | analista de diseño con agrupador «Producción audiovisual» |

**Comparación con la propuesta inicial:**

- «Desarrollo» coincide.
- «Edición de video», «Realización audiovisual» y «Presentación de contenido» forman en la base un solo agrupador oficial (6 personas).
- «Análisis de diseño» y «Diseño UX» forman el agrupador oficial «Diseñadores de contenido» (21).
- «GIF» corresponde al agrupador «Creación de contenidos académicos» (5).

Subdividir los agrupadores oficiales por cargo es una alternativa que requiere decisión (§17.5).

**Validaciones del documento:**

- 196 personas, igual en PDF, Excel y HTML, misma versión.
- Las mismas 41 personas en Fábrica; indicadores sin cambios (41, 2 equipos con líder, 3 niveles).
- Partición exacta: 11/11 y 27/27.
- 0 avisos de maquetación y 0 peticiones bloqueadas.
- 195 fotografías con la misma calidad (205 JPEG, 2,48 MB, igual que en la fase 6).
- 17 páginas: Fábrica pasa de 2 a 3.
- 52 enlaces internos y 52 destinos (los 5 nuevos son de la leyenda de grupos).
- **Las demás secciones tienen el DOM maquetado idéntico al de la fase 6.**

### 17.4 Otras coordinaciones (diagnóstico, sin cambios)

- **Operación Académica:**
  - cada escuela coincide con su agrupador;
  - en Transversales, 3 de 15 miembros no tienen agrupador. Es un hueco de datos, no una etiqueta errónea.
- **Prácticas** (30 personas, 5 cargos), **Proyección Social** (11, 6), **Saber Pro** (10, 10) y **Especializaciones** (12, 4):
  - son equipos directos sin agrupadores funcionales en la base, salvo Especializaciones, que tiene un solo agrupador;
  - se presentan como «Equipo directo» con su lista de cargos, sin una etiqueta de función que los mezcle;
  - si se quisiera agruparlos por actividad, la única fuente hoy sería el cargo.
- **Homologaciones** (agrupador SERVICIO) y **B2B** (un solo cargo): coherentes.
- **Mapa del frontend:** los mismos emblemas por persona («Fábrica · Desarrollo», «Fábrica · GIF») etiquetan los nodos de los dos líderes. Conviene revisarlos con el mismo criterio.

### 17.5 Pendiente de confirmación institucional

1. **La persona del grupo «Clasificación por confirmar».**
   - Cargo «ANALISTA DE DISEÑO» y agrupador «PRODUCCION AUDIOVISUAL…», bajo la líder de Contenidos Académicos.
   - ¿Qué función desempeña? Se corrige en la base, en el agrupador o en el cargo, no en el código.
2. **Granularidad:** agrupadores oficiales (implementado) o subdivisión por cargo según la propuesta inicial. La segunda requiere aprobar las denominaciones nuevas.
3. **Denominaciones visibles.**
   - Nombres oficiales largos («… (Editores y Presentadoras)», «… (Analistas)») o una denominación visual corta. **Resuelto en la fase 7.2 (§18).**
   - Tildes restituidas por la lista ortográfica.
4. **Nombre del equipo:** «Equipo de Johan» y «Equipo de Sara». Sus iconos siguen siendo los del aplicativo (Desarrollo y GIF).
5. **Mapa del frontend:** los emblemas por persona (§17.4).

## 18. Fase 7.2 (2-dic-2026): refinamiento visual de las agrupaciones de Fábrica

Implementada solo en local, con la copia protegida de datos reales.

### 18.1 Qué se conserva

La clasificación de la fase 7.1 no cambia (§17.2):

- agrupador oficial `core.school`, luego id de cargo, luego «por confirmar» o «por clasificar»;
- detección de contradicciones;
- tratamiento de cargos nuevos;
- jerarquía intacta y ninguna regla por nombre o id de persona.

Con los datos reales, los grupos y sus integrantes son exactamente los de la fase 7.1.

### 18.2 Denominaciones visuales (`pdf-functional-presentation.config.ts`)

Solo presentación, por id de agrupador. El nombre oficial sigue en el modelo (`PdfGrupoFuncional.nombre`) y la denominación corta viaja aparte (`nombreVisible`):

| Agrupador (`core.school.id`) | Nombre oficial (modelo) | Denominación visual |
|---|---|---|
| 1 | Desarrollo | Desarrollo |
| 4 | Producción Audiovisual de Contenido (Editores y Presentadoras) | Producción Audiovisual |
| 3 | Diseñadores de Contenido (Analistas) | Diseño de Contenido |
| 2 | Creación de Contenidos Académicos | Contenidos Académicos |
| — | Clasificación por confirmar | Clasificación por confirmar |

### 18.3 Subdivisiones visuales por cargo

- **Qué son.** Dentro de cada agrupación oficial, las personas con cargos afines aparecen juntas bajo un subtítulo discreto con su número de personas. Ejemplo: «Desarrollo fullstack · 2».
- **Fuente.** El id del cargo (`core.role.id`), configurado por subdivisión.
- **Cargo no configurado.** Un cargo que no está en ninguna subdivisión (p. ej. uno nuevo) forma la suya con su **nombre oficial**, después de las configuradas. No requiere cambiar el código y no inventa etiquetas.
- **Qué no son.** No son equipos, niveles ni unidades oficiales:
  - no tienen líder ni emblema;
  - no cuentan en los indicadores («Equipos con líder» sigue en 2);
  - no cambian la jerarquía.
- **Grupos pendientes.** «Clasificación por confirmar» y «Por clasificar» no se subdividen; cada tarjeta muestra su cargo oficial.
- **Cargo efectivo.** La subdivisión usa el id del cargo que muestra la tarjeta, función `idCargoEfectivo` del exportador:
  - sin override, el id base;
  - con override de cargo (los overrides se resuelven por nombre), el id del catálogo con ese nombre, solo si el nombre es único en `core.role`.
  - El catálogo nombre → id lo entrega `getRoleNameOverridesForVersion`, del catálogo que ya leía: sin consultas nuevas, sin cambios para el Excel ni el HTML.
  - Sin esto, la persona con override «DESARROLLADOR QA AUTOMATIZACIONES» habría quedado fuera de «Desarrollo QA y automatizaciones».

| Agrupación | Subdivisión | Ids de cargo |
|---|---|---|
| Desarrollo | Desarrollo fullstack | 1 |
| | Desarrollo de inteligencia artificial | 46 |
| | Desarrollo QA y automatizaciones | 214, 45 |
| Producción Audiovisual | Edición de video | 217 |
| | Realización audiovisual | 76 |
| | Presentación de contenido | 27, 73 |
| Diseño de Contenido | Analistas de diseño | 17 |
| | Diseñadores UX/UI | 44 |
| Contenidos Académicos | Perfiles GIF | 69, 71, 72, 74, 215 |

### 18.4 Diseño

- **Subtítulo de subdivisión.**
  - Texto pequeño del color del equipo, con su número de personas y un filete inferior.
  - Las tarjetas de la subdivisión van seguidas debajo.
  - Reserva 2 líneas para que las tarjetas de un bloque queden alineadas.
  - Si una subdivisión continúa en la fila siguiente, el subtítulo se repite.
  - Mismas tarjetas, fotografías y estilos; sin iconos nuevos.
- **Responsables con agrupaciones** («Equipo de Johan», «Equipo de Sara»: identificaciones descriptivas, no denominaciones oficiales).
  - La ficha del equipo ya no lleva el emblema.
  - La ficha muestra «Agrupaciones funcionales» y la lista de lo que dirige el responsable, con el número de personas de cada grupo.
  - El emblema del aplicativo (Desarrollo y GIF) se conserva **sobre la fotografía del responsable**, como su identidad, y no identifica a los grupos.
  - El bloque del líder se estira al alto de su fila.
- **Caso por confirmar:** aviso discreto.
  - Mismo bloque que un grupo funcional, con filete y etiqueta «Pendiente» en ámbar.
  - Sin trazo discontinuo ni fondo de alerta.
- **Leyenda lateral:** las denominaciones cortas.
- **Contrato `organigrama-pdf/1`:** campos opcionales `nombreVisible` y `subgrupos` (extensión compatible). El renderizador exige que las subdivisiones sean una partición exacta y ordenada de los ids de su grupo.

### 18.5 Resultado con datos reales (versión 4)

**Equipo de Johan** (12 personas: el líder y 11):

| Agrupación | Personas | Subdivisión | Personas | Cargos oficiales |
|---|---|---|---|---|
| Desarrollo | 5 | Desarrollo fullstack | 2 | Desarrollador fullstack ×2 |
| | | Desarrollo de inteligencia artificial | 1 | Desarrollador IA |
| | | Desarrollo QA y automatizaciones | 2 | Desarrollador QA automatizacion, Desarrollador QA automatizaciones |
| Producción Audiovisual | 6 | Edición de video | 3 | Editor de videos ×3 |
| | | Realización audiovisual | 2 | Realizador audiovisual ×2 |
| | | Presentación de contenido | 1 | Presentador de contenido |

**Equipo de Sara** (28 personas: la líder y 27):

| Agrupación | Personas | Subdivisión | Personas | Cargos oficiales |
|---|---|---|---|---|
| Diseño de Contenido | 21 | Analistas de diseño | 18 | Analista de diseño ×18 |
| | | Diseñadores UX/UI | 3 | Diseñador UX/UI ×3 |
| Contenidos Académicos | 5 | Perfiles GIF | 5 | GIF humanidades y transversales, matemáticas, multimedia, negocios y administración, publicidad |
| Clasificación por confirmar | 1 | — | — | Analista de diseño |

**Validaciones del documento:**

- 196 personas; las mismas 41 en Fábrica.
- Indicadores sin cambios: 41, 2 equipos con líder, 0 equipo directo, 3 niveles.
- Líderes conservados.
- Partición exacta: 11/11 y 27/27, 0 duplicados.
- 17 páginas (Fábrica, 3) y 5,42 MB.
- 0 avisos de maquetación y 0 peticiones bloqueadas.
- Fotografías iguales a la fase 7.1: 205 JPEG de 720 px, 2,48 MB.
- 52 enlaces internos y 52 destinos.
- Las demás secciones tienen el DOM maquetado idéntico al de la fase 7.1.
- Pruebas:
  - backend: 1.757 pruebas OK; fallan las mismas 17 de MC1 de §13;
  - renderizador: 48/48;
  - HTTP con regresión de Excel y HTML: 14/14;
  - textos extremos: OK;
  - documento sintético: 19 páginas, 0 avisos.

### 18.6 Inconsistencia de datos pendiente (no se corrige aquí)

- **Caso.** Una persona del equipo de la líder de Contenidos Académicos tiene el cargo «ANALISTA DE DISEÑO» (que corresponde a «Diseñadores de contenido») y el agrupador «PRODUCCION AUDIOVISUAL DE CONTENIDO…».
- **En el documento.** Sigue en «Clasificación por confirmar», sin cambios en su cargo, su agrupador ni sus relaciones.
- **Resolución.** Cuando se confirme institucionalmente su función, se corrige **en la fuente de datos**: su agrupador `core.school` o su cargo. El PDF la clasificará solo, sin cambiar el código.
