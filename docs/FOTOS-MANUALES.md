# Fotografías manuales de perfil

> **Procedimiento obligatorio.** El backend de producción se construye y despliega **solo** con
> `scripts/release/desplegar-backend-produccion.ps1`, que ejecuta `cloudbuild.production.yaml`.
> Cualquier otra construcción sin las fotografías del inventario **falla**.

## 1. Qué son y por qué no están en Git

Algunas personas no tienen foto en Google y se les asignó una manualmente.

- **Dónde se leen:** el backend busca esas fotos en `public/profile-photos/{personId}.webp`.
  - `LocalProfilePhotosIndex` escanea `process.cwd()/public/profile-photos` al arrancar.
  - El arranque registra `Fotos locales indexadas: N`.
- **Cómo se sirven:** solo a través del proxy autenticado `GET /api/org-chart/photos/:personId`.
  - Sin sesión responde 401.
  - El frontend recibe esa URL en `photoUrl` y le añade el token.
- **Por qué no se versionan:** son imágenes de personas reales.
  - `.gitignore` excluye `public/profile-photos/*`.
  - `.gcloudignore` impide que viajen con el código.

**Historia de la pérdida.** Las fotos se perdieron el 3-sep-2026 y otra vez desde el 24-nov-2026. En ambos casos, alguien desplegó desde una copia limpia del repositorio, que no traía los archivos, y nada lo detectó. Los registros muestran «Fotos locales indexadas: 0» en todas las revisiones `robusto-*` hasta `eb1669b`.

## 2. Almacenamiento persistente

| Elemento | Valor |
|---|---|
| Bucket | `gs://it-fab-contenido-edu-5-organigrama-release-assets` (proyecto `it-fab-contenido-edu-5`, `us-central1`) |
| Prefijo | `profile-photos/` |
| Acceso público | Bloqueado (*public access prevention* = `enforced`) |
| Acceso | Uniforme a nivel de bucket (sin ACL por objeto) |
| Versionado | Habilitado, más *soft delete* de 7 días |
| Etiquetas | `app=organigrama`, `proposito=release-assets`, `datos=personales` |
| Lectura | `roles/storage.objectViewer` solo para `550902908078-compute@developer.gserviceaccount.com`, la identidad de Cloud Build. También es la identidad de ejecución de Cloud Run, que ya sirve estas fotos. |
| Escritura y administración | Solo *owners* y *editors* del proyecto, por el vínculo heredado `legacyBucketOwner/legacyObjectOwner`. Los *viewers* del proyecto **no** tienen acceso: se retiraron sus vínculos por defecto. |

Restricciones:
- No hay URLs públicas ni firmadas permanentes.
- No hay claves de cuentas de servicio en Git.
- Las fotos solo salen del bucket hacia la imagen de Cloud Build.

## 3. Inventario versionado

`release-assets/profile-photos.manifest.json` contiene por cada foto **solo** cuatro campos:
- `personId`;
- `file`, que debe ser `<personId>.webp`;
- `object`, el objeto privado `gs://…/profile-photos/<archivo>#<generación>`, fijado a la versión exacta;
- `sha256`.

El verificador (`release-assets/verify-profile-photos.cjs`) rechaza:
- campos adicionales, para que no entren datos personales;
- referencias a otro bucket;
- ids o archivos repetidos;
- un SHA256 mal formado.

## 4. Construcción y despliegue (automático)

`scripts/release/desplegar-backend-produccion.ps1 -Etapa Construir -Commit <sha>` (y después `-Etapa Desplegar`; ver `DEPLOY_PRODUCCION.md` §0):

1. Exige que el commit esté publicado en `origin`.
2. Valida el inventario y ejecuta `npm run test:release-assets`.
3. Extrae un `git archive` limpio del commit, sin fotos ni `.env`.
4. Ejecuta `gcloud builds submit --config cloudbuild.production.yaml`. Cloud Build:
   1. descarta cualquier foto subida con el código;
   2. descarga **cada objeto del inventario**, en su generación fijada, con la identidad de Cloud Build;
   3. verifica id, archivo y SHA256, y que **no sobre** ningún archivo;
   4. construye la imagen. El `Dockerfile` repite la verificación en la etapa final, con modo `required` por defecto;
   5. ejecuta el verificador **dentro del contenedor final**;
   6. publica la imagen en `us-central1-docker.pkg.dev/it-fab-contenido-edu-5/cloud-run-source-deploy/organigrama-backend:<sha>` y registra su digest.
   7. Desde la fase 8F.2, Cloud Build **no despliega**. La revisión `organigrama-backend-robusto-<sha7>` la crea el operador **sin tráfico** (`-Etapa Desplegar`), por digest, con la cuenta dedicada y los secretos de Secret Manager.
5. **El tráfico no se mueve automáticamente.** Se mueve a mano tras validar (§6).

Si cualquier paso falla, el build se detiene y no se publica imagen ni revisión.

### Rutas alternativas y por qué ya no pierden fotos en silencio

| Ruta | Resultado |
|---|---|
| `gcloud run deploy --source <carpeta>` | `.gcloudignore` no sube fotos, así que el `Dockerfile` (modo `required`) **falla** |
| `docker build` local sin fotos | **Falla** con `FALTA <id>.webp` |
| `docker build` con una foto alterada o extra | **Falla** (`SHA256 DISTINTO` o `ARCHIVO NO INVENTARIADO`) |
| `--build-arg PROFILE_PHOTOS_MODE=synthetic` | Solo para pruebas locales. Exige que **no** haya fotos reales y deja la etiqueta `org.organigrama.profile-photos-mode=synthetic`. Su uso es explícito y **prohibido en producción**. |
| GitHub Actions o triggers de Cloud Build | No existen; un *push* no despliega |

## 5. Pruebas locales sin fotografías reales

- **`npm run start` o `start:dev`:** no exigen fotos; el índice queda en 0.
- **Docker con datos sintéticos:**
  `docker build --build-arg PROFILE_PHOTOS_MODE=synthetic -t organigrama-backend:local .`
- **Pruebas del verificador:** `npm run test:release-assets`. Usan archivos sintéticos.

## 6. Validación tras crear la revisión (antes de mover tráfico)

1. El log de arranque de la revisión nueva dice `Fotos locales indexadas: 7 … [1080, 1118, 1129, 1141, 1144, 1154, 601]`.
2. Sondas sin sesión sobre la URL del tag:
   - `/api/health` → 200;
   - `/api/org-chart/photos/601` → **401**;
   - exportadores → 401;
   - `POST /api/auth/dev-login` → 404.
3. La configuración (variables, secretos, cuenta de servicio y conector VPC) es idéntica a la revisión anterior.
4. Después: `gcloud run services update-traffic organigrama-backend --to-revisions=<revisión>=100 …`.

## 7. Agregar, actualizar o eliminar una fotografía (requiere autorización)

1. Obtener la autorización y la imagen original. No generar ni sustituir fotos.
2. Subir el archivo:
   `gcloud storage cp <id>.webp gs://it-fab-contenido-edu-5-organigrama-release-assets/profile-photos/<id>.webp --content-type=image/webp --cache-control="private, no-store"`
3. Obtener la generación:
   `gcloud storage objects describe gs://…/profile-photos/<id>.webp --format="value(generation)"`
4. Calcular el SHA256 con `Get-FileHash <id>.webp -Algorithm SHA256`.
5. Editar el inventario: añadir o modificar la entrada con `object` en la forma `…#<generación>`. Para eliminar, quitar la entrada.
6. Ejecutar `npm run test:release-assets`; la prueba que fija los ids (hoy 7) también debe actualizarse.
7. Hacer commit, publicar la rama y desplegar con el procedimiento (§4).

Notas:
- **Al eliminar,** el objeto puede quedar en el bucket como versión no actual. Borrarlo definitivamente exige `gcloud storage rm` explícito y autorización.
- **Prioridad de fuentes** (sin cambios):
  - `resolvePhotoUrl` decide en este orden: disco local → URL directa de *upload* → Google persistida o Workspace.
  - El proxy elige los bytes por prioridad de proveedor: upload (5) → Google (10) → local (15).
  - Por eso, a una persona con foto manual *y* foto de Google persistida le saldría la de Google. Hoy ninguna de las seis originales está en ese caso; el Director (1144) tiene la fuente `upload` con la misma imagen (`/img/Iron.webp`).

## 8. Recuperación ante incidentes

- **Faltan fotos en producción** (el log dice `indexadas: 0`): redesplegar el mismo commit con el procedimiento (§4). No escribir en la BD.
- **El bucket se borró o se alteró:**
  - restaurar la versión anterior del objeto (versionado) o el objeto borrado (*soft delete*, 7 días);
  - como respaldo histórico, la imagen de `organigrama-backend-00113-hep` (`gcr.io/it-fab-contenido-edu-5/organigrama-backend@sha256:e49ff318…`) y las revisiones posteriores conservan la capa `public/`;
  - **no borrar** esas imágenes ni revisiones.
- **Reversión del backend:** `update-traffic` a la revisión anterior. Si esa revisión no tenía fotos, volverán a faltar mientras dure la reversión.

## 9. Restricciones durante pruebas

- Las pruebas automatizadas se ejecutan contra **QA**, una base sintética local en Docker. Para probar fotos con autenticación, se usa la imagen con `--network container:<contenedor-qa>`, de modo que la base sea `127.0.0.1` y el `dev-login` la acepte. Las personas sintéticas temporales se borran al terminar.
- **Producción, solo lectura puntual:**
  - Cloud SQL admite 25 conexiones (`max_connections`), 3 de ellas reservadas;
  - como máximo 2 conexiones por proceso local (`PG_POOL_MAX_LOCAL`);
  - nunca baterías en paralelo;
  - revisar `pg_stat_activity` antes y después.
- **Procesos y archivos temporales:**
  - cerrar los procesos que no se usen;
  - verificar la ruta absoluta antes de borrar carpetas temporales;
  - no quitar worktrees que contengan *junctions* de `node_modules` sin retirar antes la junction;
  - borrar las copias locales de fotos que se descarguen para pruebas.
