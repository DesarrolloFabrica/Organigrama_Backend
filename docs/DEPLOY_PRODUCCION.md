# Checklist de despliegue a producción (Organigrama Backend)

## 0. Procedimiento obligatorio (desde el 1-dic-2026; etapas desde la fase 8F.2)

El backend de producción se construye y despliega **solo** con `scripts/release/desplegar-backend-produccion.ps1`, en dos etapas:

```powershell
# 1. Construir (commit ya publicado en GitHub, no main). Informa el digest de la imagen.
.\scripts\release\desplegar-backend-produccion.ps1 -Etapa Construir -Commit <sha>

# 2. Desplegar sin tráfico, como operador autorizado (persona), por digest:
.\scripts\release\desplegar-backend-produccion.ps1 -Etapa Desplegar -Commit <sha> `
  -Imagen <repositorio@sha256:…> -TrafficTag <tag> `
  -VersionSecretoBd <n> -VersionSecretoJwt <n> -VersionSecretoVideo <n>

# Revisión de reversión compatible con la configuración nueva (imagen de robusto-06ecd19):
.\scripts\release\desplegar-backend-produccion.ps1 -Etapa Reversion -TrafficTag reversion-segura `
  -VersionSecretoBd <n> -VersionSecretoJwt <n> -VersionSecretoVideo <n>

# Cualquier etapa con -SoloPlan muestra los comandos sin llamar a gcloud.
```

- **Construir:** `cloudbuild.production.yaml` descarga las fotografías manuales del bucket privado, las verifica por SHA256, construye la imagen, comprueba el contenedor final y la publica. **Cloud Build ya no despliega:** corre con la cuenta compartida, que tras P-1 no puede asignar la cuenta dedicada.
- **Desplegar / Reversion:** el operador crea la revisión **sin tráfico**:
  - con la cuenta dedicada `organigrama-backend@` y por digest;
  - con `DB_PASSWORD`, `LOGIN_LOGS_DB_PASSWORD`, `AUTH_JWT_SECRET` (y `PERSON_VIDEO_STREAM_TICKET_SECRET`) desde Secret Manager, con versión fijada.
  - Antes comprueba P-1, la cuenta dedicada y que cada secreto solo lo lea ella. Después valida la revisión y que no reciba tráfico.
  - Ningún valor aparece en argumentos, archivos ni logs: la plantilla del servicio se analiza en memoria (`scripts/release/despliegue-backend.cjs`).
- **Secretos:** se preparan con `node scripts/release/preparar-secretos-backend.cjs` (sin argumentos solo muestra el plan; `--ejecutar` requiere autorización).
- **Exclusividad:** `scripts/release/verificar-exclusividad.cloudbuild.yaml` comprueba, como la cuenta compartida, que no puede actuar como las cuentas de Organigrama ni invocar el renderizador.
- **Pruebas del procedimiento:** `node --test test/release-assets/*.test.cjs test/release/*.test.cjs` (el script las ejecuta siempre).
- **Construcción sin fotos:** `gcloud run deploy --source` o un `docker build` sin las fotos **fallan**.
- **Antes de mover tráfico:**
  - el log de arranque dice `Fotos locales indexadas: 7`;
  - sin sesión, `/api/org-chart/photos/601` responde 401.
- Detalle: [FOTOS-MANUALES.md](FOTOS-MANUALES.md).

**Restricciones durante pruebas:**
- **Pruebas automatizadas:** contra QA.
- **Producción:** solo lectura puntual; como máximo 2 conexiones por proceso; nunca baterías en paralelo. Cloud SQL admite 25 conexiones.
- **Al terminar:** cerrar los procesos.

## 1. Variable obligatoria: legacy desactivado

En Cloud Run (o el runtime productivo), definir:

```env
ORG_CHART_LEGACY_ENABLED=false
```

| Valor | Efecto |
|-------|--------|
| `false` | `GET /api/org-chart` y `GET /api/org-chart/team/:id` → **410 Gone** |
| ausente / vacío / `true` | Legacy **habilitado** (solo aceptable en desarrollo local) |

Copiar el resto de variables desde `.env.example`. No commitear `.env` con secretos.

## 2. Verificar endpoints legacy bloqueados

Tras el deploy, con un JWT de colaborador válido:

```powershell
$API = "https://TU-SERVICIO.run.app"
$TOKEN = "<access_token>"
$H = @{ Authorization = "Bearer $TOKEN" }

# Debe ser 410, no 200
(Invoke-WebRequest -Uri "$API/api/org-chart" -Headers $H -SkipHttpErrorCheck).StatusCode
(Invoke-WebRequest -Uri "$API/api/org-chart/team/1144" -Headers $H -SkipHttpErrorCheck).StatusCode
```

Sin token, ambas rutas deben responder **401** (sigue siendo API autenticada, no pública).

Endpoints que **sí** deben responder 200 (con auth):

- `GET /api/org-chart/root`
- `GET /api/org-chart/node/:id`
- `GET /api/org-chart/children/:id`

## 3. Confirmar variable en Cloud Run

```bash
gcloud run services describe NOMBRE_SERVICIO \
  --project=ID_PROYECTO \
  --region=REGION \
  --format="value(spec.template.spec.containers[0].env)"
```

Buscar `ORG_CHART_LEGACY_ENABLED=false`.

Si el servicio usa **Variables y secretos** en la consola de Google Cloud:

1. Cloud Run → seleccionar el servicio del backend Organigrama.
2. Editar y desplegar nueva revisión → pestaña **Variables y secretos**.
3. Confirmar `ORG_CHART_LEGACY_ENABLED` = `false` en la revisión **activa** (tráfico 100 %).

Actualizar sin consola:

```bash
gcloud run services update NOMBRE_SERVICIO \
  --region=REGION \
  --update-env-vars=ORG_CHART_LEGACY_ENABLED=false
```

## 4. Token OAuth Drive (streaming de video / CV readonly)

En Cloud Run el JSON OAuth **no** va en la imagen ni como variable con el contenido completo. Se monta desde Secret Manager:

| Ítem | Valor |
|------|--------|
| Secreto Secret Manager | `organigrama-google-drive-oauth-token` |
| Montaje en el contenedor | `/secrets/google-drive-token.json` |
| Variable de entorno | `GOOGLE_DRIVE_CV_TOKEN_PATH=/secrets/google-drive-token.json` |
| Service account (accessor) | SA del servicio Cloud Run con `roles/secretmanager.secretAccessor` |

El streaming de presentación (`GET …/video` + `…/video/stream`) usa `drive_file_id` ya persistido en `organigrama.person_video`. **No** requiere Folder ID de videos en runtime.

Aplicado / verificado (2026-08-12 — 3er slice MC1 + búsqueda por dominio/skills):

- Tag: `20260812-101519`
- Backend: `organigrama-backend-00095-5ss` (100 %; imagen `…/organigrama-backend:20260812-101519`)
- Frontend: `organigrama-frontend-00046-6bh` (100 %; imagen `…/organigrama-frontend:20260812-101519`)
- Import: **8** perfiles Aura (128 → **136** activos); held Laura 1109 + 3 taxonomy
- Nuevo: `GET /api/org-chart/competency-people-search` · FE chunk `competency-explorer-BgSSM1YQ.js`
- Smoke: BE/FE 200 · search sin auth 401 · Aura 8/8 AVAILABLE · EDUCATION search total 82

Aplicado / verificado (2026-08-05 — redeploy con cambios locales adicionales):

- Tag: `20260805-124150`
- Backend: `organigrama-backend-00092-9rf` (100 %; imagen `…/organigrama-backend:20260805-124150`)
- Frontend: `organigrama-frontend-00044-lvf` (100 %; imagen `…/organigrama-frontend:20260805-124150`)
- Health: BE live 200 · FE home 200 · `GET …/video` sin auth → 401

Aplicado / verificado (2026-08-05 — visibilidad Presentación autenticada):

- Tag: `20260805-120914`
- Backend: `organigrama-backend-00091-5l2` (100 %; imagen `…/organigrama-backend:20260805-120914`)
- Frontend: `organigrama-frontend-00043-mdr` (100 %; imagen `…/organigrama-frontend:20260805-120914`)
- `GET …/video` sin auth → 401
- Política Presentación: cualquier autenticado; ficha/CV sin cambio

Aplicado / verificado (2026-08-04):

- Revisión Cloud Run: `organigrama-backend-00087-kfb` (tráfico 100 %; imagen `…/organigrama-backend:20260804-100041`)
- Frontend: `organigrama-frontend-00040-dzt` (tráfico 100 %)
- Smoke API previo (revisión 00086): metadatos `200` + Range `bytes=0-1023` → `206` / 1024 bytes
- Fix stream/CORS Presentación desplegado en 00087 + FE 00040
- `person_video` activos: 13 (sin cambios en ese smoke)

## 5. Visibilidad jerárquica

No requiere variable de entorno adicional. Reglas documentadas en `docs/organigrama-core.md` (sección «Visibilidad jerárquica de información»).

## 6. Exportadores HTML / Excel (datos personales)

Endpoints: `GET /api/org-chart/export/html`, `GET /api/org-chart/export/directory`
y `GET /api/org-chart/export/permissions` (formatos permitidos, leídos de BD).

| Formato | Permiso exigido |
|---|---|
| HTML | `ORG_DIRECTORY_EXPORT_HTML` |
| Excel | `ORG_DIRECTORY_EXPORT_XLS` |

- Se consultan en `core.person_permission` **en cada descarga** (no en el JWT):
  revocar aplica de inmediato. `ORG_ADMIN`, `ORG_READ_ALL` y
  `ORG_CONTACT_READ_ALL` **no** autorizan exportar.
- Respuestas: 401 sin sesión válida; 403 sin el permiso del formato (antes de
  consultar el informe); 503 si no se pudo verificar el permiso o registrar
  la auditoría (el archivo no se entrega sin traza).
- Requiere `migrations/040_org_chart_directory_export_audit.sql`. Sin esa
  tabla, toda descarga autorizada responde 503.

Orden para habilitar (primero en QA; en producción solo con aprobación):

1. Aplicar la migración 040.
2. `npm run org:grant-directory-export -- correo --format=html|xls|both --dry-run`
3. Repetir sin `--dry-run`. Para retirar: `--revoke`.
4. Verificar en `organigrama.org_chart_directory_export_audit` los eventos
   SUCCESS / DENIED / ERROR (solo metadatos, sin datos personales).

## 7. Referencias

- Contrato API y organigrama visual: `docs/organigrama-core.md`
- Streaming video: `docs/person-profile-video-streaming.md`
- README del backend: `README.md` (tabla de rutas)
- Habilitar exportadores a personas autorizadas: `docs/HABILITAR_EXPORTADORES.md`
