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
7. **Log preexistente con el nombre de la raíz** (§7). Va en otro cambio.
8. **Cuenta de ejecución del backend.** Es la de cómputo por defecto (§3.1); se recomienda una dedicada.
9. **17 pruebas MC1 que ya fallaban.** Siguen identificadas aparte (`docs/EXPORTADOR-PDF.md` §13); no ocultan regresiones, porque el diff de nombres sale idéntico.
