# Exportador PDF · Renderizador independiente (fase 6)

> **Estado (2-dic-2026): implementado y probado solo en local y QA.**
> - No hay nada desplegado.
> - No se creó ningún recurso en Google Cloud, cuenta de servicio ni permiso.
> - La migración 041 no se ha ejecutado en producción.
> - Los pasos que requieren autorización están marcados con **[A]** (§12).

| Rama | Commit base |
|---|---|
| Backend: `feat/pdf-renderizador-independiente-20261202` | `f1db494` (fase 5) |
| Frontend: sin cambios | `6e69af2` |

**Qué cambia respecto de la fase 5.** Chromium sale del backend.

- El backend conserva:
  - autenticación, permisos, alcance de datos, lectura de la estructura;
  - fotografías e indicadores;
  - admisión y auditoría obligatoria;
  - entrega del archivo;
  - los exportadores HTML y Excel.
- Un servicio nuevo, `servicios/renderizador-pdf`, solo convierte el modelo del documento en un PDF. Tiene su propio contenedor, sin base de datos, credenciales ni almacenamiento.

---

## 1. Arquitectura

```mermaid
flowchart LR
  U[Navegador del usuario] -- "GET /api/org-chart/export/pdf (JWT de sesión)" --> B
  subgraph B[organigrama-backend · Cloud Run · 1 vCPU · 512 MiB · SIN Chromium]
    direction TB
    P[Permiso ORG_DIRECTORY_EXPORT_PDF en BD] --> T[Admisión: 1 en curso + 2 en cola → 503 PDF_BUSY]
    T --> L[Lectura: misma instantánea que Excel/HTML]
    L --> M[Modelo del documento · pdf-structure.builder]
    M --> F[Fotos · sistema de fotos + controles de destino]
    M -. en paralelo .-> E[GET /v1/estado · comprobación previa]
    F --> C[PdfRenderClient · multipart · sin reintentos]
    C --> AU[Auditoría SUCCESS fail-closed]
    AU --> D[Entrega del PDF]
  end
  SQL[(Cloud SQL)] --- L
  C -- "POST /v1/render · Bearer token de identidad de la SA del backend" --> R
  E --> R
  subgraph R[organigrama-pdf-renderer · Cloud Run · 2 GiB · 1–2 vCPU · concurrencia 1]
    direction TB
    V[Identidad: firma, audiencia, vigencia, invocador] --> K[Contrato organigrama-pdf/1 + límites]
    K --> I[Fotos: firma, bytes, dimensiones de cabecera]
    I --> CH[Chromium sin red: contexto offline + CSP + todo abortado]
    CH --> PDF[PDF en memoria]
  end
```

En texto, para lectores sin Mermaid:

```
Navegador ──GET /export/pdf──► BACKEND (sin Chromium)
                                 permiso (BD) → admisión → lectura (instantánea) → modelo
                                 ├─ fotos (sistema existente)        ┐ en paralelo
                                 └─ GET /v1/estado (token de servicio)┘ (falla rápido / despierta)
                                 → POST /v1/render (multipart: modelo + fotos, token de servicio)
                                        │
                                        ▼
                               RENDERIZADOR (sin BD, sin secretos, sin disco)
                                 identidad → admisión (1) → tamaño → contrato → fotos
                                 → Chromium aislado → PDF
                                        │
                                 ◄──────┘ application/pdf + conteos (X-Pdf-*)
                                 → auditoría SUCCESS (si falla: 503 y NO se entrega)
Navegador ◄── PDF ──────────────┘
```

El navegador del usuario **nunca** habla con el renderizador. El renderizador no tiene ruta pública, no acepta sesiones de usuario y solo admite la identidad de servicio del backend.

### 1.1 Responsabilidades

| Backend (`src/org-chart/pdf-export/`) | Renderizador (`servicios/renderizador-pdf/`) |
|---|---|
| Autenticación del usuario, permiso por descarga y alcance de datos. | Verificar la identidad del servicio que llama. |
| Lectura de la estructura: la misma instantánea que el Excel y el HTML. | Validar estructura y tamaños del contrato. |
| Modelo del documento: estructura, indicadores, textos (configurables) e identidad visual. | Plantilla, composición y paginación; detección de desbordes. |
| Fotografías: el sistema existente, controles de destino y variantes de Google. | Validar y optimizar las fotos (nunca amplía). |
| Admisión: 1 en curso y 2 en cola por instancia. | Admisión: 1 documento por instancia (429 si está ocupado). |
| Auditoría obligatoria; solo después se entrega el PDF. | Generar el PDF y liberar todo: contexto, navegador y memoria. |
| Exportadores HTML y Excel, sin cambios. | Nada más: sin BD, sin disco, sin red saliente. |

### 1.2 Archivos

**Backend.**

| Archivo | Estado | Contenido |
|---|---|---|
| `pdf-render.client.ts` | **nuevo** | Cliente del contrato, códigos de error, comprobación previa, validación de la respuesta. |
| `pdf-render-token.ts` | **nuevo** | Identidad de servicio: metadatos de Google (Cloud Run) o clave local (QA). |
| `org-chart-pdf-export.service.ts` | modificado | Admisión, comprobación en paralelo con las fotos y llamada al cliente. |
| `pdf-export.config.ts` | modificado | Sin variables de Chromium; con las variables `PDF_RENDER_*`. |
| `pdf-photos.service.ts` | modificado | Señal para dejar de pedir fotos si el renderizador no está. |
| `pdf-document.model.ts`, `pdf-structure.builder.ts` | modificados | Sin `PdfRecursos` ni `marcarFotos`: la foto la marca el renderizador. |
| `Dockerfile`, `package.json`, `nest-cli.json` | revertidos | Vuelven a la base `4edf9e3`, sin Chromium, `tini` ni `playwright-core`. |

**Renderizador.**

| Archivo | Contenido |
|---|---|
| `src/servidor.ts` | HTTP, orden de controles, cancelación, cabeceras y logs. |
| `src/autenticacion.ts` | JWT RS256 de Google o local; JWKS con caché. |
| `src/contrato.ts` | Tipos, validación estricta y lectura de cabeceras de imagen. |
| `src/motor.ts` | Chromium y el contexto aislado. |
| `src/html.ts`, `src/plantilla.ts`, `plantilla/` | Movidos con `git mv` desde el backend, sin cambios de diseño. |
| `Dockerfile` | Alpine + `chromium-headless-shell` + `tini`; usuario `node`; código de solo lectura. |
| `test/*.test.ts` | 46 pruebas: contrato, autenticación, HTML, servidor y aislamiento. |

---

## 2. Contrato interno `organigrama-pdf/1`

**Decisión: modelo estructurado, no HTML preparado.**

| Criterio | Modelo estructurado (elegido) | HTML preparado por el backend |
|---|---|---|
| Superficie de ataque | Solo datos validados por esquema. Los textos se insertan como texto, y los iconos y colores pasan por lista blanca. | El renderizador ejecutaría el HTML y el JS que reciba. Un backend comprometido o con un fallo inyectaría contenido arbitrario en Chromium. |
| Plantilla (~1,6 MB de fuentes, iconos y JS) | Vive en el renderizador; viaja 0 veces. | Viaja en cada solicitud. |
| Fotos | Bytes binarios en multipart; el backend no hace base64 ni redimensiona. | Data URIs en el HTML: base64 en el *event loop* del backend. |
| Dependencias del backend | Ninguna de diseño. | La plantilla vuelve al backend: duplicación. |
| Validación | Estricta y versionada: un cambio incompatible exige `organigrama-pdf/2`. | Difícil de validar. |

**Solicitud.** `POST /v1/render` con `multipart/form-data`.

- **Parte `solicitud`** (JSON, máximo 8 MB): `{"contrato":"organigrama-pdf/1","modelo":{…},"fotos":{"<id>":{"grande":bool}}}`.
  - `modelo` es `PdfDocumentModel` (`src/org-chart/pdf-export/pdf-document.model.ts`).
  - Tiene una copia validada en `servicios/renderizador-pdf/src/contrato.ts`.
  - La prueba `pdf-render.contract.spec.ts` construye un modelo real del backend y lo pasa por la validación del renderizador.
  - **Límites:**
    - 5000 personas, 80 coordinaciones, 12 niveles de equipos;
    - textos de 2000 caracteres, nombres de 200, cargos de 300;
    - ids numéricos;
    - colores `#rrggbb`;
    - claves `[A-Za-z0-9-]`;
    - iconos de la lista blanca de la plantilla;
    - sin caracteres de control.
- **Extensión compatible (fase 7.1):** campo opcional `grupos` en cada equipo, con la agrupación funcional (`docs/EXPORTADOR-PDF.md` §17).
- **Extensión compatible (fase 7.2):** en cada grupo, campos opcionales `nombreVisible` (denominación corta) y `subgrupos` (subdivisiones visuales por cargo, partición exacta y ordenada de `ids`) (`docs/EXPORTADOR-PDF.md` §18).
  - Cada grupo es `{clave, nombre, tipo: funcional | por-confirmar | por-clasificar, ids}`.
  - El renderizador exige que sea una partición exacta de `miembros`: nadie falta, nadie se repite, nadie ajeno, ningún grupo vacío y ninguna clave repetida.
  - Un renderizador anterior lo ignora y dibuja el equipo como antes.
- **Partes `foto`:** una por persona; el nombre de archivo es el id.
  - Solo se aceptan las anunciadas en `fotos`.
  - Cada una se comprueba por:
    - firma real (JPEG, PNG, WebP o GIF; nunca SVG);
    - tamaño máximo de 5 MB;
    - dimensiones leídas en la cabecera, sin decodificar: lado máximo de 6000 px y 25 Mpx.
  - Las fotos inválidas se descartan y se cuentan; la persona sale con sus iniciales.

**Cabeceras.**

| Cabecera | Valor |
|---|---|
| `Authorization: Bearer <JWT>` | Identidad de servicio (§3). |
| `X-Request-Id` | Id de la exportación (`[A-Za-z0-9_-]{8,64}`); correlaciona los logs de ambos servicios. |

**Respuesta correcta.** `200 application/pdf` con estas cabeceras:

- `X-Pdf-Contrato`;
- `X-Pdf-Paginas`, `X-Pdf-Fotos`, `X-Pdf-Fotos-Danadas`;
- `X-Pdf-Avisos`, `X-Pdf-Solicitudes-Bloqueadas`;
- `X-Pdf-Ms-Lectura`, `X-Pdf-Ms-Fotos`, `X-Pdf-Ms-Render`.

**Errores.** `application/json {codigo, mensaje, solicitud}`. El mensaje nunca incluye datos, rutas ni trazas.

| HTTP | Código del renderizador | Código en el backend y en la auditoría |
|---|---|---|
| 401 / 403 | `PDF_NO_AUTENTICADO` / `PDF_NO_AUTORIZADO` | `PDF_RENDER_AUTH_FAILED` |
| 429 | `PDF_OCUPADO` (sin leer el cuerpo) | `PDF_BUSY` |
| 409 | `PDF_SOLICITUD_DUPLICADA` (mismo `X-Request-Id` en curso) | `PDF_RENDER_CONTRACT_REJECTED` |
| 400 / 413 / 415 | `PDF_SOLICITUD_INVALIDA` / `PDF_SOLICITUD_DEMASIADO_GRANDE` | `PDF_RENDER_CONTRACT_REJECTED` |
| 422 | `PDF_LAYOUT_FAILED` / `PDF_DEMASIADAS_PAGINAS` | el mismo |
| 503 | `PDF_BROWSER_UNAVAILABLE` | el mismo |
| 504 | `PDF_TIMEOUT` | `PDF_TIMEOUT` |
| 500 | `PDF_RENDER_FAILED` | el mismo |
| — | sin conexión | `PDF_RENDER_UNAVAILABLE` |
| — | respuesta que no es PDF, otro contrato o más de 50 MiB | `PDF_RENDER_INVALID_RESPONSE` |
| — | sin `PDF_RENDER_URL` | `PDF_RENDER_NOT_CONFIGURED`: se rechaza antes de leer la BD |

El usuario siempre recibe `503 «No se pudo generar el PDF en este momento»` con el código corto. Las demás funciones de la aplicación no se ven afectadas (§7).

**Reglas del cliente (backend).**

- **Sin reintentos:** un fallo se informa una vez, para no amplificar la carga de un servicio saturado.
- **Tiempo máximo total** `PDF_RENDER_TIMEOUT_MS` (120 s). Al vencer, el cliente corta la conexión; el renderizador detecta el cierre y cancela.
- **Cuerpo serializado antes de enviarse** (`Request.arrayBuffer()`, asíncrono). El envío de un `FormData` en flujo tiene un fallo en undici (Node 22–24): si el servidor responde antes de leerlo todo, lanza una excepción **no capturable que derriba el backend**. Lo detectó la prueba de fallos y lo cubre `pdf-render.client.spec.ts`.
- **Tamaño máximo de la solicitud:** 30 MiB, porque Cloud Run limita HTTP/1 a 32 MiB. Si las fotos no caben, se envían primero los retratos grandes y las que sobran se cuentan como `limite-envio`.
- **Respuesta:** se lee con un tope de 50 MiB y se valida el tipo, la firma `%PDF-` y la versión del contrato.
- **Comprobación previa:** `GET /v1/estado`, autenticada y en paralelo con la descarga de fotos.
  - Si el renderizador no está o la identidad falla, se responde en menos de 300 ms y se dejan de pedir fotos.
  - En Cloud Run, además, despierta una instancia mientras se descargan las fotos.
- **Logs:** solo `solicitud`, conteos, bytes, tiempos y códigos.

---

## 3. Identidad de servicio a servicio (sin claves compartidas)

| Modo | Dónde | Cómo |
|---|---|---|
| `metadata` / `google` | Cloud Run | El backend pide al servidor de metadatos un token de identidad de Google de **su** cuenta de servicio, con `audience=<URL del renderizador>` y `format=full`. El renderizador lo verifica: firma RS256 con el JWKS de Google en caché, emisor, audiencia, vigencia (±60 s, máximo 1 h), `email_verified` y correo en `RENDER_AUTH_INVOCADORES`. Antes, Cloud Run ya exigió `roles/run.invoker`. |
| `clave-local` | Local y QA | El backend firma un JWT RS256 (vida de 5 min) con una clave privada local fuera de Git (`_integracion/qa-pdf-servicio/claves`, ACL de usuario y SYSTEM). El renderizador solo tiene la clave **pública**. Está prohibido en Cloud Run: si existe `K_SERVICE`, el servicio no arranca. |

No hay secretos compartidos: ni claves HMAC ni API keys en variables.

### 3.1 Propuesta de IAM (no aplicada)

| Identidad | Roles | Motivo |
|---|---|---|
| **Nueva** `organigrama-pdf-renderer@it-fab-contenido-edu-5.iam.gserviceaccount.com`: identidad de ejecución del renderizador | **Ninguno** | No accede a nada. Los logs de stdout los recoge Cloud Run sin roles, y la imagen la descarga el agente de servicio de Cloud Run. Si alguien obtuviera su token del servidor de metadatos, no tendría permisos. |
| Backend: la identidad de ejecución actual (`550902908078-compute@developer.gserviceaccount.com`, según `docs/FOTOS-MANUALES.md`) | `roles/run.invoker` **solo sobre el servicio** `organigrama-pdf-renderer` | Invocar el renderizador. Nada a nivel de proyecto. |
| Quien despliega | `roles/iam.serviceAccountUser` sobre la nueva cuenta | Desplegar con esa identidad. |
| `allUsers` / `allAuthenticatedUsers` | — (nunca) | Sin acceso público. |

**Recomendación aparte (no bloquea).** La identidad de ejecución del backend es la cuenta de cómputo por defecto, que suele tener `roles/editor`. Conviene migrar el backend a una cuenta dedicada con mínimos privilegios. Es un cambio de producción independiente y requiere su propia autorización.

Comandos de referencia; **no ejecutados, requieren [A]**:

```bash
gcloud iam service-accounts create organigrama-pdf-renderer \
  --display-name="Organigrama · renderizador PDF (sin roles)" --project=it-fab-contenido-edu-5
gcloud run services add-iam-policy-binding organigrama-pdf-renderer --region=us-central1 \
  --member="serviceAccount:550902908078-compute@developer.gserviceaccount.com" --role="roles/run.invoker"
```

---

## 4. Aislamiento de Chromium (sin sandbox)

Gen1 de Cloud Run (gVisor) no permite los namespaces del sandbox de Chromium. En Docker local, con sandbox, el navegador **no arranca**, lo que está medido. Los controles que lo sustituyen son estos:

| # | Control | Dónde | Verificado |
|---|---|---|---|
| 1 | Solo se aceptan datos validados por el contrato; no se acepta HTML, URL ni CSS. | Renderizador | Local (`contrato.test.ts`, `servidor.test.ts`) |
| 2 | Textos como JSON escapado para `<script>` (`<`, U+2028 y U+2029) e insertados como texto. | Renderizador | Local (`html.test.ts`) |
| 3 | CSP `default-src 'none'`, solo `data:` para imágenes y fuentes, `connect-src 'none'`. | Renderizador | Local |
| 4 | Contexto por documento `offline`, `route('**/*')` abortado y contado, sin descargas ni *service workers*. | Renderizador | Local, en Windows y **dentro de la imagen** |
| 5 | El documento no alcanza `169.254.169.254`, `metadata.google.internal`, loopback, Internet, WebSocket ni `file://` (`/etc/passwd`, `/proc/self/environ`). | Renderizador | Local, en Windows y **dentro de la imagen** (`aislamiento.test.ts`, `probar-aislamiento-chromium.cjs`) |
| 6 | Usuario `node` (uid 1000), sin capacidades, `no-new-privileges`. | Contenedor | Local (dentro de la imagen) |
| 7 | Código y plantilla de solo lectura; solo `/tmp` escribible (tmpfs en memoria, `noexec`). | Contenedor | Local (`--read-only --tmpfs`). En Cloud Run, el sistema de archivos es en memoria y efímero. |
| 8 | Sin credenciales: sin variables de BD, JWT, Drive ni Orbit, y sin archivos de cuenta de servicio. | Contenedor | Local (dentro de la imagen) |
| 9 | Límites: tamaño de la solicitud, fotos (cantidad, bytes, dimensiones), páginas (300), tiempo (90 s) y concurrencia (1). | Renderizador | Local |
| 10 | Cancelación si el backend corta, cierre del navegador por tiempo agotado, reciclaje cada 25 documentos, cierre por inactividad. Sin procesos huérfanos ni zombis (`tini` como PID 1). | Renderizador y contenedor | Local (prueba de fallos y aislamiento) |
| 11 | Memoria y CPU acotadas (2 GiB, 1–2 vCPU) y `pids-limit`. | Contenedor | Local (Docker). En Cloud Run, por la configuración del servicio. |
| 12 | Ingreso: sin `allUsers`; `run.invoker` solo para el backend; verificación propia del token. | Cloud Run y renderizador | Local, solo la verificación propia. **Solo en Cloud Run:** la autenticación IAM del frente de Google. |
| 13 | Salida de red: ver §4.1. | Cloud Run | **Solo en Cloud Run** |
| 14 | Servidor de metadatos real. | Cloud Run | **Solo en Cloud Run**. Ver §4.1. |
| 15 | Sandbox en el entorno de ejecución gen2 (microVM). | Cloud Run | **Solo en Cloud Run**: probar con `PDF_CHROMIUM_NO_SANDBOX=false`. Si arranca, conviene activarlo. |

### 4.1 Servidor de metadatos y salida de red

En Cloud Run, el servidor de metadatos es alcanzable desde el contenedor y no se puede bloquear por red. El riesgo se contiene en tres capas:

- **El documento no lo alcanza.** Los controles 4 y 5 están probados con las URL reales de metadatos dentro de la imagen.
- **Una ejecución en el proceso Node no obtendría nada útil.** El token de la cuenta del renderizador no tiene roles (§3.1).
- **La red no es la única defensa.** Bloquear la salida reduce la exfiltración, pero las capas 1 a 12 no dependen de ella.

Opciones de salida:

| Opción | Qué hace | Costo y complejidad | Recomendación |
|---|---|---|---|
| **S1.** Salida por defecto | El proceso podría salir a Internet. El documento no puede (controles 4 y 5). | Nulo | Aceptable para un primer despliegue interno, con el riesgo documentado. |
| **S2.** *Direct VPC egress* `all-traffic` a una subred dedicada, **sin Cloud NAT**, con *Private Google Access* | Sin salida a Internet. Solo llega a las API de Google, necesarias para el JWKS de verificación. | Sin cargo por conector; requiere una subred y reglas de firewall (**[A]**, recursos de red). | **Recomendada** para el estado final. |
| S3. Conector *Serverless VPC Access* | Equivalente a S2. | ~12 USD/mes (2 instancias e2-micro). | No: S2 es más barato. |

---

## 5. Backend ligero

- **Dependencias quitadas del backend:**
  - `playwright-core` 1.60.0;
  - en la imagen, `chromium-headless-shell`, `font-dejavu` y `tini`.
- **Dependencias del renderizador:**
  - ejecución: `playwright-core` 1.60.0;
  - desarrollo: `typescript` 5.9.3 y `@types/node` 24.12.2.
- **Archivos de construcción:** `Dockerfile`, `package.json`, `package-lock.json` y `nest-cli.json` son idénticos a la base `4edf9e3`.
- **Sin dependencia en el arranque:** el backend arranca, sirve y pasa sus pruebas sin el renderizador. La URL es opcional: sin ella, el PDF responde `PDF_RENDER_NOT_CONFIGURED`.

**Imágenes Docker, medidas en este equipo con el almacén de containerd**, que muestra el tamaño descomprimido:

| Imagen | Tamaño | Comprimida |
|---|---|---|
| Backend base `verificacion-2928dee` (antes del PDF) | 643 MB | 99,5 MB |
| Backend fase 5 con Chromium `qa-pdf-local` | 1,77 GB | 413,7 MB |
| **Backend fase 6, ligero** `fase6-ligero` | **644 MB** | **99,8 MB**: vuelve al tamaño base (+0,3 %) |
| **Renderizador** `organigrama-renderizador-pdf:fase6` | **1,36 GB** | **375,1 MB** |

La columna «Comprimida» es `docker save | gzip -6`, que aproxima lo que se transfiere al registro y en el arranque en frío.

---

## 6. Entorno local y QA

El QA anterior (fase 5) **sigue intacto y recuperable**. El nuevo convive con él en otros puertos.

| Pieza | Puerto | Arranque |
|---|---|---|
| PostgreSQL QA (`organigrama-qa-vacantes`, base `organigrama_qa_pdf`) | 5436 | sin cambios |
| Servidor de fotos sintéticas | 5199 | `node test/qa/pdf-export/servidor-fotos-qa.cjs ../qa-pdf/fotos 5199` |
| QA fase 5: backend con Chromium | 3014 | `node ../../backend-pdf/dist/main.js`, con cwd `_integracion/qa-pdf/backend-cwd` |
| QA fase 5: frontend | 5177 | `VITE_API_BASE_URL=http://localhost:3014 npx vite --port 5177` |
| **Renderizador QA** (contenedor `organigrama-renderizador-qa`) | **3040** (solo 127.0.0.1) | `.\test\qa\pdf-export\iniciar-renderizador-qa.ps1 [-Construir]` |
| **Backend QA fase 6**, ligero | **3024** | `node ../../backend-pdf-servicio/dist/main.js`, con cwd `_integracion/qa-pdf-servicio/backend-cwd` |
| **Frontend QA fase 6** (`frontend-pdf`, 6e69af2) | **5178** | `VITE_API_BASE_URL=http://localhost:3024 npx vite --port 5178 --strictPort` |
| Copia local de datos reales (`organigrama-copia-real`) | 5450 (solo 127.0.0.1) | sin cambios; nunca expuesta |

**`_integracion/qa-pdf-servicio/`** está fuera de Git y contiene:

- `claves/`: `privada.pem` y `publica.pem`, RSA de 3072 bits, con ACL de usuario y SYSTEM sin herencia;
- `backend-cwd/.env`: QA, base 5436 y variables `PDF_RENDER_*`;
- `backend-cwd/src`: una junction a `backend-pdf-servicio/src`. **Hay que retirarla antes de borrar la carpeta.**

Variables del backend QA fase 6:

```
PDF_RENDER_URL=http://127.0.0.1:3040
PDF_RENDER_AUTH=clave-local
PDF_RENDER_AUDIENCIA=http://renderizador-qa.local
PDF_RENDER_INVOCADOR=organigrama-backend@qa.local
PDF_RENDER_CLAVE_PRIVADA=C:/dev/Organigrama/_integracion/qa-pdf-servicio/claves/privada.pem
PDF_RENDER_TIMEOUT_MS=120000
PDF_RENDER_DIAGNOSTICO=true
PDF_PHOTO_GOOGLE_VARIANTES=true
```

Cuentas de dev-login: las mismas de `test/qa/pdf-export/README.md`.

---

## 7. Resultados funcionales y de seguridad

| Prueba | Resultado |
|---|---|
| Renderizador `npm test` | **46/46.** Contrato (12), autenticación (13), HTML (4), servidor (12, con Chromium real) y aislamiento (5). |
| Backend jest, exportador PDF | **92/92.** Incluye cliente (24), contrato (3) y admisión (4). |
| Backend jest completo | **1736 pasan**; 17 fallan. Las 17 son **las mismas** de la fase 5: el diff de nombres da idénticas, todas MC1 (§11). |
| Frontend vitest | **386/386** |
| `probar-http.cjs` contra el backend fase 6 (3024) | **14/14:** permisos por formato, 401, 403, descarga, cabeceras, 4 simultáneas (3 × 200 + 1 × 503 `PDF_BUSY`), regresión de HTML y Excel |
| `probar-fallos-renderizador.cjs` | **51/51** (detalle abajo) |
| `probar-aislamiento-chromium.cjs`, dentro de la imagen | **20/20** |
| `probar-textos-extremos.cjs` | 3/3: 0 avisos; el control negativo detecta el recorte. |
| `renderizar-sintetico.cjs` por el servicio | 19 páginas, 197 personas, 169 fotos, 0 avisos, 0 peticiones bloqueadas. |

**Fallos controlados** (`probar-fallos-renderizador.cjs`). En cada caso, respuesta 503 con código corto, auditoría `ERROR <código>`, sin rutas, hosts ni trazas en la respuesta, y sin nombres en los logs:

| Caso | Código | Tiempo |
|---|---|---|
| Renderizador caído | `PDF_RENDER_UNAVAILABLE` | 185 ms. Sin la comprobación previa eran 4,5 s, por la descarga de fotos. |
| Mientras tanto: salud, organigrama, raíz, vacantes, permisos, HTML, Excel y fotos | 200 | — |
| Sin configurar | `PDF_RENDER_NOT_CONFIGURED` | 29 ms |
| Otra identidad, clave ajena, audiencia equivocada | `PDF_RENDER_AUTH_FAILED` | 170–280 ms |
| Renderizador que no responde | `PDF_TIMEOUT` | 1 llamada; el backend cierra la conexión. |
| Respuesta que no es PDF | `PDF_RENDER_INVALID_RESPONSE` | 1 llamada |
| Renderizador ocupado (429) | `PDF_BUSY` | 1 llamada |
| Tiempo agotado con el renderizador real | `PDF_TIMEOUT` | El renderizador vuelve a `activos=0`, sin zombis. |
| Falla la auditoría de éxito (*trigger* en la base QA) | 503 | **No se entrega el PDF.** |

**Hallazgo corregido durante las pruebas.** El envío en flujo del multipart podía **derribar el backend completo** cuando el renderizador rechazaba antes de leer el cuerpo (401/403/413/429). Ahora el cuerpo se serializa antes de enviarse. Hay una prueba con un servidor HTTP real que falla con el código anterior y pasa con el nuevo.

**Hallazgo preexistente, ajeno al PDF y no corregido.**

- **Qué pasa:** `OrgChartService` registra el nombre de la raíz del organigrama en cada `GET /api/org-chart` («[OrgFase1] Root seleccionado …», desde `c4a7bf7`, may-2026).
- **Dónde se ve:** la prueba de fallos lo identifica aparte.
- **Recomendación:** quitar el nombre de ese log en un cambio propio.

---

## 8. Datos reales (copia local protegida)

`scripts/pdf-export/copia-local-real/previsualizar-pdf.cjs`:

- usa el flujo auditado del backend y el **servicio** renderizador local;
- trabaja sobre la copia marcada `copia-local-real` en 127.0.0.1:5450;
- usa las fotos manuales locales de fase 6;
- activa las variantes de Google;
- compara los formatos.

| Dato | Fase 5 (en proceso, fotos altas) | **Fase 6 (servicio)** |
|---|---|---|
| Personas: PDF, Excel y HTML (misma versión) | 196 | **196 = 196 = 196** (versión 4) |
| Páginas | 16 | **16** |
| Fotos incrustadas | 194 | **195**: se suma el Director |
| Variantes de Google usadas | sí | **188, 0 fallidas** |
| Avisos de maquetación y peticiones bloqueadas | 0 | **0 y 0** |
| Enlaces internos y destinos | 47 / 47 | **47 / 47**, 0 externos |
| Fuentes | 8, propias | **8, las mismas**; sin fuente de respaldo |
| Peso | 5,20 MB | **5,34 MB** |
| Tiempo total | ~18 s | **8,8 s**: fotos 3,9 s, render 3,7 s, llamada 6,9 s |
| Bytes enviados al renderizador | — | 15,3 MB: originales de los retratos, por debajo del límite de 30 MiB |

**Salida.** Carpeta protegida, fuera de Git:

- PDF: `C:\dev\Organigrama\_integracion\datos-reales-pdf\salida\organigrama-real-2026-12-02T14-37-05-165Z-fotos-alta.pdf`, SHA256 `8d688e4a…b38766`;
- vista de lectura: `…\organigrama-real-2026-12-02T14-37-05-165Z-fotos-alta.vista.html`, con páginas al 96 % del ancho, scroll vertical y sin cabecera.

**Foto del Director (1144).** Preparada **solo en local** según `docs/FOTOS-MANUALES.md` §7:

- **Verificación de la persona:** en la copia, 1144 está activo, es la raíz del organigrama, tiene la fuente `upload` y la URL `…/img/Iron.webp` del frontend. Es la única persona con una foto en `/img/`.
- **Origen del archivo:** `frontend/public/img/Iron.webp`, desde `dd6463a` (17-jun-2026). Mide 240 × 240 px y 6266 bytes; SHA256 `08258166…cc3ef`.
- **Preparación local** (`preparar-fotos-manuales-locales.cjs`):
  - copia las 6 fotos verificadas y la nueva como `1144.webp` en `datos-reales-pdf/fotos-manuales-fase6`;
  - genera un inventario local;
  - el verificador oficial da 7/7 por SHA256.
- **Lo que no se tocó:** la lista de destinos, el bucket y el inventario versionado.
- **Calidad:** 240 px es poco para el retrato grande, porque el renderizador nunca amplía. Conviene pedir un original de mayor resolución (**[A]**).

---

## 9. Rendimiento: anterior vs nueva

`test/qa/pdf-export/medir-arquitecturas.cjs`. Contenedores Docker locales, base QA sintética y 4 clientes sobre 7 endpoints habituales.

**Fases de cada medición:** 20 s sin PDF, luego 1 PDF y luego 3 PDF simultáneos (1 en curso y 2 en cola en el backend). Al final, 20 s más sin PDF.

**Montajes:**

- **Anterior:** backend con Chromium, 1 vCPU y 2 GiB.
- **Nueva:** backend ligero con 1 vCPU y 512 MiB (como producción hoy), más el renderizador con 2 GiB y 2 o 1 vCPU.

**Advertencia.** En Docker Desktop todos los contenedores comparten los núcleos del mismo equipo. En Cloud Run, el renderizador corre en otra instancia y el aislamiento de CPU es completo. Por eso, estas cifras **subestiman** la mejora real.

**Latencia de la API (ms) en 7 endpoints habituales con 4 clientes.**

| Fase | Anterior: p50 / p95 / p99 / máx | Nueva, render 2 vCPU: p50 / p95 / p99 / máx | Nueva, render 1 vCPU: p50 / p95 / p99 / máx |
|---|---|---|---|
| 0 PDF | 28 / 2436 / 2455 / 2485 | 32 / 3557 / 4125 / 4140 | 31 / 2975 / 3188 / 3225 |
| 1 PDF | 82 / **9362** / 9367 / 9367 | 292 / **4931** / 4951 / 4951 | 59 / **4944** / 5009 / 5009 |
| 3 PDF simultáneos | 84 / **8007** / 8185 / 8186 | 47 / **4916** / 5036 / 5040 | 45 / **4937** / 4968 / 4968 |
| después | 27 / 2327 / 2360 / 2373 | 37 / 3296 / 3348 / 3358 | 40 / 3211 / 3282 / 3309 |
| Errores de la API | 0 | 0 | 0 |

Cómo leer la tabla:

- **El p95 sin PDF (2,4–3,6 s) es el de los propios endpoints**, como `search` o `summary`, con 1 vCPU y 4 clientes. No tiene que ver con el PDF, y varía entre corridas.
- **Lo que importa es cuánto empeora la API mientras se generan PDF:**
  - con la arquitectura anterior, el p95 se multiplica por **3,3–3,8** (de 2,4 a 8,0–9,4 s);
  - con la nueva, por **1,4–1,7** (de 3,0–3,6 a 4,9 s);
  - el máximo baja de 9,4 s a 5,0 s.

En Cloud Run, sin núcleos compartidos, el efecto residual se reduce a la lectura de datos, las fotos y la transferencia en el backend.

**PDF, recursos y desglose.**

| Dato | Anterior | Nueva (2 vCPU) | Nueva (1 vCPU) |
|---|---|---|---|
| Arranque de los contenedores | 4,0 s | 5,9 s | 5,4 s |
| PDF en frío (primer documento; incluye el arranque de Chromium) | 16,3 s | **12,2 s** | 16,5 s |
| PDF en caliente | 10,1 s | 11,5 s | 11,7 s |
| 3 simultáneos: el último en terminar | 46,4 s | **34,9 s** | 31,5 s |
| Renderizador por documento: lectura / fotos / render | — | 34–89 / 1715–1783 / 4902–5059 ms | 13–90 / 3548–3579 / 6354–6388 ms |
| Transferencia (cuerpo enviado / PDF devuelto) | en proceso | 2,7 MB / 4,6 MB; lectura del cuerpo < 90 ms | igual |
| Memoria máxima del backend | **995 MiB** (API + Chromium) | **165 MiB** (cabe en 512 MiB) | 151 MiB |
| Memoria máxima del renderizador | — | 622 MiB (de 2 GiB) | 632 MiB |
| Memoria del renderizador en reposo | — | 18 MiB, sin Chromium abierto | 18 MiB |
| CPU máxima | 103 % (1 vCPU saturada) | backend 73 %, renderizador 147 % | backend 25 %, renderizador 100 % |
| Peso del PDF sintético | 4,6 MB | 4,6 MB | 4,6 MB |

Peso con datos reales: 5,34 MB (§8).

**Otras pruebas de rendimiento y robustez:**

- **Renderizador caído:** el PDF responde en 185 ms y la API sigue sin errores (§7).
- **Límite de concurrencia:**
  - backend: 1 en curso y 2 en cola; la cuarta solicitud recibe 503 `PDF_BUSY` en unos 30 ms;
  - renderizador: 429 inmediato sin leer el cuerpo (prueba `servidor.test.ts`).
- **Solicitudes mal formadas o demasiado grandes:** 400, 413 y 415 en menos de 10 ms, antes de tocar Chromium (pruebas del servidor).

**Conclusión:**

- **La arquitectura nueva aísla la API.** El backend vuelve a 512 MiB (pico de 165 MiB frente a 995) y a su imagen de 100 MB.
- **Recomendación: 2 vCPU para el renderizador.** El documento sale unos 3,5 s más rápido en fotos y render, y el primer PDF tras el reposo baja de 16,5 a 12,2 s. 1 vCPU es una alternativa válida si se prioriza el costo; la diferencia es pequeña dentro del nivel gratuito (§11).

---

## 10. Cloud Run: configuración recomendada (no aplicada)

**Renderizador `organigrama-pdf-renderer`:**

| Parámetro | Valor | Por qué |
|---|---|---|
| CPU y memoria | **2 vCPU, 2 GiB** | Medido: pico de memoria muy por debajo de 2 GiB (§9). Con 2 vCPU, el render es más rápido; 1 vCPU es viable y más lento (§9). |
| Facturación | Por solicitud: CPU solo durante solicitudes | Nada en reposo. |
| Concurrencia | **1**, con `RENDER_MAX_ACTIVOS=1` | Un documento por instancia; con más, Cloud Run abre otra instancia. |
| Instancias | **mín. 0, máx. 2** | Uso esporádico. El máximo acota el costo y la carga. Por encima: 429, que llega como `PDF_BUSY`. |
| Tiempo límite | **120 s**; render a 90 s; cliente del backend a 120 s | Margen sobre el render medido (5–10 s). |
| Arranque | *Startup CPU boost*; sonda TCP 8080 | Chromium se inicia en la primera solicitud. La comprobación previa lo despierta en paralelo con las fotos. |
| Entorno | gen1 por defecto; probar gen2 con sandbox (§4, control 15) | — |
| Ingreso | `--no-allow-unauthenticated`; solo `run.invoker` para el backend | Sin acceso anónimo. `internal` exigiría salida por VPC también en el backend (cambio mayor). |
| Salida | S1 al inicio; S2 como estado final (§4.1) | — |
| Identidad | `organigrama-pdf-renderer@…`, sin roles | — |
| Variables | `RENDER_AUTH_MODO=google`, `RENDER_AUTH_AUDIENCIA=<URL del servicio>`, `RENDER_AUTH_INVOCADORES=<SA del backend>` | — |

**Backend.** Se queda en 1 vCPU, 512 MiB y concurrencia 80, igual que ahora. Variables nuevas:

```
PDF_RENDER_URL=<URL del renderizador>
PDF_RENDER_AUTH=metadata
PDF_RENDER_AUDIENCIA=<la misma URL>
```

`PDF_PHOTO_GOOGLE_VARIANTES` queda a decisión: por defecto es false en el código, y en local y QA es true.

**Observabilidad.** Los logs del renderizador son JSON con `severity`, por lo que Cloud Logging los clasifica sin configuración.

- **Métricas basadas en logs:**
  - `render` (ms, páginas, bytes);
  - `render_rechazado` por `codigo`;
  - `chromium_no_disponible`;
  - `maquetacion_fallida`.
- **Alertas propuestas (**[A]**):**
  - más de 3 `render_rechazado` con severidad ERROR en 15 min;
  - p95 de `render.ms` > 30 s;
  - memoria de la instancia > 85 %;
  - cualquier `chromium_no_disponible`.
- **En el backend:** filas de auditoría `ERROR PDF_*`.

---

## 11. Costo estimado

Precios de Cloud Run (us-central1, nivel 1): 0,000024 USD por vCPU·s y 0,0000025 USD por GiB·s. El nivel gratuito, compartido por la cuenta de facturación, es de 180 000 vCPU·s y 360 000 GiB·s al mes.

**Supuestos:**

- unos 12 s facturables por PDF: arranque en frío de unos 3 s y documento de unos 9 s;
- 2 vCPU y 2 GiB;
- el backend actual consume unos 7250 s facturables al mes.

| Escenario | vCPU·s/mes | GiB·s/mes | Costo de Cloud Run |
|---|---|---|---|
| 100 PDF/mes | 2400 | 2400 | **0 USD** (dentro del nivel gratuito) |
| 1000 PDF/mes | 24 000 | 24 000 | **0 USD** (dentro del nivel gratuito); fuera de él serían ~0,64 USD |
| 10 000 PDF/mes | 240 000 | 240 000 | ~1,44 USD por el excedente de 60 000 vCPU·s |
| Una instancia mínima siempre activa (no recomendada) | — | — | ~25–30 USD/mes en reposo |

**Otros costos:**

- Artifact Registry: unos 0,04 USD/mes por la imagen comprimida de 375 MB (§5), a 0,10 USD por GB·mes, más las versiones que se conserven. El backend deja de ocupar unos 314 MB por imagen;
- red interna en la misma región: sin costo;
- opción S2: sin conector, así que sin costo fijo; S3 serían unos 12 USD/mes.

---

## 12. Despliegue y reversión (documentado, **no ejecutado**)

Marcas: **[A]** requiere autorización explícita; **[R]** reversible, con cómo.

| # | Paso | Marca | Reversión |
|---|---|---|---|
| 0 | Revisar y aprobar esta rama (sin *push* hasta autorizarlo) | [A] | — |
| 1 | Construir la imagen del renderizador con Cloud Build y publicarla en Artifact Registry (`organigrama-repo`) | [A] | [R] Borrar la etiqueta o la imagen. |
| 2 | Crear la cuenta `organigrama-pdf-renderer` **sin roles** (§3.1) | [A] | [R] Borrar la cuenta. |
| 3 | Desplegar el renderizador (ver el comando debajo de la tabla). Sin invocadores, nadie puede llamarlo. | [A] | [R] `gcloud run services delete`. No afecta al backend. |
| 4 | `run.invoker` para la cuenta del backend, solo sobre el servicio | [A] | [R] `remove-iam-policy-binding`. |
| 5 | Pruebas de conectividad y autenticación: sin token → 403 del frente de Google; con el token de otra cuenta → 403; desde el backend → `GET /v1/estado` 200 | [A] | — (solo lectura) |
| 6 | Migración 041 en producción, antes de conceder permisos | [A] | [R] Mientras no haya filas `pdf`: el bloque de reversión de la propia migración. |
| 7 | Backend: desplegar **solo** con `scripts/release/desplegar-backend-produccion.ps1` y las variables `PDF_RENDER_*`, sin tráfico, con revisión etiquetada | [A] | [R] Seguir en la revisión anterior (`organigrama-backend-robusto-…`). |
| 8 | Validar en la revisión etiquetada: organigrama, vacantes, fotos, videos, HTML y Excel. El PDF todavía responde 403, porque nadie tiene permiso. | — | — |
| 9 | Mover el tráfico del backend: 100 %, o canario si se prefiere | [A] | [R] Volver a la revisión anterior al instante. |
| 10 | Frontend con el botón «Descargar PDF» (ya condicionado al permiso) | [A] | [R] Revisión anterior. |
| 11 | Conceder `ORG_DIRECTORY_EXPORT_PDF` a personas concretas, con el script oficial y registro | [A] | [R] Revocar con el mismo script. |
| 12 | Validar con un usuario: descarga, fila de auditoría `SUCCESS pdf` y logs de ambos servicios sin datos personales | — | — |
| 13 | Métricas y alertas (§10) | [A] | [R] Borrarlas. |
| 14 | Opcional: salida S2 y prueba de sandbox en gen2 (§4) | [A] | [R] |
| 15 | Foto del Director: subirla al bucket, actualizar el inventario versionado y la prueba de ids, y desplegar el backend con el procedimiento (`docs/FOTOS-MANUALES.md` §7) | [A] | [R] Quitar la entrada y volver a desplegar; el objeto se borra solo con autorización. |
| 16 | Borrado seguro de la copia local de datos reales, cuando ya no haga falta (ver debajo) | [A] | **No reversible.** |

Comando del paso 3:

```bash
gcloud run deploy organigrama-pdf-renderer \
  --image=… \
  --service-account=organigrama-pdf-renderer@… \
  --no-allow-unauthenticated \
  --cpu=2 --memory=2Gi --concurrency=1 \
  --min-instances=0 --max-instances=2 \
  --timeout=120 --cpu-boost \
  --set-env-vars=RENDER_AUTH_MODO=google,RENDER_AUTH_AUDIENCIA=<URL>,RENDER_AUTH_INVOCADORES=<SA del backend>
```

Pasos del borrado seguro (paso 16):

1. `docker rm -f organigrama-copia-real` y `docker volume rm organigrama-copia-real-datos`.
2. Retirar las junctions de `datos-reales-pdf/ejecucion` (`src` y `public/profile-photos`).
3. Verificar la ruta absoluta y borrar la carpeta protegida.

**Plan de reversión global.** El renderizador es independiente.

- Si falla o se borra, el PDF responde `503 PDF_RENDER_UNAVAILABLE` y todo lo demás sigue igual (probado en §7).
- Para retirar el PDF por completo: revocar los permisos (paso 11) o quitar `PDF_RENDER_URL`.
- Volver a la revisión anterior del backend restaura exactamente el estado actual.

---

## 13. Riesgos y pendientes

1. **Autenticación IAM real y servidor de metadatos.** Solo se pueden verificar en Cloud Run (§4, controles 12 a 15). El código está probado con JWKS simulado y con tokens locales.
2. **Salida de red.** Con S1, el proceso Node podría salir a Internet si algo lograra ejecutar código en él. Lo mitigan los controles 1 a 11; S2 lo cierra.
3. **Arranque en frío.** El primer PDF tras un periodo sin uso tarda unos segundos más; la comprobación previa lo solapa con las fotos.
4. **Tamaño de la solicitud.** Con variantes de Google, una solicitud real pesa 15,3 MB de un máximo de 30 MiB. Si el organigrama se duplicara con retratos grandes, las fotos sobrantes saldrían como iniciales (`limite-envio`), sin fallar.
5. **Textos.** Siguen siendo borradores (`aprobado: false`), configurables en `pdf-texts.config.ts` sin tocar el renderizador.
6. **Foto del Director.** Mide 240 px; hay que subirla al bucket (**[A]**) y conviene pedir un original mayor.
7. **Log preexistente con el nombre de la raíz** (§7). **Resuelto en la fase 7.3** (§14.6).
8. **Cuenta de ejecución del backend.** Es la de cómputo por defecto, compartida por 9 servicios (§14.5); se recomienda una dedicada. No bloquea el PDF si se confirma el ingreso `internal`.
9. **17 pruebas MC1 que ya fallaban.** Siguen identificadas aparte (`docs/EXPORTADOR-PDF.md` §13); no ocultan regresiones, porque el diff de nombres sale idéntico.
10. **Integración con producción.** **Resuelto en la candidata de la fase 8A** (§15.1): 06ecd19 y b3d2927 están integrados y validados.
11. **Endpoints lentos del mapa.** `team/1144` y `summary/general-areas` tienen p95 de 2 a 6 s con o sin PDF (§14.3). Es una intervención aparte.


---

## 14. Fase 7.3 (2-dic-2026): cierre técnico antes del despliegue

Todo en local y en Docker. No se creó ningún recurso de Google Cloud y no se cambió ningún permiso. Las consultas a producción fueron solo de lectura: revisiones, tráfico, variables puntuales, red e IAM.

### 14.1 Base y producción

| | Rama | Commit |
|---|---|---|
| Backend | `feat/pdf-renderizador-independiente-20261202` | 8fe7381, más esta fase |
| Frontend | `feat/exportador-pdf-20261201` | 6e69af2 (sin cambios) |
| Producción, backend | revisión `organigrama-backend-robusto-06ecd19` | 100 %, desde el 2-dic 15:15 UTC; sin revisiones nuevas |
| Producción, frontend | revisión `organigrama-frontend-robusto-b3d2927` | 100 %; sin revisiones nuevas |

**Antes de desplegar hay que integrar 06ecd19 y b3d2927.**

- Las ramas del PDF **no incluyen** esos commits (vacantes por mayoría, publicados el 2-dic).
- `git merge-tree` no muestra conflictos en ninguno de los dos repositorios.
- La integración no está hecha: es una fusión y requiere autorización.

Referencia visual conservada con SHA256: `datos-reales-pdf/fase72-referencia/`, con el PDF y la vista de la fase 7.2.

### 14.2 Pruebas intermitentes del renderizador: causa y corrección

**Síntoma.** Con la suite del backend corriendo a la vez fallaban tres pruebas de `servidor.test.ts`:

- «contador de activos vuelve a 0»;
- «/v1/estado»;
- «render con grupos».

**Causa raíz: un defecto real del renderizador, más una prueba frágil.**

1. **Defecto: cancelación perdida.**
   - Si la solicitud se cancelaba **mientras se creaba el contexto aislado de Chromium**, el aviso de cancelación no tenía contexto que cerrar.
   - El documento se generaba completo y retenía el turno.
   - Además, una solicitud ya cancelada abría Chromium antes de descartarse.
2. **Prueba frágil.** Cancelaba a los 150 ms y dormía **500 ms fijos** antes de exigir `activos=0`.
   - Con la CPU saturada, la creación del contexto se alarga y la cancelación caía en la ventana del defecto: el turno seguía ocupado hasta terminar el render.
   - Con `maxActivos=1`, las dos pruebas siguientes fallaban **en cascada**: `ocupado: true` y 429 en 148 ms. Es una dependencia entre pruebas a través del servidor compartido.

**Factores descartados:**

- **Memoria:** 8–12 GB libres durante los fallos.
- **Arranque de Chromium:** el navegador ya estaba abierto por pruebas previas.
- **Límites de tiempo:** las pruebas fallaban en milisegundos, no por agotar un límite.

**Mediciones** (experimento controlado: 16 núcleos, procesos de carga sintética; tiempo hasta liberar el turno tras cancelar):

| Carga | Sin corrección | Con corrección |
|---|---|---|
| 0 procesos | 2–96 ms | — |
| 16 procesos | **hasta 1838 ms** (render completo), cancelando a los 0–50 ms | ≤ 113 ms |
| 32 procesos | **hasta 3702 ms** | ≤ 753 ms (crear el contexto bajo carga) |
| `servidor.test.ts` con 32 procesos de carga | **4 de 4 corridas fallan** (las mismas 3 pruebas) | **4 de 4 pasan** |
| Suite completa del renderizador junto con la suite del backend | fallaba (fase 7.2) | 3 de 3 pasan (50/50) |

**Corrección:**

- **`motor.ts`:** comprueba la cancelación antes de abrir Chromium y justo después de crear el contexto; el `finally` cierra ese contexto.
- **Prueba de regresión determinista `test/cancelacion.test.ts`:** amplía la ventana retrasando la creación del contexto 400 ms. Con el código anterior falla: genera el PDF completo y abre Chromium para una solicitud ya cancelada.
- **`servidor.test.ts`:** espera la **condición** (turno liberado), con un límite de 10 s, en lugar de un tiempo fijo.
  - No se amplió ningún tiempo máximo del producto ni se quitó ninguna verificación.
  - La rapidez de la cancelación la comprueba `cancelacion.test.ts`.

### 14.3 Rendimiento definitivo

**Herramientas** (nuevas, solo QA):

- `test/qa/pdf-export/perf-preload.cjs` instrumenta el backend sin tocar su código:
  - retraso del *event loop*, memoria y CPU cada 250 ms;
  - duración de cada etapa.
- `test/qa/pdf-export/medir-rendimiento.cjs` corre las fases con 4 clientes de la API.
- **Desglose fino** (solo números, también útil en producción):
  - el cliente del backend informa `preparacion`, `espera` y `descarga`;
  - el renderizador añade las cabeceras `X-Pdf-Ms-Maquetacion` y `X-Pdf-Ms-Impresion`;
  - todo queda en la línea `desglose(…)` del log del backend.

**Datos de prueba:** base QA sintética de 197 personas, con una copia en **alta resolución** de los retratos sintéticos (720×900, 98 KB de media, 16,7 MB). El envío es mayor que el real (15,3 MB para 195 fotos), así que el escenario es conservador.

**Backend limitado a 1 núcleo** (como 1 vCPU de Cloud Run). Latencia de la API en ms y recursos del backend:

| Fase | API p50 / p95 / p99 / máx | *Event loop* p99 | Memoria RSS máx. | CPU media / máx. |
|---|---|---|---|---|
| Sin PDF | 58 / 5862 / 6036 / 6036 | 71 ms | 320 MB | 29 % / 78 % |
| 1 PDF, fotos sin caché | 49 / 5710 / 5811 / 5811 | 227 ms | 424 MB | 35 % / 95 % |
| 3 PDF seguidos, fotos en caché | 35 / 4712 / 4956 / 5062 | 196 ms | 494 MB | 30 % / 91 % |
| 3 PDF simultáneos | 32 / 3746 / 4381 / 4511 | 210 ms | 598 MB | 32 % / 92 % |
| Renderizador saturado | 34 / 6047 / 7630 / 7944 | 267 ms | 572 MB | 22 % / 61 % |
| Después | 31 / 3644 / 3790 / 3935 | 42 ms | 528 MB | 27 % / 69 % |
| Errores de la API | 0 en todas las fases | | | |

**Origen de los picos de ~5 s: dos endpoints del mapa, no el PDF.**

| Endpoint (sin PDF) | p50 | p95 |
|---|---|---|
| `GET /api/org-chart/team/1144` (equipo del Director) | 4394 ms | 6036 ms |
| `GET /api/org-chart/summary/general-areas` | 1742 ms | 2171 ms |
| `root`, `search`, `person`, `change-token`, `health` | 14–66 ms | 72–926 ms |

- Esos dos endpoints son lentos con o sin PDF; con 3 PDF simultáneos miden 3483 / 4381 y 1870 / 1953 ms (p50 / p95).
- Los demás se mantienen en decenas de ms durante los PDF: p95 ≤ 65 ms con 3 simultáneos.
- El *event loop* del backend nunca supera 0,27 s (p99 por ventana). Los segundos de espera son de entrada y salida dentro de esos endpoints, no de bloqueo por el PDF.
- Mejorarlos es una intervención aparte, del mapa.

**Desglose de un PDF** (backend en 1 núcleo, renderizador en Docker con 2 vCPU; ms):

| Etapa | En frío | En caliente (3 corridas) |
|---|---|---|
| Autorización | 2–3 | 2–3 |
| Lectura de datos (SQL e instantánea) | 109 | 48–69 |
| Modelo del documento | 19 | 9–22 |
| Obtención de fotos (backend) | **4642** | 437–1266 |
| Comprobación previa del renderizador (en paralelo con las fotos) | — | 15–19 |
| Preparación y serialización (modelo y multipart, 16 MB) | 529 | 224–263 |
| Lectura del cuerpo en el renderizador | 641 | 473–705 |
| Fotos en Chromium (decodificar, reducir y recomprimir) | **4301** | **3811–3935** |
| Paginación (maquetación) | 1791 | 1538–1799 |
| Generación del PDF (`page.pdf`) | **3099** | **3044–3258** |
| Transferencia y otros (espera − renderizador) | ~1100 | ~800–1000 |
| Recepción del PDF (4,9 MB) | 295 | 220–317 |
| Auditoría | 12 | 7–10 |
| Entrega al cliente (total − exportación en el servidor) | ~140 | ~100–130 |
| **Total** | **16,7 s** | **10,7–11,5 s** |

- **3 simultáneos:** 14,2 / 24,4 / 35,9 s. La cola del backend los atiende de uno en uno y quien espera no retiene memoria: el turno se toma antes de leer.
- **Renderizador saturado:** `503 PDF_BUSY` en 1,6 s.
  - Se pierden las fotos ya obtenidas. En Cloud Run, con concurrencia 1, otra instancia atendería.
  - La comprobación previa no usa el campo `ocupado`, porque en Cloud Run cada solicitud puede ir a otra instancia.
- **Renderizador caído:** `503 PDF_RENDER_UNAVAILABLE` en 89 ms.

**Docker con los límites de producción** (backend en 1 vCPU y 512 MiB; renderizador en 2 vCPU y 2 GiB; fotos en alta resolución):

- backend: **234 MiB de pico** (112 en reposo);
- renderizador: 794 MiB de pico (18 en reposo);
- PDF en frío 16,8 s y en caliente 12,2 s;
- 0 errores de la API.

Con fotos reales, 512 MiB tienen margen.

**Optimización evaluada y descartada.** Decodificar en paralelo las fotos de cada lote en Chromium dio 2,6–3,1 s frente a 2,8–3,2 s, dentro del ruido. Se revirtió: la etapa la dominan la recompresión y el paso de los datos a la página, no la decodificación.

**Optimizaciones posibles, no aplicadas:**

- **Paginación e impresión** (~5 s): son el motor de Chromium.
- **Obtención de fotos en frío** (~4,6 s, concurrencia 4): se puede subir `PDF_PHOTO_CONCURRENCY`, a decidir con el límite de llamadas al directorio de Google.
- **Caché de fotos:** no tiene límite de tamaño y dura 24 h en producción; con ~200 fotos son ~15 MB.

### 14.4 Seguridad y aislamiento: dónde está verificado cada control

| Control | Local (Node/Windows) | Docker (imagen final) | Solo en Cloud Run |
|---|---|---|---|
| Autenticación entre servicios: firma RS256, emisor, audiencia, vigencia, `email_verified`, invocadores | ✔ `autenticacion.test.ts` (JWKS simulado) | ✔ clave local, `probar-fallos` (otra identidad, clave ajena, audiencia) | Tokens reales de Google con el JWKS real y el frente IAM (`run.invoker`) |
| Identidades autorizadas (`RENDER_AUTH_INVOCADORES`) | ✔ | ✔ 403 a otra identidad | Que la identidad del backend sea la esperada |
| Tamaño máximo de la solicitud, del JSON y de las fotos | ✔ 413/400 antes de Chromium | ✔ | Límite de 32 MiB del frente HTTP/1 |
| Contrato de datos (partición, claves, tipos, textos) | ✔ `contrato.test.ts` | ✔ | — |
| Fotos: firma real, dimensiones, píxeles, cantidad, anunciadas | ✔ | ✔ | — |
| Chromium: sin red, metadatos, loopback, `file://`, WebSocket | ✔ `aislamiento.test.ts` | ✔ 20/20 `probar-aislamiento-chromium` | Metadatos REALES y salida real (sonda en job) |
| Usuario sin privilegios, sin capacidades, sistema de archivos de solo lectura, `/tmp noexec` | — | ✔ uid 1000, CapEff 0, `/app` de solo lectura, `/tmp` no ejecutable | Equivalentes de gVisor/microVM |
| Procesos huérfanos y zombis | ✔ | ✔ 0 tras cerrar, `tini` como PID 1 | — |
| Archivos temporales | — | ✔ tras cerrar el navegador solo queda la caché de fuentes del sistema (108 KB); sin perfiles ni datos del documento | Sistema de archivos efímero |
| Cancelación y turno | ✔ `cancelacion.test.ts` (nuevo) | ✔ | — |
| Datos personales en logs | ✔ | ✔ backend 51/51 **sin excepciones**; renderizador solo campos técnicos | Revisar en Cloud Logging tras la primera descarga |
| Manejo de errores (códigos cortos, sin trazas ni rutas) | ✔ | ✔ 51/51 | — |
| Auditoría obligatoria antes de entregar | ✔ | ✔ si falla la auditoría: 503 y sin documento | — |
| Dependencias vulnerables | renderizador: **0** (`npm audit`) | — | — |
| Sandbox de Chromium en gen2 | — | No arranca con sandbox (esperado) | Probar en gen2 (sonda en job) |

**Dependencias del backend.** `npm audit --omit=dev` informa 11 vulnerabilidades: 2 críticas, 5 altas y 4 moderadas (multer, body-parser, proxy-addr, cross-spawn, typeorm, ws…).

- **No las introduce el PDF:** el `package-lock.json` de la rama es el mismo que el de producción (06ecd19), porque Chromium se añadió en la fase 5 y se quitó en la 6.
- **Ya están hoy en producción.** Conviene una intervención propia de actualización de dependencias.

**Pruebas preparadas para Cloud Run** (`test/qa/pdf-export/verificar-renderizador-cloud-run.cjs`, no ejecutadas):

- **`--externo --url`:** sin token, con la identidad del operador y en `/v1/render`, se espera 403 (o 404 si el ingreso es `internal`).
- **`--comandos-job`:** la MISMA sonda de aislamiento, como job de Cloud Run con la imagen, la identidad y la salida del renderizador.
  - Corre en gen1 sin sandbox y en gen2 con sandbox.
  - Añade metadatos desde el proceso (la identidad debe ser la cuenta sin roles), salida a Internet (S1 o S2), acceso al JWKS de Google y variables sensibles.
- **`--analizar`:** evalúa la salida.
- **Estado:** validado de punta a punta con el contenedor local. Allí solo falla la identidad, porque Docker no tiene servidor de metadatos.

### 14.5 Red e IAM: propuesta definitiva (no aplicada)

**Situación actual** (lectura del 2-dic-2026):

| Recurso | Estado |
|---|---|
| VPC | `default` con la subred `default` 10.128.0.0/20, sin Private Google Access |
| Backend | Conector `organigrama-connector` (10.8.0.0/28, e2-micro, 2–10 instancias) con salida `all-traffic` |
| Cloud NAT | `organigrama-egress` en `organigrama-router`, para **todas** las subredes |
| Firewall de salida | Sin reglas |
| Identidad del backend | La cuenta de cómputo por defecto, **compartida por los 9 servicios Cloud Run del proyecto**: novex, producto, carga-lms, automatización GIF y los frontends |
| Roles de esa cuenta | `run.developer`, `iam.serviceAccountUser`, `cloudsql.editor`, `artifactregistry.writer` y `logging.logWriter`, a nivel de proyecto |
| Servicios que salen por la VPC | **Solo `organigrama-backend`** |

**Propuesta:**

| Aspecto | Propuesta |
|---|---|
| Cuenta de servicio | `organigrama-pdf-renderer@it-fab-contenido-edu-5.iam.gserviceaccount.com`, **sin ningún rol**. Sin acceso a Cloud SQL, Secret Manager, buckets ni credenciales del backend. |
| Quién la usa | Quien despliega: `roles/iam.serviceAccountUser` **solo sobre esta cuenta**. |
| Invocación | `roles/run.invoker` **solo sobre el servicio** para la identidad del backend, y `RENDER_AUTH_INVOCADORES` con esa misma identidad (doble control: frente IAM y verificación propia). |
| Acceso público | `--no-allow-unauthenticated`; nunca `allUsers` ni `allAuthenticatedUsers`. |
| Ingreso | **`--ingress internal`, preferente.** El backend ya sale por la VPC con `all-traffic`, y es el **único** servicio del proyecto que lo hace. Con ingreso `internal`, los otros 8 servicios que comparten la identidad del backend **no llegarían** al renderizador aunque esa identidad sea invocadora. La documentación de Google no confirma de forma explícita este caso (conector con `all-traffic` hacia otro servicio Cloud Run), así que **se verifica en el paso 5 del despliegue**. Si no funciona: `--ingress all` más IAM más verificación propia (lo documentado en la fase 6), con el riesgo residual descrito abajo. |
| Salida, inicio (S1) | Salida por defecto, sin VPC. El documento no puede salir (controles 4 y 5); el proceso Node sí podría. |
| Salida, estado final (S2) | *Direct VPC egress* `all-traffic` a una **subred nueva y dedicada** (/26) con Private Google Access, la **etiqueta de red** `pdf-renderer` y reglas de firewall de salida por etiqueta: permitir solo el rango de las API de Google necesario para el JWKS y denegar el resto. Hace falta una subred propia porque el Cloud NAT actual da salida a **todas** las subredes: entrar en la subred del backend o en `default` heredaría Internet. Conviene no cambiar el NAT compartido. |
| Reutilizar recursos existentes | Para S1 no hace falta red. Para S2 se reutilizan la VPC `default` y la región; **no** se reutiliza el conector del backend, que tiene NAT y sirve a otro servicio. |
| Metadatos | No se pueden bloquear en Cloud Run. Contención: el documento no los alcanza (probado), la cuenta no tiene roles y la sonda del job lo comprueba con el servidor real. |

**Riesgo relacionado con el PDF: la identidad compartida del backend.**

- **Qué pasa:** autorizar la cuenta de cómputo como invocadora autoriza a los 9 servicios.
- **Impacto acotado:** el renderizador no tiene datos ni credenciales. Lo peor que podría hacer un servicio comprometido es generar documentos (costo o saturación); con `max-instances=2` queda limitado.
- **Mitigación sin tocar el backend:** el ingreso `internal`.
- **Lo que no se resuelve aquí:** `run.developer` e `iam.serviceAccountUser` de esa cuenta permiten modificar cualquier servicio del proyecto, también el propio backend. Es un riesgo **previo** e independiente del PDF.
- **Recomendación:** migrar el backend a una cuenta dedicada, como intervención aparte. **No bloquea** el PDF si el ingreso `internal` se confirma. Si no se confirma, conviene hacer esa migración antes de conceder permisos de PDF.

**Costos adicionales:**

| Recurso | Costo |
|---|---|
| Renderizador | 0 USD dentro del nivel gratuito para 100–1000 PDF/mes; ~1,4 USD/mes para 10 000 (§11) |
| Imagen | ~0,04 USD/mes |
| S1 | Sin costo |
| S2 | Subred, *Direct VPC egress* y reglas de firewall sin costo fijo; tráfico mínimo (JWKS) |
| Conector | Ninguno nuevo |

**Comandos previstos** (**[A]**, no ejecutados; los de despliegue están en §12):

```bash
# Cuenta sin roles y permiso de uso solo para quien despliega
gcloud iam service-accounts create organigrama-pdf-renderer --display-name="Organigrama · renderizador PDF (sin roles)"
gcloud iam service-accounts add-iam-policy-binding organigrama-pdf-renderer@it-fab-contenido-edu-5.iam.gserviceaccount.com \
  --member="user:<quien despliega>" --role="roles/iam.serviceAccountUser"
# Despliegue (§12 paso 3) con ingreso interno
gcloud run deploy organigrama-pdf-renderer … --ingress=internal --no-allow-unauthenticated
gcloud run services add-iam-policy-binding organigrama-pdf-renderer --region=us-central1 \
  --member="serviceAccount:550902908078-compute@developer.gserviceaccount.com" --role="roles/run.invoker"
# Verificación (antes de conectar el backend)
node test/qa/pdf-export/verificar-renderizador-cloud-run.cjs --externo --url <URL>
node test/qa/pdf-export/verificar-renderizador-cloud-run.cjs --comandos-job --imagen <ref> --cuenta organigrama-pdf-renderer@…
# S2 (estado final, opcional)
gcloud compute networks subnets create organigrama-pdf-renderer --network=default --region=us-central1 \
  --range=<rango /26 libre> --enable-private-ip-google-access
gcloud compute firewall-rules create organigrama-pdf-renderer-salida-denegada --network=default --direction=EGRESS \
  --priority=1000 --action=DENY --rules=all --destination-ranges=0.0.0.0/0 --target-tags=pdf-renderer
gcloud compute firewall-rules create organigrama-pdf-renderer-salida-google --network=default --direction=EGRESS \
  --priority=900 --action=ALLOW --rules=tcp:443 --destination-ranges=199.36.153.8/30 --target-tags=pdf-renderer
gcloud run services update organigrama-pdf-renderer --region=us-central1 --network=default \
  --subnet=organigrama-pdf-renderer --network-tags=pdf-renderer --vpc-egress=all-traffic
```

**Nota sobre S2.** El rango 199.36.153.8/30 (`private.googleapis.com`) exige que `www.googleapis.com` resuelva a ese rango, con una zona DNS privada. Esa zona afecta a toda la VPC. Por eso S2 requiere un diseño de DNS propio y su autorización.

**Reversión:**

- **Renderizador:** `gcloud run services delete organigrama-pdf-renderer` (el PDF responde 503 y nada más cambia).
- **Cuenta:** `gcloud iam service-accounts delete …`.
- **Invocación:** `remove-iam-policy-binding`.
- **S2:** `gcloud run services update … --clear-network`, y luego borrar las dos reglas de firewall y la subred.
- **Jobs de la sonda:** `gcloud run jobs delete …`.

Ninguno toca el backend ni sus recursos de red.

### 14.6 Datos personales en logs

- **Hallazgo de la fase 6.** `OrgChartService.getOrgChartTree` registraba `Root seleccionado: id=… — "<nombre>"`, y el nombre también en el aviso de directores duplicados.
- **Evaluación:** es un **registro técnico innecesario**. El id basta para operar, y el nombre es un dato personal.
  - Esa ruta solo la usa el endpoint heredado `GET /api/org-chart`.
  - En producción está **deshabilitado** (`ORG_CHART_LEGACY_ENABLED=false`, leído en solo lectura), así que hoy no se emite.
- **Corrección:** se registra solo el id. La prueba `probar-fallos-renderizador.cjs` ya no tiene la excepción y exige **0 líneas con nombres** (51/51).

**Otros logs del backend con correos, fuera del PDF y sin cambios** (intervención aparte recomendada):

- `[OrgChartVersioning]` (acceso a versiones);
- `[OrgAccess]` (permisos del usuario);
- `[ProfilePhotoSync]` (correo y URL de la foto de Google);
- `[Profile] Email conflict`;
- `[DEV LOGIN]`, solo en desarrollo.

Lo recomendable es registrar el `personId` en lugar del correo.


---

## 15. Fase 8A (2/3-dic-2026): versión candidata integrada y preparación del despliegue

Todo es local: sin *push*, sin despliegues, sin recursos de Google Cloud y sin cambios en `main`. Las consultas a producción fueron solo de lectura.

### 15.1 Integración

| | Respaldo (sin tocar) | Candidata (worktree) | Commits integrados |
|---|---|---|---|
| Backend | `respaldo/pdf-renderizador-independiente-20261202-7d66964` y la rama original | `candidata/pdf-produccion-20261202` (`_integracion/candidata-backend-pdf`) | merge `--no-ff` de **06ecd19** sobre 7d66964 |
| Frontend | `respaldo/exportador-pdf-20261201-6e69af2` y la rama original | `candidata/exportador-pdf-produccion-20261202` (`_integracion/candidata-frontend-pdf`) | merge `--no-ff` de **b3d2927** sobre 6e69af2 |

**Producción verificada antes de integrar** (solo lectura, 3-dic):

- backend `organigrama-backend-robusto-06ecd19` y frontend `organigrama-frontend-robusto-b3d2927`, al 100 %;
- sin revisiones ni ramas remotas posteriores.

**Por qué un merge y no un *cherry-pick*:**

- El commit desplegado queda dentro de la candidata **con su mismo hash**: `merge-base --is-ancestor 06ecd19 HEAD` responde sí.
- La integración queda trazable en un commit propio.

**Dependencias entre commits:**

- 06ecd19 depende solo de 4edf9e3, y b3d2927 solo de 3e17843; las ramas del PDF ya incluían ambos padres.
- Ningún archivo en común con el PDF.
- Forman una **unidad funcional**: el backend añade `via: 'school-majority'` y el frontend la rotula con la escuela de la requisición.

**Equivalencia exacta** (`git patch-id` sobre los diffs):

- candidata − rama PDF = 4edf9e3→06ecd19 (y 3e17843→b3d2927);
- candidata − producción = los cambios del PDF;
- no entra nada más.

Los `node_modules` de las candidatas son *junctions* a los de los worktrees originales; las dependencias son idénticas. **Hay que retirarlas antes de borrar esos worktrees.**

### 15.2 Validación de las vacantes como unidad

| Prueba | Resultado |
|---|---|
| Backend: candidata contra producción (06ecd19), jest prueba por prueba | 1761 frente a 1625 pasan. Las mismas 17 fallas MC1. Las 66 pruebas de vacantes pasan en ambos. La única prueba de producción ausente es «`--format=pdf` se rechaza», que el PDF convierte a propósito en formato válido (c544bfe). |
| Frontend: candidata contra b3d2927, vitest | 386 frente a 375; 0 fallas. Todas las pruebas de producción pasan en la candidata; 5 aparecen **ampliadas** con el campo `pdf` (6e69af2). |
| Respuestas HTTP de las vacantes, base QA sintética (`organigrama_qa_pdf`): lista global y las 253 personas activas | 254/254 idénticas entre producción y candidata. Esa base no ejercita la mayoría: todas se ubican por `area`. |
| Escenario de la corrección (base derivada `organigrama_qa_vacantes_8a`): escuela S repartida 3–1 entre dos líderes de Fábrica y escuela T empatada 2–2, cada una con una requisición Orbit | **Sin 06ecd19** (rama PDF anterior): S sin ubicar. **Producción:** S ubicada por mayoría en el líder (`school-majority`) y T sin ubicar. **Candidata:** idéntica a producción en las 254 rutas. |
| Pila completa en el navegador: frontend + backend de producción frente a la candidata, misma base derivada | Panel «Resumen jerárquico» **idéntico**. Cabeza: «2 vacantes · 3 plazas», «Escuela Sintetica Repartida 3-1 · 1 vacante · 2 plazas» y «Sin ubicar · 1 vacante · 1 plaza». Líder: «1 vacante · 2 plazas · Ver en el mapa». |

### 15.3 Diseño congelado

- **El PDF real regenerado desde la candidata** (copia protegida) es idéntico a la referencia aprobada de la fase 7.2:
  - mismo modelo de datos;
  - mismo DOM maquetado en las 17 páginas, Fábrica e índice incluidos;
  - 5 416 504 bytes;
  - 52 enlaces internos y 52 destinos;
  - las mismas 205 fotos JPEG;
  - foto manual del Director enviada;
  - 196 personas, igual en PDF, Excel y HTML (versión 4).
- **Salida:** `datos-reales-pdf/salida/fase8a-candidata/`.

### 15.4 Textos institucionales

- Siguen siendo borradores (`aprobado: false`).
- La aprobación es un **cambio localizado** en `src/org-chart/pdf-export/pdf-texts.config.ts`: reemplazar `texto` y poner `aprobado: true` en cada clave. No se toca el constructor ni el renderizador.
- La prueba `pdf-texts.config.spec.ts` (nueva) comprueba lo siguiente:
  - las diez secciones y el anexo tienen texto, aprobación y fuente;
  - ninguno supera el límite del contrato ni contiene cifras;
  - el modelo los copia tal cual.
- Propuestas de la fase 7.3 y procedimiento: `docs/EXPORTADOR-PDF-TEXTOS.md`.

### 15.5 Cancelación bajo carga (candidata)

- **Suite del renderizador:** 50/50.
- **Con 32 procesos de carga sostenidos:** `servidor.test.ts` y `cancelacion.test.ts` pasan 3 de 3 veces.
- **Experimento con la misma carga sostenida:** el render completo tarda 5,4 s y el turno se libera en 0,1–1,1 s tras cancelar. Con el defecto, quedaba retenido hasta el render completo (§14.2).
- El renderizador de la candidata es idéntico al de 7d66964.

### 15.6 Infraestructura: procedimiento exacto (NO ejecutado; **[A]** = requiere autorización)

**Configuración aprobada conceptualmente:**

| Parámetro | Valor |
|---|---|
| CPU y memoria | 2 vCPU, 2 GiB |
| Concurrencia | 1 |
| Instancias | mín. 0, máx. 2 |
| Tiempo límite | 120 s |
| Identidad | Dedicada, sin roles |
| Acceso | Sin acceso no autenticado; ingreso `internal` |

**Restricción del usuario:** no se modifican la red compartida (`default`), el NAT `organigrama-egress` ni el conector `organigrama-connector`.

**Etapa S1: validación inicial SOLO con datos sintéticos.** El renderizador no sale por ninguna VPC (salida por defecto de Cloud Run).

```bash
P=it-fab-contenido-edu-5; R=us-central1
RSA=organigrama-pdf-renderer@$P.iam.gserviceaccount.com
# [A] 1. Identidad del renderizador, sin roles
gcloud iam service-accounts create organigrama-pdf-renderer --project=$P \
  --display-name="Organigrama · renderizador PDF (sin roles)"
# [A] 2. Solo quien despliega puede usarla (en la cuenta, nunca a nivel de proyecto)
gcloud iam service-accounts add-iam-policy-binding $RSA --project=$P \
  --member="serviceAccount:<cuenta de despliegue de Organigrama>" --role=roles/iam.serviceAccountUser
# [A] 3. Imagen (Cloud Build) en el repositorio existente
gcloud builds submit servicios/renderizador-pdf --project=$P \
  --tag=$R-docker.pkg.dev/$P/cloud-run-source-deploy/organigrama-pdf-renderer:<sha>
# [A] 4. Servicio privado (URL determinista: https://organigrama-pdf-renderer-550902908078.$R.run.app)
URL=https://organigrama-pdf-renderer-550902908078.$R.run.app
gcloud run deploy organigrama-pdf-renderer --project=$P --region=$R \
  --image=$R-docker.pkg.dev/$P/cloud-run-source-deploy/organigrama-pdf-renderer:<sha> \
  --service-account=$RSA --no-allow-unauthenticated --ingress=internal \
  --cpu=2 --memory=2Gi --concurrency=1 --min-instances=0 --max-instances=2 \
  --timeout=120 --cpu-boost --execution-environment=gen1 \
  --set-env-vars=RENDER_AUTH_MODO=google,RENDER_AUTH_AUDIENCIA=$URL,RENDER_AUTH_INVOCADORES=<SA del backend>
# [A] 5. Invocador: SOLO la identidad del backend (ver §15.7), sobre el servicio
gcloud run services add-iam-policy-binding organigrama-pdf-renderer --project=$P --region=$R \
  --member="serviceAccount:<SA del backend>" --role=roles/run.invoker
# 6. Verificación con datos sintéticos (§15.9): externa, sonda en job y documento sintético
```

**Etapa S2: configuración objetivo, obligatoria antes de procesar datos reales.** Para no tocar la red compartida, usa una **VPC propia del renderizador**, sin NAT:

```bash
# [A] 7. Red dedicada sin NAT (no se modifica 'default' ni sus recursos)
gcloud compute networks create organigrama-pdf-vpc --project=$P --subnet-mode=custom
gcloud compute networks subnets create organigrama-pdf-renderer --project=$P --region=$R \
  --network=organigrama-pdf-vpc --range=10.200.0.0/26 --enable-private-ip-google-access
# [A] 8. Salida: denegar todo y permitir solo HTTPS hacia las API de Google (JWKS).
#        Sin NAT no hay ruta a Internet; con Private Google Access, las API de Google sí.
gcloud compute firewall-rules create organigrama-pdf-salida-denegada --project=$P \
  --network=organigrama-pdf-vpc --direction=EGRESS --priority=1000 --action=DENY \
  --rules=all --destination-ranges=0.0.0.0/0
gcloud compute firewall-rules create organigrama-pdf-salida-google --project=$P \
  --network=organigrama-pdf-vpc --direction=EGRESS --priority=900 --action=ALLOW \
  --rules=tcp:443 --destination-ranges=<rangos de las API de Google: goog.json − cloud.json>
# [A] 9. El renderizador sale por esa VPC (Direct VPC egress, todo el tráfico)
gcloud run services update organigrama-pdf-renderer --project=$P --region=$R \
  --network=organigrama-pdf-vpc --subnet=organigrama-pdf-renderer --vpc-egress=all-traffic
# 10. Repetir la sonda en job con --vpc "--network=organigrama-pdf-vpc --subnet=organigrama-pdf-renderer --vpc-egress=all-traffic":
#     salida a Internet = NO; JWKS = SÍ; recursos internos de 'default' = inalcanzables.
```

**Notas de S2:**

- **Recursos internos.** La VPC nueva no tiene *peering* con `default`, así que desde el renderizador no se alcanza ningún recurso interno: Cloud SQL, VM, el conector.
- **Ingreso.** No depende de la VPC de salida del renderizador: el ingreso `internal` sigue aceptando al backend, que sale por `default`.
- **Costo:** red, subred y reglas sin costo fijo; sin NAT ni conector nuevos; tráfico mínimo (JWKS).
- **Riesgo residual:** las API de Google siguen alcanzables. Exfiltrar exigiría credenciales ajenas, porque la cuenta no tiene roles. Si se quiere cerrar del todo, hay una alternativa a decidir: S2-B, sin salida alguna, con un modo de verificación que confíe en el frente IAM de Cloud Run. Requiere un cambio de código y su aprobación.

**Reversión** (ninguna toca el backend ni la red compartida):

| Qué | Cómo |
|---|---|
| Servicio | `gcloud run services delete organigrama-pdf-renderer` (el PDF responde 503) |
| Etapa S2 | `gcloud run services update … --clear-network`, y borrar reglas, subred y VPC, en ese orden |
| Cuentas | `gcloud iam service-accounts delete …` |
| Invocación | `remove-iam-policy-binding` |

### 15.7 Identidad del backend e invocación exclusiva

**Hechos** (lectura del 2-dic; desde el 3-dic `gcloud` pide reautenticación interactiva, así que algunas lecturas quedan pendientes, marcadas con ⏳):

- `organigrama-backend` corre como la cuenta de cómputo por defecto `550902908078-compute@…`, igual que **otros 8 servicios**: novex, producto, carga-lms y automatización GIF, con sus frontends.
- **Roles de esa cuenta en el proyecto:**
  - `run.developer`;
  - **`iam.serviceAccountUser`** (actuar como **cualquier** cuenta del proyecto);
  - `cloudsql.editor`;
  - `artifactregistry.writer`;
  - `logging.logWriter`.
- **Salida por la VPC:** solo `organigrama-backend` (conector, `all-traffic`).

**Evaluación:**

1. **Quién puede emitir tokens de la cuenta compartida.**
   - Cualquier carga que corra con ella: los 9 servicios, por el servidor de metadatos, y las compilaciones de Cloud Build que la usen.
   - Cualquier principal con `iam.serviceAccountTokenCreator`, `iam.serviceAccountUser`, `owner` o `editor` sobre el proyecto o la cuenta (⏳ lista exacta).
   - **IAM no distingue entre esos 9 servicios:** todos presentan la misma identidad.
2. **El ingreso `internal` no basta.** Filtra el origen de red, no la identidad.
   - Hoy ningún otro servicio sale por la VPC.
   - Pero con `run.developer` cualquiera de los 9 puede **reconfigurarse** (o reconfigurar otro servicio) para salir por la VPC, y entonces llegaría como «interno» con un token válido.
   - También llegaría cualquier VM de `default` (⏳ inventario de VM).
3. **Una cuenta dedicada para el backend es necesaria, pero no suficiente por sí sola.**
   - Con `iam.serviceAccountUser` **a nivel de proyecto**, la cuenta compartida puede desplegar un servicio **como la cuenta dedicada** y emitir sus tokens.
   - Con `run.developer` puede intentar modificar los servicios de Organigrama; cada revisión nueva exige `actAs` sobre la cuenta del servicio.
4. **Conclusión.** La exclusividad solo queda **garantizada** si se cumplen las tres condiciones:
   - (a) el backend tiene una identidad dedicada y es el único invocador;
   - (b) ninguna carga de trabajo conserva `iam.serviceAccountUser` a nivel de proyecto;
   - (c) los servicios de Organigrama se despliegan con una cuenta de despliegue propia.
   - Los administradores humanos del proyecto (`owner`) conservan siempre la capacidad: es inherente.

**Propuesta** (no aplicada; cada paso **[A]**):

| Paso | Qué | Efecto sobre lo existente |
|---|---|---|
| I-1 | `organigrama-backend-run@`, identidad de ejecución dedicada. Roles mínimos: `roles/cloudsql.client` (el backend usa el socket `/cloudsql/…`) y `roles/run.invoker` **solo** sobre el renderizador. Si alguna variable del servicio referencia Secret Manager (⏳), `secretmanager.secretAccessor` **solo** sobre esos secretos. Workspace, Drive y Gemini usan credenciales propias en variables, no la identidad de ejecución. | Ninguno, hasta el paso I-3 |
| I-2 | `organigrama-deployer@`, cuenta de despliegue para `cloudbuild.production.yaml` (`gcloud builds submit --service-account`). Permisos: `run.developer` solo sobre los servicios de Organigrama, `artifactregistry.writer` sobre el repositorio, lectura del bucket privado de fotos manuales e `iam.serviceAccountUser` **solo** sobre `organigrama-backend-run@` y `organigrama-pdf-renderer@`. | El script oficial añade `--service-account` |
| I-3 | Revisión del backend con `--service-account=organigrama-backend-run@…`, sin tráfico y con etiqueta. Validar en la etiqueta todo: mapa, vacantes, Planta, fotos, videos de Drive, Workspace, CV, Gemini, HTML, Excel y PDF. Luego mover el tráfico. | **Reversión al instante**: la revisión anterior sigue con la cuenta compartida |
| I-4 | Renderizador con `RENDER_AUTH_INVOCADORES=organigrama-backend-run@…` y `run.invoker` solo para esa cuenta. | — |
| P-1 | **A nivel de proyecto, con los responsables de los otros servicios:** quitar `iam.serviceAccountUser` de proyecto a la cuenta compartida y darle `iam.serviceAccountUser` **sobre sí misma**, para que sus despliegues sigan funcionando. Opcional: reemplazar su `run.developer` de proyecto por permisos por servicio. | Afecta a cómo despliegan los otros equipos; requiere coordinación |

**Validación de la exclusividad** (con datos sintéticos, tras P-1):

1. **Desde un job que corra con la cuenta compartida:**
   - token de identidad para el renderizador → 403 (no es invocadora);
   - `gcloud run deploy … --service-account=organigrama-backend-run@` → `PERMISSION_DENIED` (`actAs`);
   - `gcloud iam service-accounts get-id-token`/`generateIdToken` de la cuenta dedicada → 403.
2. **Desde fuera de la VPC:** cualquier llamada → 404/403 (ingreso `internal`).
3. **Desde el backend etiquetado:** `GET /v1/estado` → 200, y la línea `render` del renderizador con `invocador=organigrama-backend-run@…`.

**Sin el paso P-1**, la exclusividad **no puede garantizarse**. No se adopta automáticamente ninguna alternativa, como ingreso externo con IAM; cualquiera requiere aprobación.

**Contexto del riesgo.** La misma cuenta compartida ya puede hoy modificar el propio backend de Organigrama, que tiene acceso a la base real. El renderizador no tiene datos ni credenciales. P-1 reduce un riesgo **previo** del proyecto, no solo el del PDF.

### 15.8 Vulnerabilidades del backend (`npm audit --omit=dev`, candidata)

| Paquete (instalado) | Gravedad | Corregido en | ¿Alcanzable hoy? | ¿Flujo PDF? |
|---|---|---|---|---|
| body-parser 2.2.2 (express 5.2.1) | alta: DoS con bytes tras un cuerpo comprimido; baja: límite inválido | ≥ 2.4.0 | **Sí:** Nest registra JSON y *urlencoded* globalmente, antes de la autenticación | No: `GET /export/pdf` sin cuerpo; mismo riesgo que cualquier ruta |
| qs 6.15.1 | moderada (×4): DoS en `stringify`, límite de arreglos con `comma`, `isBuffer` | ≥ 6.16.1 | **Parcial:** `urlencoded` extendido usa `qs.parse`. Las de `stringify` y `comma` no se usan | No |
| multer 2.1.1 (@nestjs/platform-express 11.1.19) | alta ×4, moderada, baja: DoS por nombres de campo | multer ≥ 2.5.0 / platform-express ≥ 11.1.28 | **No:** no hay rutas con `FileInterceptor`; multer solo actúa en esas rutas | No |
| proxy-addr 2.0.7 | crítica: suplantación de IP con subredes de confianza IPv4 mapeadas | ≥ 2.0.8 | **No:** no se configura `trust proxy` | No |
| cross-spawn 7.0.6 (typeorm → glob → foreground-child) | crítica: inyección de comandos **en Windows** con archivos .bat | ≥ 7.1.0 | **No:** ruta de la CLI de typeorm; producción es Linux | No |
| ws 8.21.1 (@google/genai) | alta: DoS por respuestas *pong* | ≥ 8.23.0 | **No:** solo cliente hacia la API de Gemini; no hay servidor WebSocket | No |
| typeorm 0.3.28 | moderada: inyección SQL en `orderBy` **MySQL/MariaDB**; inyección en `migration:generate` | ≥ 0.3.32 | **No:** PostgreSQL; la CLI de migraciones no está en producción | No |
| brace-expansion 2.1.0, minimatch 9.0.9, glob 10.5.0 | alta y moderada: DoS por patrones | 2.1.7 / ≥ 11.0.8 / ≥ 13.0.7 | **No:** patrones fijos del código (carga de entidades) | No |
| @nestjs/platform-express 11.1.19 | alta (por multer) | ≥ 11.1.28 | Ver multer | No |

**Conclusión:**

- **Ninguna es explotable en el flujo PDF nuevo.**
  - La ruta es `GET` sin cuerpo.
  - El backend envía el multipart con `fetch`/undici.
  - El renderizador tiene **0** vulnerabilidades y no usa express, body-parser ni multer.
- **No bloquean el PDF.** Todas existen hoy en producción con el mismo `package-lock.json`.
- **Prioridad en una intervención aparte:**
  - (1) body-parser y qs: actualización de parche de express/body-parser, alcanzables antes de la autenticación;
  - (2) @nestjs/platform-express ≥ 11.1.28: no es alcanzable, pero el cambio es menor;
  - (3) el resto, con la revisión normal de dependencias.

### 15.9 Verificaciones obligatorias del renderizador desplegado

Primero **solo con datos sintéticos**. Los datos reales no se habilitan hasta superar todas. Herramienta: `test/qa/pdf-export/verificar-renderizador-cloud-run.cjs`.

| # | Verificación | Cómo | Criterio |
|---|---|---|---|
| 1 | Autenticación real entre servicios | Backend etiquetado (identidad dedicada) → `GET /v1/estado` | 200; log `invocador` = cuenta dedicada |
| 2 | Restricciones IAM | `--externo --url`, sin token y con la identidad del operador | 403 en todo |
| 3 | Ingreso `internal` | Desde fuera de la VPC (equipo del operador) | 404/403. Si el backend recibe 403/404, no se cambia a externo sin aprobación (§15.7) |
| 4 | Rechazo de identidades no autorizadas | Job con la cuenta compartida que pide un token para el renderizador | 403 del frente IAM, o de la verificación propia si llegara |
| 5 | Aislamiento respecto a otros servicios | Tras P-1: despliegue y emisión de tokens como la cuenta dedicada desde la cuenta compartida | `PERMISSION_DENIED` |
| 6 | Servidor de metadatos | Sonda en job | La identidad es `organigrama-pdf-renderer@`; el documento no alcanza metadatos |
| 7 | Salida de red | Sonda en job, en S1 y en S2 | S1: Internet sí (documentado). S2: Internet **no**, JWKS **sí** |
| 8 | Recursos internos | Sonda en job en S2 | Sin alcance a `default`: conector, Cloud SQL privado, VM |
| 9 | Sandbox en gen2 | Job gen2 con `PDF_CHROMIUM_NO_SANDBOX=false` | Si arranca, activar gen2 con sandbox (cambio aprobado aparte) |
| 10 | Sin acceso a Cloud SQL, Secret Manager ni buckets | Sonda en job (`accesoDenegado`): solo lecturas con su propio token | 401/403 en las tres |
| 11 | Rendimiento | Documento sintético (197 personas, fotos en alta resolución) desde el backend etiquetado | En frío < 20 s y en caliente < 15 s; memoria del renderizador < 1,5 GiB |
| 12 | Cancelación | Cortar una solicitud a los 0–200 ms | `render_rechazado` `PDF_CANCELADO` y turno libre en < 1 s; la siguiente solicitud recibe 200 |
| 13 | Logs | Cloud Logging de ambos servicios tras 1–12 | Sin nombres, correos ni URL de fotos |


---

## 16. Fase 8B (3-dic-2026): finalización funcional del exportador PDF

Trabajo solo en local y QA. Sin despliegues, sin *push* y sin cambios en Google Cloud ni en producción.

### 16.1 Textos institucionales

- **Commit bf6a38d.** Los diez textos del responsable del proyecto quedan en `pdf-texts.config.ts`, con `aprobado: false`: el sello «Borrador · por validar» se mantiene.
- **Sin cambios** en el motor, la plantilla ni las denominaciones visibles.
- **Documento real** (copia protegida, `datos-reales-pdf/salida/fase8b-revision/`): idéntico a la referencia aprobada de la fase 7.2 **salvo** los diez párrafos descriptivos y la fecha de corte.
  - Misma letra, sin reducción automática, y 0 avisos de maquetación.
  - Comparación visual: `datos-reales-pdf/capturas/comparacion-textos-fase72-vs-fase8b.html`.

### 16.2 Entorno QA completo de la candidata

| Componente | Dirección | Detalle |
|---|---|---|
| Frontend | http://localhost:5184 | `candidata-frontend-pdf` con Vite (desarrollo) |
| Backend | http://localhost:3084 | `candidata-backend-pdf/dist`, cwd `qa-pdf-servicio/backend-cwd` |
| Renderizador | 127.0.0.1:3040 | Contenedor `organigrama-renderizador-qa`, endurecido |
| Base QA | 127.0.0.1:5436 | `organigrama_qa_pdf`, sintética, marcada `organigrama.environment=qa` |
| Fotos | http://127.0.0.1:5199/qa-fotos/ | Retratos sintéticos |

**Cuenta con los tres permisos:** `qa_sintetico_export_ambos@cun.edu.co` (persona 900113).

- Permisos concedidos con el script oficial `grant-directory-export --format=all`.
- Acceso por la pantalla de inicio, en el formulario «Acceso dev», que solo aparece en desarrollo y si la base está marcada como QA. El backend nunca habilita `dev-login` contra producción (`DevLoginSafetyService`).

**Pruebas en navegador real:**

- `probar-boton-ui.cjs`: 13/13.
  - Cuenta solo PDF y cuenta solo Excel/HTML.
  - Estado de generación, `aria-busy`, doble clic que produce una sola solicitud y descarga válida.
  - Permiso revocado con la sesión abierta: mensaje y desaparición del botón.
- Prueba con la cuenta de los tres permisos: 11/11.
  - Inicio de sesión real y los tres botones.
  - Descargas de Excel, HTML y PDF y estado de generación.
  - Con el renderizador detenido: «No se pudo generar el PDF en este momento. Intenta de nuevo más tarde.», y los botones siguen disponibles.
  - Recuperación al volver el renderizador.

### 16.3 Permiso y migración

- **Permiso:** `ORG_DIRECTORY_EXPORT_PDF`, en la tabla `core.person_permission`. Es independiente de `ORG_DIRECTORY_EXPORT_HTML`, `ORG_DIRECTORY_EXPORT_XLS` y `ORG_ADMIN`.
- **Migración 041** (`migrations/041_org_chart_directory_export_audit_pdf.sql`): **aplicada en QA, no en producción.** Probada en una copia desechable de QA:
  1. ejecutarla de nuevo no cambia nada (idempotente);
  2. la reversión se impide mientras haya filas `pdf`;
  3. sin la 041, registrar `pdf` viola el CHECK; por eso el PDF falla de forma segura (503 y sin documento);
  4. volver a aplicarla restablece el formato.
- **En producción:** con aprobación, **antes** de conceder `ORG_DIRECTORY_EXPORT_PDF` (§12, paso 6).

### 16.4 Fotografía del Director

- **Estado (4-dic-2026, fase 8E.2):** `1144.webp` (240×240 px, 6266 bytes, idéntica a `/img/Iron.webp` del frontend de producción) está en el bucket privado (generación `1796399617799830`) y en el inventario versionado, que pasa a 7 fotos. Se aceptó la resolución de 240 px para esta versión.
- **Procedimiento definitivo** (`docs/FOTOS-MANUALES.md` §7, **[A]**):
  1. Conseguir el original autorizado. Se recomienda uno mayor que 240 px: el retrato de la Dirección se imprime a unos 60 mm.
  2. Subirlo al bucket privado `it-fab-contenido-edu-5-organigrama-release-assets/profile-photos/1144.webp`, con `cache-control: private, no-store`.
  3. Anotar la generación y el SHA256.
  4. Añadir la entrada al inventario y actualizar la prueba que fija los ids.
  5. Ejecutar `npm run test:release-assets` y desplegar el backend solo con `scripts/release/desplegar-backend-produccion.ps1`.

### 16.5 Respaldo en GitHub (comandos previstos, NO ejecutados)

**Comprobaciones previas:**

- Ninguna rama remota de los dos repositorios contiene `.github/workflows`.
- El proyecto no tiene disparadores de Cloud Build.
- Por lo tanto, publicar estas ramas **no** activa despliegues.
- Sin `gh`, no se pudieron revisar los *webhooks* del repositorio.
- Revisión de lo que se publicaría: sin claves, `.env`, fotos de personas ni datos reales. Los iconos `.webp` son emblemas del aplicativo; los únicos nombres de personas ya estaban en producción.

```bash
# Backend (desde _integracion/candidata-backend-pdf)
git push -u origin candidata/pdf-produccion-20261202
git push origin respaldo/pdf-renderizador-independiente-20261202-7d66964
# Frontend (desde _integracion/candidata-frontend-pdf)
git push -u origin candidata/exportador-pdf-produccion-20261202
git push origin respaldo/exportador-pdf-20261201-6e69af2
# Verificación
git ls-remote origin candidata/pdf-produccion-20261202 candidata/exportador-pdf-produccion-20261202
```

Ninguno toca `main` ni crea *pull requests*.
