# Validación del PDF con datos reales (copia local aislada)

Herramientas de **operador** para revisar el PDF con las personas, cargos,
fotos y jerarquías reales de la versión vigente:
- sin escribir en producción;
- sin abrir rutas HTTP;
- sin evadir permisos ni auditoría.

No forman parte del producto. Están fuera de `src/`, así que no entran a
`dist/`, y `scripts/` está en `.dockerignore`, así que tampoco a la imagen.

## Por qué una copia y no una conexión directa

En producción, el único usuario de base disponible (`user-core`) es dueño de
las tablas y miembro de `cloudsqlsuperuser`: **puede escribir**. No hay un rol
de solo lectura utilizable, y crearlo sería modificar producción (no
autorizado).

Una «conexión de solo lectura» desde la aplicación dependería de una
convención en el código. Por eso la garantía se construye así:

| Garantía | Cómo se verifica |
|---|---|
| El único proceso que toca producción es `pg_dump`, en **una** conexión | Proxy con `--max-connections 2` (pg_dump más una conexión de muestreo) |
| Esa sesión es de solo lectura forzada por el **servidor** | `PGOPTIONS=-c default_transaction_read_only=on`; comprobación previa `on\|on`; pg_dump además abre `REPEATABLE READ, READ ONLY` |
| No hubo escritura | Muestreo de `pg_stat_activity` durante el volcado: la sesión **nunca** obtiene `backend_xid` (quedó registrado: 11 muestras, 0 con xid) |
| La aplicación no puede escribir en producción | Nunca recibe sus credenciales: solo ve `127.0.0.1:5450` (la copia) |
| Dev-login imposible | Marca `copia-local-real`, que no está en las marcas admitidas (`qa`, `development`, `local`); además `DEV_LOGIN_ENABLED=false` y sin servidor HTTP |
| Mínimos datos personales | Solo `core` y `organigrama`, y datos solo de las tablas de la lectura del organigrama. Cédula, teléfonos, correo personal, dirección y contacto de emergencia se vacían al restaurar. No se copia la auditoría de producción ni CV, MC, videos o `core.user` |

## Paso 1 · Crear la copia (`crear-copia.cjs`)

Requiere `cloud-sql-proxy` en `127.0.0.1:5442` (ver memoria «Acceso BD real
por proxy»). La instancia se apaga de 22:00 a 07:00 (hora de Bogotá); en ese
horario no acepta conexiones (error 409 `invalidState`).

```powershell
& C:\dev\novex\NOVEX_BACKEND\.tools\cloud-sql-proxy.exe --address 127.0.0.1 --port 5442 --max-connections 2 it-fab-contenido-edu-6:us-central1:core-database
node scripts/pdf-export/copia-local-real/crear-copia.cjs --env-produccion C:/dev/Organigrama/_integracion/backend/.env --carpeta C:/dev/Organigrama/_integracion/datos-reales-pdf
# Detenga el proxy al terminar.
```

- **Resultado:** contenedor `organigrama-copia-real` (`postgres:18`, solo
  `127.0.0.1:5450`) con volumen `organigrama-copia-real-datos`.
- **Ajustes aplicados:** migración 041 aplicada en la copia y tabla
  `copia_local.origen` con la evidencia.
- **Registro:** `registro/copia-*.json`.

## Paso 2 · Generar el PDF (`previsualizar-pdf.cjs`)

```bash
node scripts/pdf-export/copia-local-real/previsualizar-pdf.cjs \
  --operador correo.institucional@cun.edu.co \
  --autorizacion "quién lo aprobó y cuándo" [--comparar-formatos]
```

**Comprobaciones previas:**
- el contenedor existe solo en 127.0.0.1;
- la base tiene la marca y su `origen`;
- no es Cloud SQL;
- no hay `.env` en la carpeta de ejecución;
- las 6 fotos manuales coinciden con el inventario SHA256.

**Ejecución (Nest sin servidor):**
1. Concede `ORG_DIRECTORY_EXPORT_PDF` al **operador**, solo en la copia y con
   la lógica del script oficial. El operador es una persona real: no se
   suplanta a nadie y se rechaza la cuenta compartida de desarrollo.
2. Llama a `exportActivePdf`: el mismo permiso, la misma lectura y la misma
   auditoría fail-closed, escrita en la copia.
3. Revoca el permiso.
4. Guarda el PDF y su HTML en `salida/` y agrega una línea en
   `registro/previsualizaciones.jsonl`.

`--comparar-formatos` además genera el Excel y el HTML por su flujo funcional,
para comparar conteos; esos archivos no se guardan.

**Fotos:**
- Se usa el mismo sistema que el backend de producción:
  `ORG_CHART_PHOTOS_ENABLED=true`, sin Google Workspace.
- Las fotos de Google se descargan de `lh3.googleusercontent.com`.
- Las 6 fotos manuales se enlazan con una junction, sin copiarlas.
- Las URL relativas no se piden al backend productivo, sino a un host local
  sin servicio; esas personas usan el índice de fotos manuales.

## Carpeta protegida

`C:\dev\Organigrama\_integracion\datos-reales-pdf\`:
- **acceso:** ACL solo para el usuario y SYSTEM, sin herencia;
- **Git:** excluida en `.git/info/exclude` del repositorio raíz;
- **contenido:** `salida/` (PDF y HTML con datos reales), `capturas/`,
  `registro/` y `copia-local.secreto`.

## Limpieza (cuando termine la revisión)

1. **Junctions (antes que nada):** retirar `ejecucion\src` y
   `ejecucion\public\profile-photos` con
   `[IO.Directory]::Delete('<ruta>', $false)`. Si se borra la carpeta con
   ellas dentro, el borrado recursivo puede alcanzar el código del worktree y
   las fotos manuales.
2. **Copia local:** `docker rm -f organigrama-copia-real` y
   `docker volume rm organigrama-copia-real-datos`.
3. **Carpeta:** borrarla, verificando antes la ruta absoluta.

## Herramientas de revisión (fase 5)

Todas escriben solo en la carpeta protegida.

| Herramienta | Para qué |
|---|---|
| `previsualizar-pdf.cjs` | Además del PDF y su HTML, genera `….vista.html` (lectura al 96 % del ancho, scroll vertical, sin barras) y `….avisos.json` (control de desbordes). Con `--fotos-google-variantes` prueba las fotos de Google en mayor resolución (`PDF_PHOTO_GOOGLE_VARIANTES`). |
| `auditar-resolucion-fotos.cjs` | Prueba limitada a las personas en retrato destacado: tamaños reales de `=s96-c`, `=s256-c`, `=s512-c` y `=s0` del mismo recurso de Google. |
| `comparar-calidad-fotos.cjs` | Lámina de comparación: foto de 96 px frente al original, en retrato destacado y en tarjeta, a ~288 ppp. |
| `comparar-textos.cjs` | Lámina de antes y después de los textos que estaban recortados. |
