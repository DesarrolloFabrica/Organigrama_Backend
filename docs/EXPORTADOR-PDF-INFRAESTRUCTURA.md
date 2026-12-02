# Exportador PDF · Evaluación de infraestructura (A vs. B)

> **2-dic-2026.** Evaluación con pruebas **locales**: Docker en Windows, base
> QA sintética y servidor de fotos sintéticas. No se modificó ni se creó
> ningún recurso de Google Cloud. De producción solo se **leyó** la
> configuración de Cloud Run y las métricas de tráfico de los últimos 30
> días.

- **A.** Chromium en el backend principal, con memoria aumentada a 2 GiB.
- **B.** Motor de render en un servicio de Cloud Run independiente.

## 1. Punto de partida (producción, solo lectura)

| Dato | Valor |
|---|---|
| Servicio | `organigrama-backend`, revisión `organigrama-backend-robusto-4edf9e3` al 100 % |
| Recursos | 1 vCPU, 512 MiB, CPU solo durante solicitudes (`cpuIdle`), *startup CPU boost* |
| Escala | mín. 0, máx. 100 instancias, concurrencia 80, tiempo límite 300 s |
| Ingreso | público (`INGRESS_TRAFFIC_ALL`); la autenticación la hace la aplicación |
| Tráfico (30 días) | 22 521 solicitudes (máx. 3225 en un día) |
| Tiempo facturable de instancia (30 días) | 7250 s (≈ 2 h) |
| Instancias simultáneas | máx. diario 10, promedio del máximo diario 4,6 |
| Imagen actual | ~100 MB comprimida |
| Base de datos | Cloud SQL `db-f1-micro`, `max_connections` 25; se apaga de 22:00 a 07:00 (hora de Bogotá) |

## 2. Mediciones locales

**Escenarios medidos:**
- **A:** un contenedor con 2 GiB, medido con 1 y con 2 vCPU.
- **B:** un contenedor de API (512 MiB, 1 vCPU) que nunca lanza Chromium, más
  un contenedor de render (2 GiB, 1 vCPU) que recibe los PDF.

**Carga:** 4 clientes recorren 7 endpoints habituales (`health`, `root`,
`change-token`, `search`, `summary/general-areas`, `team`, `person`) durante
30 s antes, mientras se piden **3 PDF simultáneos**, y 30 s después.

**Script:** `test/qa/pdf-export/medir-impacto-api.cjs`.

### 2.1 Latencia de la API mientras se generan PDF

| | p50 antes → durante → después | p95 de rutas ligeras durante (health · root · change-token · person) | Errores |
|---|---|---|---|
| A · 1 vCPU | 42 → **117** → 35 ms | 81 · 117 · 87 · 401 ms | 0 |
| A · 2 vCPU | 37 → 47 → 36 ms | **1126 · 1136** · 38 · **1158 ms** | 0 |
| B (API separada) | 38 → 60 → 38 ms | 33 · 67 · 87 · 62 ms | 0 |

Las rutas pesadas (`team` de 3,5–9 s y `summary` de 2–5 s) dependen sobre todo
de la base QA compartida por los contenedores y del equipo anfitrión. Varían
en todos los escenarios, B incluido.

**Lectura:**

- **A con 1 vCPU.** La API compite por la única CPU con Chromium (fotos y
  maquetación). La mediana casi se triplica mientras hay PDF en curso.
- **A con 2 vCPU.** Más CPU reduce la mediana, pero aparecen pausas de
  **~1,1 s en rutas triviales**. Es el *event loop* de Node bloqueado: el
  mismo proceso arma un HTML de ~3 MB con fotos en base64 y recibe el PDF
  (~4,5 MB) por el protocolo de depuración de Chromium, como JSON con base64.
  Más CPU no lo corrige; sacarlo del proceso de la API, sí.
- **B.** Las rutas ligeras se mantienen. La variación restante viene de la
  base y el equipo compartidos por la prueba local.

### 2.2 Generación, memoria y arranque

| | A · 1 vCPU | A · 2 vCPU | B |
|---|---|---|---|
| Arranque del contenedor (hasta `/health`) | 6,1 s | 4,0 s | 4,6 s (API) |
| Primer PDF (lanza Chromium, fotos en frío) | 17,2 s | 12,0 s | 18,0 s |
| 3 PDF simultáneos (1 en curso + cola) | 44,6 s | 32,0 s | 41,8 s |
| PDF en caliente (cada uno) | ~15 s | ~11 s | ~14 s |
| Memoria de la API durante PDF | **~1 GiB** (proceso único) | ~1 GiB | **~120 MB** (API) + ~0,3–0,95 GB (render) |

Mediciones previas de A (fase 3): con 512 MiB el PDF no termina y degrada la
API. El uso real ronda 950 MB.

**Documento real** (versión 4, 196 personas, generado sobre la copia local):
16 páginas, 3,4 MB y 12–17 s.
- **Fotos:** 6–13 s, de las que la descarga desde Google es la mayor parte.
- **Render:** 1,8–2,7 s.

### 2.3 Imagen

| Imagen | Comprimida |
|---|---|
| Backend actual (sin PDF) | ~100 MB |
| Backend con Chromium (A) | ~416 MB |
| B: API (igual a la actual) + servicio de render (Node + `chromium-headless-shell`) | ~100 MB + ~330–400 MB (estimado: misma capa de Chromium, sin las dependencias de Nest) |

En A, todas las instancias de la API (las 10 del pico diario) arrancan con la
imagen de 416 MB, aunque casi ninguna solicitud sea un PDF. En B solo la paga
quien pide un PDF.

## 3. Seguridad del motor Chromium

### 3.1 Sandbox

| Prueba (imagen QA, usuario `node`, `probar-aislamiento-chromium.cjs`) | Resultado |
|---|---|
| Con sandbox, seccomp por defecto de Docker | **No arranca** (falla el zygote: sin namespaces) |
| Sin sandbox | OK |
| Sin sandbox y contenedor endurecido (`--read-only` + tmpfs `/tmp`, `--cap-drop ALL`, `no-new-privileges`, `--pids-limit 256`) | **OK** (1,8 s) |
| Con sandbox y contenedor endurecido | No arranca |

En Cloud Run no se pueden pasar opciones de seccomp. No se espera que el
sandbox funcione en la primera generación (gVisor). En la segunda generación
(microVM) podría hacerlo con namespaces de usuario. **Ninguna de las dos está
verificada**: requiere un servicio de prueba.

### 3.2 Riesgo real de Chromium sin sandbox

El bloqueo de red (contexto `offline`, `route` que aborta peticiones y CSP sin
conexiones) impide que **la página** salga a Internet. No protege si se
explota una falla del propio Chromium.

**Qué procesa Chromium:**
- HTML propio, generado y escapado por el servidor: riesgo bajo;
- **imágenes de origen externo**: fotos de `lh3.googleusercontent.com`, fotos
  subidas por usuarios y fotos manuales.

Las imágenes se decodifican en el renderer, tanto en `<img>` como en el canvas
de optimización. Una falla de un decodificador (por ejemplo la de libwebp de
2023, CVE-2023-4863) en un Chromium sin sandbox **ejecuta código con los
privilegios del contenedor**.

**Qué alcanza ese código en cada alternativa:**

| Activo al alcance | A (en la API) | B (servicio aparte) |
|---|---|---|
| Credenciales de Cloud SQL (escritura sobre `core`, compartida por unas 20 aplicaciones) | **Sí** (entorno del proceso) | No |
| `AUTH_JWT_SECRET` (permitiría firmar sesiones), claves de Google y de Drive | **Sí** | No |
| Token de la cuenta de servicio en el servidor de metadatos | **Sí**: la del backend | Sí, pero la de un servicio **sin roles** |
| Datos de otras solicitudes en memoria | **Sí** | Solo los del documento en curso |
| Salida a red | Sí | Sí (Cloud Run no la bloquea sin VPC); pero sin secretos que exfiltrar |

**Mitigaciones válidas para ambas alternativas:**
- usuario no root (ya está);
- tiempo máximo por documento y cola limitada (ya están);
- contenedor de solo lectura con `/tmp` en tmpfs y sin capacidades (probado,
  funciona);
- lista de hosts de fotos (ya está);
- **mantener Chromium actualizado**, reconstruyendo la imagen con cada
  versión de Alpine;
- opcional: decodificar y recodificar las fotos fuera de Chromium.

## 4. Comparativa

| Criterio | A · Chromium en el backend (2 GiB) | B · Servicio de render aparte |
|---|---|---|
| Memoria y CPU | **Todas** las instancias de la API a 2 GiB; 1 vCPU insuficiente (la API se degrada ~3×); 2 vCPU no evita pausas de ~1 s | API sin cambios (512 MiB, 1 vCPU); render con 2 GiB y 1 vCPU, solo cuando hay PDF |
| Imagen | 416 MB para todo el backend | API ~100 MB (igual); render ~330–400 MB aparte |
| Arranque en frío | Más lento para **todas** las instancias por el tamaño de la imagen; Chromium se lanza solo al primer PDF | API igual que hoy; el primer PDF paga el arranque del render (~5 s más el lanzamiento de Chromium) |
| PDF en caliente | ~11–15 s | ~14 s, más el viaje API → render (~1 MB de fotos) |
| Endpoints habituales durante PDF | Degradados en la instancia que genera | Sin impacto de CPU ni de *event loop* |
| Solicitudes simultáneas | 1 render por instancia y 2 en cola; Cloud Run reparte los PDF entre instancias que también atienden la API | Render con concurrencia 1 y máximo de instancias acotado; la API espera sin bloquearse |
| Escalamiento | Cada instancia de la API puede lanzar su Chromium (hasta ~950 MB cada una) | Escala solo el render; tope de instancias como control de costo y abuso |
| Aislamiento de fallos | Un render colgado o sin memoria afecta a la instancia que atiende la API | Un fallo del render da 503 `PDF_*` a quien exporta; la API sigue |
| Seguridad (Chromium sin sandbox) | La explotación alcanza credenciales de BD, secreto JWT y la cuenta de servicio del backend | Contenida en un servicio sin secretos, sin BD y con una cuenta de servicio sin roles |
| Complejidad | **Baja**: ya implementado; solo cambia la memoria del servicio | **Media**: segundo servicio, contrato API → render, autenticación entre servicios, segundo despliegue |
| Mantenimiento | Una imagen; actualizar Chromium obliga a redesplegar el backend | Dos imágenes; Chromium se actualiza sin tocar el backend |
| Costo mensual (tráfico real) | +1,5 GiB × 7250 s ≈ 10 900 GiB-s ≈ **US$0,03**; los PDF suman céntimos | Render: 100 PDF × ~20 s × (2 GiB + 1 vCPU) ≈ **US$0,06**; más ~US$0,04/mes por imagen guardada en Artifact Registry |

**Costos.** Tarifas de Cloud Run en us-central1 con facturación por
solicitud:
- CPU: US$0,000024 por vCPU-s;
- memoria: US$0,0000025 por GiB-s;
- nivel gratuito mensual: 180 000 vCPU-s y 360 000 GiB-s, **compartido por
  toda la cuenta de facturación**.

Con este tráfico, **ambas alternativas cuestan centavos al mes** y caben en el
nivel gratuito si el resto de la cuenta no lo consume. El costo no decide.

## 5. Recomendación: B, con el backend conservando el control

**Por qué B:**
1. **Seguridad.** Es el argumento principal. Chromium sin sandbox decodifica
   imágenes de terceros. En A, una falla del navegador alcanza las
   credenciales de escritura de la base compartida por unas 20 aplicaciones,
   el secreto JWT y la cuenta de servicio del backend. En B queda confinada
   en un servicio sin secretos.
2. **Aislamiento.** Medido: en A, la API se degrada (×3 con 1 vCPU) o sufre
   pausas de ~1 s (con 2 vCPU) mientras genera. En B las rutas ligeras no
   cambian.
3. **Recursos.** No obliga a subir a 2 GiB **todas** las instancias ni a
   cargar 416 MB en cada arranque en frío de la API.
4. **Costo.** Equivalente y despreciable con el tráfico real.

**Diseño propuesto** (no implementado; requiere autorización):

| Responsabilidad | Dónde |
|---|---|
| Autenticación, permiso `ORG_DIRECTORY_EXPORT_PDF`, auditoría fail-closed y control de descargas | **Backend principal** (sin cambios) |
| Lectura autorizada de datos (instantánea `REPEATABLE READ`) y estructura del documento | **Backend principal** |
| Descarga y validación de fotos (hosts permitidos, tiempos, tamaño, firma) | **Backend principal** (las credenciales y el SSRF quedan de este lado) |
| Plantilla, optimización de fotos, maquetación y PDF | **Servicio de render** |

**Contrato** (versionado):
- **Entrada:** `POST /render` con `{versionContrato, modelo, fotos (bytes originales ya validados)}`.
- **Salida:** `application/pdf`.

**Servicio de render:**
- **Acceso:** ingreso interno o autenticado; invocador solo la cuenta de
  servicio del backend (token de identidad).
- **Privilegios:** cuenta de servicio propia **sin roles**; sin base de datos
  ni secretos.
- **Recursos:** 2 GiB, 1 vCPU, concurrencia 1, máximo de instancias acotado
  (p. ej. 3), tiempo límite de 120 s.
- **Contenedor:** usuario no root, sistema de archivos de solo lectura con
  `/tmp` en memoria, y un límite de tamaño de solicitud.

En el backend, `PdfRendererService` pasaría a ser un cliente HTTP con los
mismos códigos de error (`PDF_BUSY`, `PDF_TIMEOUT`, `PDF_BROWSER_UNAVAILABLE`
y `PDF_RENDER_FAILED`). El resto del módulo no cambia.

**Alternativa intermedia, si se prefiere publicar antes.** Usar A con 2 GiB y
2 vCPU **solo como etapa temporal**:
- habilitado para pocas personas;
- con Chromium actualizado;
- con el contenedor endurecido;
- y con una fecha para migrar a B.

Sus riesgos conocidos son las pausas de ~1 s en la instancia que genera y el
alcance de una posible explotación.

## 6. Pendientes antes de decidir

- **Sandbox en la segunda generación de Cloud Run.** Verificar si funciona
  (requiere un servicio de prueba, es decir, un recurso nuevo: no autorizado).
- **Salida a red del render.** Decidir si se restringe con VPC (más
  complejidad) o si basta con que no tenga secretos.
- **Calidad de las fotos.** Las fotos de Google están guardadas como
  miniaturas de 96 px (`=s96-c`). Pedir una variante mayor solo para el PDF
  cambia el tráfico de fotos (ver EXPORTADOR-PDF.md §14).
