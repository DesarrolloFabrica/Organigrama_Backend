# Intervención: habilitar el exportador PDF en producción

**Estado: preparado, NO ejecutado.** Cada paso marcado ✍️ escribe en producción y requiere la autorización de la etapa de habilitación.

**Referencias:**

- arquitectura, despliegue del renderizador y verificaciones: `docs/PDF-RENDERIZADOR-INDEPENDIENTE.md`, §12, §15.6, §15.9 y §16;
- procedimiento de los exportadores HTML/Excel, del que este copia el formato: `RUNBOOK.md`.

**Permiso que se concede:** `ORG_DIRECTORY_EXPORT_PDF`, en `core.person_permission`.

- Es independiente de `ORG_DIRECTORY_EXPORT_HTML`, `ORG_DIRECTORY_EXPORT_XLS`, `ORG_ADMIN` y `ORG_READ_ALL`: ningún otro permiso lo implica.
- Lo prueban `probar-http.cjs` (la cuenta admin y la directora reciben 403) y `directoryExportAccess.spec.ts` del frontend.

## 1. Lista aprobada (3-dic-2026)

Aprobada por el responsable del proyecto. **Solo** estas siete cuentas reciben el permiso PDF.

| Correo | person_id (copia local del 2-dic; confirmar en el paso 3) | Permisos en la copia del 2-dic (se conservan todos) |
|---|---|---|
| iron_fuentes@cun.edu.co | 1144 | (ninguno) |
| raul_valencia@cun.edu.co | 1082 | ORG_DIRECTORY_EXPORT_HTML, ORG_DIRECTORY_EXPORT_XLS |
| sara_murillofo@cun.edu.co | 1268 | ORG_ADMIN, ORG_DIRECTORY_EXPORT_HTML, ORG_DIRECTORY_EXPORT_XLS, ORG_READ_ALL |
| cindy_russi@cun.edu.co | 1631 | ORG_READ_ALL |
| lorena_gomez@cun.edu.co | 1155 | ORG_ADMIN, ORG_DIRECTORY_EXPORT_HTML, ORG_DIRECTORY_EXPORT_XLS, ORG_READ_ALL |
| maria_ballen@cun.edu.co | 1870 | ORG_DIRECTORY_EXPORT_HTML, ORG_DIRECTORY_EXPORT_XLS |
| desarrollofabrica@cun.edu.co | 1229 | ORG_ADMIN, ORG_DIRECTORY_EXPORT_HTML, ORG_DIRECTORY_EXPORT_XLS, ORG_READ_ALL |

**Sobre `desarrollofabrica@cun.edu.co`:**

- **Aprobada expresamente para el PDF.**
- **Ingreso:** solo con Google (autenticación institucional). Nunca con el acceso de desarrollo: `DevLoginSafetyService` lo rechaza contra una base no marcada como QA, y los backends conectados a producción llevan `DEV_LOGIN_ENABLED=false`.
- **Auditoría:** al ser una cuenta compartida, las descargas quedan registradas a nombre de la cuenta y no de la persona. Es el mismo motivo por el que `RUNBOOK.md` no la incluyó para HTML y Excel.

## 2. Condiciones previas (todas obligatorias)

1. **Renderizador desplegado y verificado** con datos sintéticos: §15.9 completo, con autenticación real, IAM, ingreso interno, metadatos, salida, recursos internos, rendimiento, cancelación y logs.
2. **Condiciones de seguridad para los datos reales:**
   - la salida S2 del renderizador (§15.6);
   - las condiciones bloqueantes de la auditoría IAM del 3-dic: invocación exclusiva y secretos fuera de variables en texto plano (`_integracion/auditoria/AUDITORIA-IAM-PDF-20261203.md` §9).
   - **Hoy esa intervención está en pausa por decisión del responsable;** los permisos no se conceden hasta que se cumplan o se decida otra cosa.
3. **Backend y frontend candidatos desplegados.**
   - Backend: rama `candidata/pdf-produccion-20261202`, con `scripts/release/desplegar-backend-produccion.ps1` y las variables `PDF_RENDER_*`.
   - Frontend: `candidata/exportador-pdf-produccion-20261202`.
   - Ambos sin tráfico, con revisión etiquetada y validados (§12, pasos 7 a 10).
4. **Respaldo manual `SUCCESSFUL`** de `core-database` (`RUNBOOK.md` §3).
5. **`DEV_LOGIN_ENABLED=false`** en todo backend conectado a producción.
6. Momento de baja carga.

`$PSQL` se prepara igual que en `RUNBOOK.md` §1 (credenciales temporales fuera del repo; borrarlas al terminar).

## 3. Pre-verificación (solo lectura)

```bash
$PSQL -f /repo/docs/intervencion-exportadores/04_verificar_cuentas_pdf.sql
```

**Esperado:**

- 7 filas con `personas=1`, `activas=1` y `tiene_pdf=false`;
- `pdf_fuera_de_la_lista = 0` y `total_concesiones_pdf = 0`.

**Guardar** la columna `permisos_actuales`: hay que comprobar en el paso 7 que se conservan.

Si una cuenta no existe, está repetida o inactiva: **detener** y consultar.

## 4. ✍️ Migración 041 (antes de conceder)

```bash
$PSQL -f /repo/migrations/041_org_chart_directory_export_audit_pdf.sql
$PSQL -f /repo/docs/intervencion-exportadores/04_verificar_cuentas_pdf.sql   # migracion_041_aplicada = true
```

- Es idempotente.
- Sin ella, una descarga PDF autorizada responde 503 y no entrega el archivo, porque la auditoría *fail-closed* rechaza `pdf`.
- **Probada en una copia de QA:** repetición sin cambios, reversión bloqueada con filas `pdf` y nueva aplicación.

## 5. Renderizador operativo (justo antes de conceder)

Desde la revisión etiquetada del backend:

- `GET /v1/estado` responde 200;
- un PDF de prueba con la cuenta QA en el entorno sintético, o una `GET /api/org-chart/export/pdf` de una cuenta aprobada en el paso 8, que termina en 200.

Logs del renderizador sin errores `chromium_no_disponible`.

## 6. ✍️ Conceder solo `ORG_DIRECTORY_EXPORT_PDF`

**7 concesiones en total.** Desde el worktree del backend candidato (usa su `.env` hacia producción). Usar `node dist/...`, no `npm run`.

```bash
APROBADAS_PDF="iron_fuentes@cun.edu.co raul_valencia@cun.edu.co sara_murillofo@cun.edu.co cindy_russi@cun.edu.co lorena_gomez@cun.edu.co maria_ballen@cun.edu.co desarrollofabrica@cun.edu.co"

# a) Simulación (el servidor fuerza solo lectura)
for e in $APROBADAS_PDF; do
  PGOPTIONS="-c default_transaction_read_only=on" \
    node dist/database/scripts/grant-directory-export.js "$e" --format=pdf --dry-run || { echo "DETENER: $e"; break; }
done

# b) Concesión real (se detiene en el primer error)
for e in $APROBADAS_PDF; do
  node dist/database/scripts/grant-directory-export.js "$e" --format=pdf || { echo "DETENER: $e"; break; }
done
```

**Garantías del script:**

- Con `--format=pdf` **solo agrega** `ORG_DIRECTORY_EXPORT_PDF` (`INSERT … ON CONFLICT DO NOTHING`).
- En la misma transacción comprueba que los demás permisos de la persona no cambiaron; si cambiaran, revierte y termina con error.
- Repetirlo no cambia nada.
- **Probado en una copia de QA:** una cuenta con HTML y Excel conservó ambos, recibió solo el PDF y el total de concesiones PDF subió exactamente en 1.

## 7. Post-verificación (solo lectura)

```bash
$PSQL -f /repo/docs/intervencion-exportadores/04_verificar_cuentas_pdf.sql
```

**Esperado:**

- 7 filas con `tiene_pdf=true` y `permisos_actuales` iguales a los del paso 3, más `ORG_DIRECTORY_EXPORT_PDF`;
- `pdf_fuera_de_la_lista = 0` y `total_concesiones_pdf = 7`.

Nada concede el permiso automáticamente: no hay disparadores, roles ni reglas que lo deriven. Solo existe por filas de `core.person_permission` escritas por este script.

## 8. Validación funcional

1. **Cuentas autorizadas**, con ingreso con Google en el frontend de producción:
   - la barra «Descarga del organigrama activo» muestra **Descargar PDF**, junto a Excel y HTML si la cuenta los tiene;
   - al pulsarlo aparece «Generando PDF…» y se descarga `organigrama-AAAA-MM-DD.pdf`.
   - Probar al menos 2 cuentas, entre ellas una sin otros permisos de exportación (`iron_fuentes@` o `cindy_russi@`).
2. **Cuenta no autorizada**, con una cuenta institucional sin el permiso:
   - sin botón PDF;
   - `GET /api/org-chart/export/pdf` con su sesión → **403**;
   - sin sesión → **401**.
3. **Auditoría:** `04_verificar_cuentas_pdf.sql`, sección 4.
   - Filas `SUCCESS` de las cuentas autorizadas, con `version_id` vigente y `row_count` igual a las personas del documento.
   - La fila `DENIED` de la prueba no autorizada.
4. **Archivos reales:** como en `RUNBOOK.md` §8. No adjuntarlos ni compartirlos y borrarlos al terminar.

## 9. Reversión

| Qué | Cómo |
|---|---|
| **Permiso PDF** (inmediato; conserva HTML y Excel) | Mismo bucle con `--format=pdf --revoke` |
| **Aplicación** | Revisiones anteriores (`DESPLIEGUE_PRODUCCION.md` §10.A; §12 del documento del renderizador) |
| **Migración 041** | Solo si no hay filas `pdf` en la auditoría: el bloque de reversión de la propia migración. Con filas `pdf`, la base lo impide y se conservan |
| **Renderizador** | Borrar el servicio. El PDF responde 503 y nada más cambia |
