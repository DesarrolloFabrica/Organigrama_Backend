# Instrucciones para colaboradores y asistentes de IA (backend Organigrama)

Lea primero `docs/CONTINUIDAD-ORGANIGRAMA.md` y `docs/DEPLOY_PRODUCCION.md`.

## Reglas obligatorias

- **Despliegue de producción:** solo con `scripts/release/desplegar-backend-produccion.ps1`, que usa `cloudbuild.production.yaml` para construir (`-Etapa Construir`) y crea la revisión sin tráfico como operador, con la cuenta dedicada y los secretos de Secret Manager (`-Etapa Desplegar`, `-Etapa Reversion`).
  - Nunca imprimir, copiar a archivos ni pasar como argumento el valor de un secreto o de una variable sensible.
  - Nunca con `gcloud run deploy --source` ni con imágenes construidas a mano.
  - El procedimiento recupera las fotografías manuales del bucket privado y bloquea la construcción si falta alguna o su SHA256 no coincide. Ver `docs/FOTOS-MANUALES.md`.
- **Fotografías manuales:**
  - Nunca se versionan ni se copian a repositorios, al frontend ni a buckets públicos.
  - El inventario `release-assets/profile-photos.manifest.json` solo admite id, archivo, objeto y SHA256.
  - Agregar, cambiar o quitar una foto requiere autorización (procedimiento en `docs/FOTOS-MANUALES.md` §7).
- **Producción:**
  - Es de solo lectura. No se escriben datos, no se ejecutan migraciones y no se toca Orbit sin autorización explícita.
  - Tráfico de Cloud Run, permisos, *push* a `main` y cliente OAuth requieren autorización.
- **`main` está obsoleta:** no se modifica ni se fusiona, y no se hace *force push*.
- **Pruebas:**
  - Las automatizadas, contra QA (base sintética local).
  - En producción, solo comprobaciones puntuales de solo lectura, con como máximo 2 conexiones por proceso y nunca en paralelo. Cloud SQL admite 25 conexiones.
  - Cerrar los procesos y borrar las copias temporales de fotos al terminar.
- **Worktrees:** trabajar en worktrees bajo `C:\dev\Organigrama\_integracion\`.
  - No quitar un worktree con *junction* de `node_modules` sin retirar antes la junction.
  - Verificar la ruta absoluta antes de borrar.
