# Integración del buscador de skills sobre la producción con PDF (fase 7A, 6-dic-2026)

Expediente de la fase 7A. Integra el buscador de skills sobre la producción que ya incluye el exportador PDF. No contiene credenciales ni datos personales.

**Alcance autorizado:** auditar, crear ramas de integración nuevas, incorporar los commits del buscador y probar en local y en QA. **No** se desplegó, no se creó ninguna revisión, no se movió tráfico, no se hizo *push* y no se tocó producción. Este mismo archivo existe, idéntico, en las ramas de integración de los dos repositorios.

## 1. Estado inicial de producción (auditoría de solo lectura, 6-dic-2026 ~13:20 Bogotá)

Proyecto `it-fab-contenido-edu-5`, región `us-central1`.

| Servicio | Revisión al 100 % | Etiqueta | Imagen |
|---|---|---|---|
| `organigrama-backend` | `organigrama-backend-robusto-b710a70-final` | `pdf-publicacion` | `organigrama-backend@sha256:52f132170df170f8e680ec138158c7e09d3a3b57c085642f2ecf13aa10aec8e4` (tag AR `b710a70e969515397c3513c7dec06a8748230bcb`) |
| `organigrama-frontend` | `organigrama-frontend-robusto-c5409a6` | `pdf-candidata` | `organigrama-frontend@sha256:a0eebdcaac865b81c317bb4bd9f64f7c15d2d1de33258af25caa92ca359c8f5f` (tag `robusto-c5409a6`) |
| `organigrama-pdf-renderer` | `031997b-gen2-s2-compartida` | — | `sha256:232fb7c8bc1a1e138c1c3ab0e7509a50be0b2288d179aaa612602f1f04f79f7a` (tag `031997b`) |

- Backend: `robusto-06ecd19-segura` al 0 % con la etiqueta `reversion-segura`. La última revisión creada y lista es `b710a70-final`.
- Desde el informe de publicación (10:51) no hubo revisiones nuevas en ningún servicio.
- **Bases productivas (SHA completos):**
  - backend `b710a70e969515397c3513c7dec06a8748230bcb` = `origin/candidata/pdf-produccion-20261202`;
  - frontend `c5409a6ba87b8889777d83f4e660e30916a939f6` = `origin/candidata/exportador-pdf-produccion-20261202`.
- **Informe de publicación del PDF:** `_integracion/qa-pdf-servicio/cloudrun-8g1/PUBLICACION-PDF-8G1.md`. Está fuera de Git y no se modificó.

### 1.1. Configuración productiva sanitizada

Se registran los nombres de las variables, nunca sus valores sensibles.

**Backend.** Plantilla del servicio = revisión `b710a70-final`:
- cuenta de servicio `550902908078-compute@developer.gserviceaccount.com`;
- 1 CPU / 512 Mi, `timeout` 300, concurrencia 80, `maxScale` 100, *startup CPU boost*;
- conector `organigrama-connector`, salida `all-traffic`, *ingress* `all`;
- secreto `organigrama-google-drive-oauth-token` montado en `/secrets`; sonda de arranque TCP 8080.
- Variables relevantes:
  - `NODE_ENV=production`, `DEV_LOGIN_ENABLED=false`, `DB_SYNCHRONIZE=false`, `DB_SSL=true`, `DB_NAME=core`;
  - `ORG_CHART_LEGACY_ENABLED=false`, `ORG_CHART_PLANTA_OVERLAY_ENABLED=true`;
  - `AUTH_JWT_SECRET` → **secreto `organigrama-auth-jwt-secret` versión 1** (referencia; el valor no se leyó);
  - `PDF_RENDER_URL` = `PDF_RENDER_AUDIENCIA` = URL del renderizador, `PDF_RENDER_AUTH=metadata`, `PDF_PHOTO_GOOGLE_VARIANTES=true`.
- Otras definidas, sin valor registrado: `DB_*`, `LOGIN_LOGS_DB_*`, `PERSON_VIDEO_*`, `ORG_TECHNICAL_EMAILS`, `GOOGLE_DRIVE_CV_TOKEN_PATH`, `ORG_CHART_PHOTOS_ENABLED`, `PROFILE_PATCH_TIMING`.
- No hay anotación de Cloud SQL: la base `core-database` (proyecto `-edu-6`) se alcanza por IP a través del conector.

**Frontend:** `VITE_API_BASE_URL` y `VITE_GOOGLE_CLIENT_ID` (de compilación). `VITE_ORG_CHART_VERSION_ADMIN_EMAILS` va vacía, así que rige la lista por defecto: solo `desarrollofabrica`.

**Renderizador:**
- cuenta de servicio propia, 2 CPU / 2 Gi, concurrencia 1, `maxScale` 2, gen2, `timeout` 120;
- red `organigrama-pdf-s2`, *ingress* `internal`, `PDF_CHROMIUM_NO_SANDBOX=false`;
- `RENDER_AUTH_INVOCADORES` con 1 valor.

**Diferencias con el despliegue anterior al PDF:**
- `AUTH_JWT_SECRET` pasa de variable a referencia de Secret Manager;
- 4 variables `PDF_*` nuevas;
- migración 041 aplicada;
- permiso PDF solo para `desarrollofabrica`.

### 1.2. Validación del PDF en producción (evidencia de Cloud Logging, solo lectura)

- 15:50:02 UTC: 401, la sonda del operador.
- 16:19:30 UTC: `GET export/pdf` → 200 en 20,6 s. Llamada al renderizador: 200 en 10,9 s.
- Registro de aplicación: `format=pdf rows=198`, 18 páginas. 198 fotos solicitadas, 195 incrustables y 3 sin foto.
- 0 errores del backend desde el corte.
- **No verificado:** la fila `pdf/SUCCESS` de la auditoría en la base productiva. No se consultó la base de producción.
- **Pendientes del informe:**
  - prueba funcional del usuario con su sesión;
  - permisos PDF para las otras 6 cuentas;
  - devolver la base a su horario;
  - limpieza de las revisiones `paso1` y `sinclave`.
  - **Ninguno se ejecutó en esta fase.**
- **Relectura al cierre de la fase (~14:35 Bogotá):**
  - tráfico, etiquetas y últimas revisiones iguales;
  - ninguna descarga PDF productiva nueva después de las 16:19 UTC;
  - 0 errores del backend.

## 2. Ramas de integración

| Repositorio | Rama | Base | Worktree |
|---|---|---|---|
| Backend | `integracion/pdf-skills-20261206` | `b710a70e969515397c3513c7dec06a8748230bcb` | `_integracion/backend-pdf-skills` |
| Frontend | `integracion/pdf-skills-20261206` | `c5409a6ba87b8889777d83f4e660e30916a939f6` | `_integracion/frontend-pdf-skills` |

- No se usó `main`.
- No se modificó ninguna rama existente: ni las del PDF ni las de skills, `feat/localizar-persona-arbol-20261204`.
- No se hizo *push*.

## 3. Commits incorporados y correspondencia de SHA

`git cherry-pick -x`, en orden. Cada commit nuevo tiene el **mismo `patch-id`** que su original.

### Backend

| # | Original | Nuevo | Contenido |
|---|---|---|---|
| 1 | `0ff73f2d908ea0d013ebed322eb37cb73bfb7f53` | `4cf3e317c92437285c0407c009b5fb242a719e74` | Ubicaciones de una persona en el árbol |
| 2 | `9f03bb2b3f2bbe7e3b242425dece295ee6075511` | `c9d39b3703b1edf7d9dd0c94759b6466edd02e20` | Buscador de skills en el árbol |
| 3 | `ab1a420ab1a1254de69360e01ccd2208fc981c85` | `a898f08865cd6a26c69c91f0b7eff737772b497c` | Expediente (fase 5) |
| 4 | `d2be7d9907d574d46379aa86fcab84db68e1f1ce` | `f5e211bdb528e6cad234707f3451b3a58ab47507` | Restricción de integración con el PDF |
| 5 | `db84a14734fe33b2953c7fc73339394d34b66a11` | `00ddda936a7c5a5e24516c6fee4c0a6dd893f8b9` | Documentación de la fase 6 |

### Frontend

| # | Original | Nuevo | Contenido |
|---|---|---|---|
| 1 | `223fab2eb8d8b55d9b1f3a8ccab61e2a4b08d596` | `d13d36a2a527a5d42329fc414e53e36613004eed` | Localización de personas |
| 2 | `fc44665a716b35f8b2ecd2a350d1e8fb35b1f5ff` | `eb3d13df25c4be20ccd82e25718c5af4ecbcf96d` | Buscador de skills |
| 3 | `3fa8e08d60dfdb14fa6c4407636b4a43ffe12685` | `7f0021fcb0e94dfdf388631a963fceed6acdd27b` | Tooltip de etiquetas truncadas |
| 4 | `32960f947164833db1f7be3f492d858b682576e0` | `cce0edc7ecedf768eca3b922c44213fc7fa8435e` | Documentación (fase 5) |
| 5 | `73162ba0f04fe8fc272185d63e1b77a652b55e84` | `00233019cbb7ef91d689782c53d8556f7d7631ff` | Restricción de integración con el PDF |
| 6 | `b66cae6cea4eaf4efe445803e31d6a837b57a4e9` | `59369c2ecf47d121cb09316aac39bb0746fb28bb` | Puente explorador ↔ árbol |
| 7 | `b95221d810479ccfb0f7a458f43f7899e08a9c48` | `be81d50ca98b03cc26ddbb0585fed09473a6db22` | Documentación (fase 6) |

Después se añadió **un commit de documentación por repositorio**: este expediente y la actualización de `CONTINUIDAD-ORGANIGRAMA.md` (backend) o del expediente del buscador (frontend). No hay ajustes de compatibilidad en el código.

## 4. Conflictos y resoluciones

- **No hubo conflictos.** Los 12 *cherry-picks* se aplicaron sin intervención: no se usó `ours`/`theirs` ni se editó nada a mano.
- Se revisaron los archivos compartidos:
  - `org-chart.module.ts` sigue importando `OrgChartPdfExportModule` y añade `OrgChartPersonLocationService` y `CompetencyTreeSearchService`;
  - `org-chart.controller.ts` conserva sus servicios y suma las rutas `competency-tree-search`, `competency-tree-skills` y `person/:personId/locations`. La ruta de ubicaciones va antes de `person/:id`;
  - `org-chart-export.http.spec.ts` y `vacancies/org-chart-vacancies.http.spec.ts` solo añaden los dos proveedores de skills a su módulo de prueba;
  - `orgChartService.ts` (frontend): `requestOrgChartExport` y la ruta `/api/org-chart/export/pdf` no cambian. `getJson` ahora lanza `OrgChartHttpError`, que extiende `Error` con el mismo mensaje; la descarga del PDF no usa `getJson`;
  - `OrgChartHeader.tsx`, `queryKeys.ts`, `index.css`, páginas y *layout*: solo añadidos de skills. La barra de exportación (`OrgChartDirectoryExportBar`) no cambia respecto a producción.
- **Cambios fuera del alcance:** ninguno.

## 5. Evidencia de que se conserva la base productiva

| Comprobación | Backend | Frontend |
|---|---|---|
| `merge-base --is-ancestor <base> HEAD` | sí (`b710a70`) | sí (`c5409a6`) |
| `diff(base, HEAD)` = `diff(06ecd19 o b3d2927, punta de skills)` (`patch-id`) | idéntico | idéntico |
| `diff(punta de skills, HEAD)` = `diff(06ecd19 o b3d2927, base del PDF)` (`patch-id`) | idéntico | idéntico |
| Archivos cambiados respecto a producción | 25 (4 816+, 21−) | 40 (5 751+, 28−) |

**Sin cambios respecto a producción** (0 archivos):
- `servicios/` (renderizador), `migrations/`, `scripts/`, `release-assets/`;
- `cloudbuild.production.yaml`, `Dockerfile`, `package.json` y `package-lock.json`, `.github`;
- `src/auth`, `src/database`, `src/org-chart/pdf-export`, `src/org-chart/html-export`, `src/org-chart/photos`, `src/org-chart/workforce-events`;
- el servicio de vacantes y los exportadores Excel / HTML / PDF;
- en el frontend: configuración de Vite y TypeScript, `.env*`, Dockerfile y la barra y el servicio de exportación.

**Archivos de producción modificados por skills:**
- `competency-people-search.service.ts`: expone el motor del explorador sin cambiar su lógica (`loadAuthorizedProfiles` y métodos públicos);
- controlador y módulo;
- los dos *specs* HTTP;
- `CONTINUIDAD-ORGANIGRAMA.md`.

En el frontend son los componentes del explorador, de cabecera, mapa y páginas, y `orgChartService.ts`, `queryKeys.ts` y `index.css`.

## 6. Resultados de pruebas (QA consolidado, datos sintéticos)

| Ámbito | Producción (base) | Consolidada | Lectura |
|---|---|---|---|
| Jest backend completo | 1 771 ok / 17 fallos / 29 omitidas | 1 851 ok / 17 fallos / 29 omitidas | Los 17 fallos son los **mismos** (suites MC1 ajenas). +80 pruebas de skills |
| Jest `src/org-chart` | 641 ok | 721 ok, 0 fallos | Incluye las 8 suites del PDF: 145/145 |
| `tsc --noEmit` backend | 123 errores | 123 errores, **idénticos** | Preexistentes (scripts y *specs* MC1) |
| ESLint backend (archivos cambiados) | 0 | 0 | — |
| `nest build` | — | OK | — |
| `release-assets` (verificador de fotos) | — | 11/11 | — |
| Vitest frontend | 386/386 | 437/437 | +51 pruebas de skills |
| ESLint frontend | 72 hallazgos | 72, **mismos** por archivo y regla | Preexistentes |
| `tsc -b && vite build` | — | OK | — |
| E2E skills + localización (Playwright) | — | 41/41 (ver §6.1) | — |
| HTTP del PDF (`probar-http.cjs`) | 14/14 | 14/14 | Permisos, 401, 403, descarga, cola (503 `PDF_BUSY`), HTML y Excel |
| Fallos del renderizador (14 casos) | — | 71/71 | Caído, no configurado, identidad, clave ajena, audiencia, tiempo agotado, respuesta no PDF, ocupado, frentes de Cloud Run, cancelación real, auditoría fail-closed y logs sin datos personales |
| Botón PDF en la interfaz (`probar-boton-ui.cjs`) | — | 13/13 | Visibilidad, carga, `aria-busy`, doble clic = 1 solicitud, descarga, revocación → 403 y el botón desaparece, directora sin PDF |
| Textos extremos y control negativo | — | OK | 19 páginas, 0 desbordes; el recorte reintroducido se detecta |
| Render sintético (`renderizar-sintetico.cjs`) | — | OK | 19 páginas A4, 57 enlaces y 8 fuentes |
| Pruebas del renderizador (`node --test`) | — | 50/50 | Código idéntico a `031997b` |
| Pruebas cruzadas PDF + skills | — | 9/9 | §6.2 |
| Regresión de API base ↔ consolidada | — | 1 888/1 888 idénticas | §6.3 |

### 6.1. E2E del buscador

- La primera ejecución dio 39/41. Los dos fallos venían del entorno:
  - el Vite QA arrancó sin `VITE_ORG_CHART_VERSION_ADMIN_EMAILS=qa_sintetico_directora@cun.edu.co`, que el QA de skills (5187) sí usaba;
  - sin barra de versiones, la prueba «cambio de versión» no encuentra su selector, y en «una selección nueva cancela la anterior» el aviso «Localizando…» tapa el desplegable (ver riesgo R3).
- Con la variable, los dos pasan 4/4 en repetición.
- La batería completa dio 40/41. El fallo fue la prueba 3, por el tiempo de encuadre de 5 s con la máquina cargada por otra prueba simultánea; repetida en aislamiento: 3/3.
- En total, las 41 E2E pasan con el entorno corregido.

**Cobertura de los 20 controles del buscador:** localización, ramas, varias posiciones, fichas, autocompletado, dominio y especialidad, AND, entre contextos, nombre + skills, conteos, resaltados, paginación, permisos, persistencia y limpieza, navegación entre equipos, *tooltip*, «Ver en el árbol», «Ubicar en el árbol» y «Abrir esta consulta en el explorador».
- Todos están en las 41 E2E y en las pruebas unitarias.
- El diseño aprobado se conserva: los archivos de interfaz del buscador son idénticos byte a byte a los de la rama aprobada. Las ramas difieren solo en los 5 archivos del PDF.

### 6.2. Pruebas cruzadas

Playwright, fuera de Git: `_integracion/qa-pdf-skills/e2e-cruzadas/cruzadas.spec.ts`, sobre 5191 → 3091 (base `organigrama_qa_skills`).
- Cada PDF descargado se compara con una referencia descargada por API, normalizando solo la fecha de generación.
- Se comprueba que la solicitud es exactamente `/api/org-chart/export/pdf`, sin parámetros.

| # | Escenario | Resultado |
|---|---|---|
| C1 | Buscar a una persona y descargar el PDF | OK: PDF idéntico; la ficha sigue abierta |
| C2 | Aplicar una skill y descargar | OK: PDF idéntico; el total de skills se mantiene (8) |
| C3 | Varias skills (AND) y descargar | OK: PDF idéntico; 2 *chips* y total 5 |
| C4 | Árbol → explorador → «Ver en el árbol» y descargar | OK |
| C5 | Descargar y después buscar a una persona | OK: revela 900103 en el equipo de 900101 |
| C6 | Buscadores con la descarga en curso (respuesta retrasada 6 s) | OK: la skill se resuelve mientras el botón dice «Generando PDF…»; el PDF llega idéntico. *Repetida 2/2 tras corregir la prueba: con una skill activa el buscador de personas combina nombre + skills, que es el diseño aprobado* |
| C7 | Skills sin permiso PDF (coord1) | OK: sin botón; `GET export/pdf` → 403 (auditoría `DENIED`); total 1 |
| C8 | PDF con sus permisos de competencias | OK: `desarrollofabrica` conserva universo 0 y la directora, con PDF, conserva 62 en el árbol y en el explorador (el mismo que antes de recibir el permiso) |
| C9 | Restaurar filtros tras cerrar la ficha y tras la descarga | OK: `organigrama.skillFilter.v1` no cambia y sobrevive a la recarga |

La auditoría QA del PDF registró 8 `SUCCESS` y 1 `DENIED/FORBIDDEN` en la base de skills. Ninguna funcionalidad alteró el estado, los permisos ni los datos de la otra.

### 6.3. Regresión general

`_integracion/qa-pdf-skills/herramientas/comparar-api.cjs` compara la base `b710a70` (:3094) con la consolidada (:3092) sobre la misma base `organigrama_qa_pdf`.
- 6 cuentas más «sin sesión»: directora, coordinador, administrador, sin permisos, solo PDF y `desarrollofabrica`.
- 30 personas muestreadas del árbol.
- Rutas globales:
  - salud, árbol, raíz, resúmenes y versiones;
  - vacantes y permisos de exportación;
  - búsqueda de personas y explorador de competencias;
  - HTML, Excel y perfil propio.
- Por persona: ficha, resumen, nodo, hijos, equipo, vacantes del nodo, novedades, competencias, perfil profesional y foto.
- **1 888 comparaciones, 1 888 idénticas**, mismo estado HTTP y mismo cuerpo normalizado (fechas y campos volátiles).
- `comparar-regresion.cjs` (HTML y Excel) da el mismo resultado.

**Cobertura de la regresión general:**
- **Inicio de sesión:** `dev-login` en QA; OAuth no es probable en QA.
- **Permisos:** 401/403 y universos.
- **Árbol, Planta y excepciones:** el plan de lectura es idéntico.
- **Versiones y *overlays*:** API idéntica y E2E de cambio de versión.
- **Fichas, vacantes de Orbit, resúmenes, novedades y explorador:** API idéntica.
- **Exportaciones Excel, HTML y PDF:** cubiertas.
- **Buscadores de personas y de skills:** cubiertos.
- **Fotos manuales:** inventario de 7 válido, con la 1144 (`--check-manifest` y 11/11); `release-assets` y `public` sin cambios.
- **Vídeos e identidades visuales:** el código no cambia respecto a producción (`src/org-chart/video` y `html-export`, 0 archivos).

## 7. Comparación de los PDF

Mismo conjunto de datos (`organigrama_qa_pdf`), misma cuenta (`qa_sintetico_export_pdf`), mismo renderizador QA. Base `b710a70` en :3094 y consolidada en :3092.

| Aspecto | Base | Consolidada |
|---|---|---|
| Tamaño | 4 706 956 bytes | 4 706 956 bytes |
| Páginas / tamaño | 19 · A4 apaisado (841,92 × 594,96 pt) | igual |
| Enlaces internos / destinos | 57 / 57 | igual |
| Fuentes incrustadas | 8 | igual |
| Imágenes | 376 (178 JPEG, 138 Flate, 60 máscaras alfa) | igual |
| Bytes distintos | — | **6**, todos dentro de `/CreationDate` y `/ModDate` (marca de hora) |

- Normalizada la fecha de generación, los dos documentos son idénticos byte a byte. Coinciden todos los flujos de contenido: texto, distribución, fotos, identidades, índice, portada, Dirección, coordinaciones, escuelas, Fábrica y paginación.
- Por eso el contenido visual es el mismo que el aprobado en la base.
- Las pruebas cruzadas (§6.2) comparan además el PDF descargado desde la interfaz con filtros de skills activos. Es idéntico a la referencia, y la solicitud no lleva parámetros.

## 8. Riesgos

| ID | Riesgo | Tratamiento |
|---|---|---|
| R1 | La revisión nueva hereda la **plantilla vigente** del servicio. Si alguien cambia la plantilla (por ejemplo, la intervención de seguridad 8F.2 con otra cuenta de servicio) antes del despliegue, la revisión de skills heredará ese cambio | Releer la plantilla antes de desplegar y detenerse si cambió (§9, paso 1) |
| R2 | El *script* exige que el commit esté en `origin`: hace falta *push*, todavía no autorizado | Bloqueo administrativo para la fase siguiente |
| R3 | **Defecto preexistente del buscador.** Con la barra de versiones oculta (todos los usuarios salvo `desarrollofabrica`), mientras una localización lenta está en curso el aviso «Localizando…» queda sobre el desplegable del buscador de personas e intercepta los clics. No lo introduce la integración: los archivos son idénticos a la rama de skills | Decidir si se corrige antes del despliegue. Requiere autorización: es un cambio funcional |
| R4 | El frontend no tiene *script* versionado de despliegue: `c5409a6` se construyó con `git archive` + Cloud Build a mano | Repetir el mismo procedimiento con la imagen nueva (§9) |
| R5 | El mensaje final del *script* propone pasar el 100 % directamente y menciona «fotos indexadas: 6», cuando hoy son 7 | Seguir §9: validar por etiqueta y comprobar 7 fotos |
| R6 | Sigue abierto el riesgo del renderizador compartido (informe 8G.1, R0) | Fuera del alcance de skills; no se tocó |
| R7 | Las E2E de localización son sensibles al tiempo con la máquina cargada | Ejecutarlas sin otras cargas |

## 9. Estrategia del futuro despliegue (no ejecutada; requiere autorización)

### Paso 0. Requisitos

- Autorización expresa.
- *Push* de `integracion/pdf-skills-20261206` en los dos repositorios, sin *force*.

### Paso 1. Releer producción y detenerse si algo cambió

Comprobar que siguen así:
- backend `b710a70-final` al 100 %;
- frontend `robusto-c5409a6` al 100 %;
- la plantilla del backend con `AUTH_JWT_SECRET` → `organigrama-auth-jwt-secret@v1`, las 4 `PDF_*`, la cuenta de servicio, el conector y los recursos.

### Paso 2. Backend

```powershell
.\scripts\release\desplegar-backend-produccion.ps1 -TrafficTag skills -Commit <SHA final de integracion/pdf-skills-20261206>
```

El *script* hace lo siguiente:
- recupera las 7 fotos del bucket privado y verifica su SHA256;
- construye y publica la imagen;
- crea `organigrama-backend-robusto-<sha7>` **sin tráfico**, con `gcloud run deploy --image … --no-traffic --tag --revision-suffix --update-labels`.

No pasa variables, secretos, recursos ni red: los hereda de la plantilla `b710a70-final`. **No es un bloqueo:** no sobrescribe la configuración del PDF.

### Paso 3. Frontend

- Construir en Cloud Build la imagen `organigrama-frontend:robusto-<sha7>` desde un `git archive` del SHA final, con el mismo `Dockerfile` y los argumentos por defecto (API de producción, *client ID* y versionamiento por defecto).
- Después: `gcloud run deploy organigrama-frontend --image=<digest> --no-traffic --tag=skills --revision-suffix=robusto-<sha7>`.

### Paso 4. Verificación al 0 % (por la URL de etiqueta)

Comparar la nueva revisión con `b710a70-final` por nombre de variable y referencia de secreto: deben coincidir.

Sondas sin sesión:
- `/api/health/live` → 200;
- `export/pdf` y `export/permissions` → 401;
- `dev-login` → 404;
- `competency-tree-search` y `person/1144/locations` → 401.

Log de arranque: «Fotos locales indexadas: 7», sin errores. El frontend etiquetado se apunta al backend etiquetado solo para la prueba con sesión del usuario.

### Paso 5. Tráfico

Solo con autorización: backend y frontend juntos, por `update-traffic --to-revisions`. No se eliminan revisiones ni etiquetas.

## 10. Reversión que conserva el PDF

- **Punto de reversión:** backend `organigrama-backend-robusto-b710a70-final` + frontend `organigrama-frontend-robusto-c5409a6`. Los dos conservan el PDF y la referencia vigente al secreto JWT (v1).

```powershell
gcloud run services update-traffic organigrama-backend  --project=it-fab-contenido-edu-5 --region=us-central1 --to-revisions=organigrama-backend-robusto-b710a70-final=100
gcloud run services update-traffic organigrama-frontend --project=it-fab-contenido-edu-5 --region=us-central1 --to-revisions=organigrama-frontend-robusto-c5409a6=100
```

- No requiere migraciones ni cambios en la base: skills no tiene migraciones y la 041 se conserva.
- **No usar** `robusto-06ecd19-segura` / `b3d2927` como reversión ordinaria del despliegue de skills: quita el PDF. **Nunca** usar `robusto-06ecd19` sin el sufijo `-segura`.
- En esta fase no se ejecutó ninguna reversión.

## 11. Validaciones pendientes

- Decisión sobre R3.
- Autorización de *push* y despliegue al 0 %.
- Prueba del usuario en el QA consolidado.
- Fila `pdf/SUCCESS` de la auditoría productiva y prueba funcional institucional del PDF, ambas del alcance del PDF.

## 12. Entorno QA consolidado

Está fuera de Git, en `_integracion/qa-pdf-skills`. Los datos son sintéticos y no hay credenciales productivas.

| Pieza | Puerto | Detalle |
|---|---|---|
| PostgreSQL QA `organigrama-qa-pdf-skills` | 127.0.0.1:5446 | Copia del volumen de `organigrama-qa-exports`; el original no se tocó |
| Base `organigrama_qa_skills` | — | 00 + 041 + `workforce_events` + 08, 09, 10 y 11, más los *seeds* QA 12 y 14 (PDF para `desarrollofabrica` y la directora) |
| Base `organigrama_qa_pdf` | — | 00 + 041 + `workforce_events` + 08, 09 y el *seed* PDF 10, más el QA 13 (HTML y Excel para la directora) |
| Renderizador QA `organigrama-renderizador-qa-pdf-skills` | 127.0.0.1:3093 | Imagen local `organigrama-renderizador-pdf:pdf-skills-20261206`, construida desde `servicios/renderizador-pdf` (código idéntico a `031997b`). Claves RSA locales nuevas (`claves/`, ACL de usuario y SYSTEM), audiencia `http://renderizador-qa-pdf-skills.local` |
| Fotos sintéticas | 127.0.0.1:5196 | 170 retratos generados, incluida la 1144 |
| Backend consolidado (base skills) | 3091 | `backend-cwd-skills` |
| Backend consolidado (base PDF) | 3092 | `backend-cwd-pdf` |
| Backend base `b710a70` (base PDF) | 3094 | Worktree *detached* `_integracion/backend-pdf-base-b710a70` |
| Frontend consolidado | 5191 → 3091 y 5192 → 3092 | `VITE_ORG_CHART_VERSION_ADMIN_EMAILS=qa_sintetico_directora@cun.edu.co` |

**Acceso para validación visual:**
- abrir `http://localhost:5191/` (árbol con skills) o `http://localhost:5192/` (árbol del PDF, unas 200 personas con fotos);
- entrar con el acceso de desarrollo (*dev-login*, solo QA) con una de estas cuentas:
  - `qa_sintetico_directora@cun.edu.co`: skills, versionamiento y, en 5191, PDF;
  - `qa_sintetico_coord1@cun.edu.co`: skills sin PDF;
  - `qa_sintetico_export_pdf@cun.edu.co`: solo PDF, en 5192;
- no hay contraseñas: el acceso de desarrollo solo existe en este QA.

Arranque (si se reinicia el equipo), en este orden:
1. Docker: `docker start organigrama-qa-pdf-skills organigrama-renderizador-qa-pdf-skills`.
2. Fotos: `node test/qa/pdf-export/servidor-fotos-qa.cjs <qa-pdf-skills>/fotos 5196`.
3. Backends: `node ../../backend-pdf-skills/dist/main.js` con `cwd` en `backend-cwd-skills` (3091) o `backend-cwd-pdf` (3092).
4. Frontends:
   ```bash
   VITE_ORG_CHART_VERSION_ADMIN_EMAILS=qa_sintetico_directora@cun.edu.co VITE_API_BASE_URL=http://localhost:3091 node node_modules/vite/bin/vite.js --port 5191 --strictPort
   ```
   Igual con 3092 → 5192.

- Secretos `AUTH_JWT_SECRET` y `PERSON_VIDEO_STREAM_TICKET_SECRET` aleatorios y locales, generados al crear los `.env`. `DEV_LOGIN_ENABLED=true` solo aquí.
- **Junctions:** las tres carpetas `backend-cwd-*/src` y `backend-pdf-base-b710a70/node_modules`. Están listadas en `JUNCTIONS-LEER-ANTES-DE-BORRAR.txt`: retirarlas antes de borrar.
- Los entornos previos no se tocaron: skills 5187/3063/5438, datos reales 5173/3066/5443, PDF 3084/5184/5199/5436 y el *proxy* 5442.

## 13. Publicación en producción (fases 7B y 7C, 6-dic-2026)

### 13.1. Respaldo y candidatas (fase 7B)
- Push sin force de `integracion/pdf-skills-20261206`:
  - backend `1203c1ae9e13fd5ade79712c9f9ebe92680e8d0c`;
  - frontend `c677f635beddd1797c4e2b1c5b80b145589dc149`.
  - En ambos repositorios, local = remoto.
  - No hay despliegue automático: no existen disparadores de Cloud Build, conexiones de repositorio ni `.github/workflows`.
- Backend: script oficial `scripts/release/desplegar-backend-produccion.ps1 -TrafficTag skills`.
  - Cloud Build `5625430f-943f-41bf-9a51-9658a76c7a92`.
  - 7/7 fotografías verificadas por SHA256: 601, 1080, 1118, 1129, 1141, 1144 y 1154.
  - Imagen `organigrama-backend@sha256:c79bc9d22f86c814b636d17e255614726735d0023ee338399a13cb4a860f7ff4`.
  - Revisión `organigrama-backend-robusto-1203c1a`.
- Frontend: `git archive` de c677f63 enviado a Cloud Build `de91b8c6-23f9-42fc-bd5b-888312f7e5d6`.
  - Imagen `organigrama-frontend@sha256:5657554d8c55023b93f2942ea9f93a9533aeacb8b4df5ace4619864727b50ff8`.
  - Revisión `organigrama-frontend-robusto-c677f63`.
- Ambas candidatas se crearon con `--no-traffic` y tag `skills`.
- Configuración efectiva de las candidatas frente a producción (`b710a70-final` / `c5409a6`):
  - backend: 45 campos iguales y 0 distintos; frontend: 13 iguales y 0 distintos. Solo cambia la imagen.
  - `AUTH_JWT_SECRET` sigue referenciando `organigrama-auth-jwt-secret@1`.
  - Se conservan `DEV_LOGIN_ENABLED=false`, `DB_SYNCHRONIZE=false` y las cuatro variables `PDF_*`.

### 13.2. Transferencia de tráfico (fase 7C)
- Comprobación previa sin diferencias:
  - producción en `b710a70-final` / `c5409a6` al 100 %;
  - candidatas en Ready=True, al 0 % y con los digests aprobados;
  - renderizador en `031997b-gen2-s2-compartida`;
  - sin Cloud Build ni operaciones concurrentes.
- **Backend:** `update-traffic --to-revisions=organigrama-backend-robusto-1203c1a=100`, de 2026-12-06 20:40:50 a 20:40:57 UTC.
  - Sondas sin sesión: salud 200; skills, `person/{id}/locations`, PDF y `auth/me` 401; dev-login 404.
  - El preflight CORS desde el origen productivo devuelve 204.
  - Sin ERROR ni 5xx.
  - Al arrancar: «Fotos locales indexadas: 7».
- **Frontend:** `update-traffic --to-revisions=organigrama-frontend-robusto-c677f63=100`, de 20:41:46 a 20:41:53 UTC.
  - El `index.html` es idéntico al de la candidata verificada.
  - 26/26 recursos responden 200.
  - El bundle contiene el buscador de skills, «Descargar PDF» y la URL productiva del backend, sin `localhost`.
- No se modificaron etiquetas.
  - Backend: `pdf-publicacion`, `reversion-segura`, `skills`.
  - Frontend: `pdf-candidata`, `skills` y las históricas.
- No se modificaron IAM, permisos, cuentas de servicio, Secret Manager, JWT, variables de entorno, redes, Cloud SQL, migraciones, Orbit, el renderizador ni el bucket.

### 13.3. Estado productivo resultante
| Servicio | Revisión al 100 % | Imagen |
|---|---|---|
| Backend | `organigrama-backend-robusto-1203c1a` | `sha256:c79bc9d22f86c814b636d17e255614726735d0023ee338399a13cb4a860f7ff4` |
| Frontend | `organigrama-frontend-robusto-c677f63` | `sha256:5657554d8c55023b93f2942ea9f93a9533aeacb8b4df5ace4619864727b50ff8` |
| Renderizador PDF | `organigrama-pdf-renderer-031997b-gen2-s2-compartida` (sin cambios) | `sha256:232fb7c8bc1a1e138c1c3ab0e7509a50be0b2288d179aaa612602f1f04f79f7a` |

Reversión ordinaria, con PDF y JWT v1. Primero el frontend y después el backend:
- `organigrama-frontend-robusto-c5409a6` (`sha256:a0eebdca…c8f5f`), Ready=True;
- `organigrama-backend-robusto-b710a70-final` (`sha256:52f13217…0aec8e4`), Ready=True.

No usar `robusto-06ecd19` ni `robusto-06ecd19-segura` para revertir skills.

### 13.4. Pendiente
- Validación institucional con la sesión institucional de la persona responsable, en https://organigrama-frontend-550902908078.us-central1.run.app.
  - Cubre login, árbol, personas, localización, skills, fotos, videos, vacantes, novedades y descargas Excel, HTML y PDF.
  - Cuando se descargue un PDF, comprobar en los registros que aparece `pdf/SUCCESS`.
- Mejora futura: aviso «Localizando…» (R3).
- Fuera de alcance: seguridad aplazada (8F2).
