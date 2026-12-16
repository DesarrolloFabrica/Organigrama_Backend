# Hojas de vida por coordinación (Drive)

Scripts usados el 15-dic-2026 para ordenar las hojas de vida en Drive por
coordinación y revisar cuáles faltan. No forman parte de la aplicación. No se
compilan ni se despliegan.

## Contexto

- La carpeta oficial, la que usa el Organigrama, es «Hojas de Vida D.O Organigrama»:
  `1ZNdLeKoR-KiUqoKnG4NBJT2-sWj6Yy5D`. El `.env` debe tener
  `GOOGLE_DRIVE_CV_FOLDER_ID` con ese valor.
- La carpeta plana «Hojas_De_Vida_OP_Organigrama» (`1GzPn9hjZrE-LSTwV3f6tqQQjbi0RKJZv`)
  tiene copias más viejas. Esa carpeta también quedó ordenada en subcarpetas.
- Mover un archivo en Drive (`addParents`/`removeParents`) conserva el ID, el
  enlace y los permisos. Por eso el enlace guardado en `organigrama.person_cv`
  no se rompe.
- Las hojas de vida de los docentes salen de Orbit (`core.person.cv_url`), no
  de esta carpeta.

## Requisitos

- Ejecutar desde la raíz del backend, que tiene el `.env` y `secrets/`.
- Para leer producción, usar solo lectura a través de Cloud SQL Auth Proxy:
  `cloud-sql-proxy --address 127.0.0.1 --port 5442 it-fab-contenido-edu-6:us-central1:core-database`,
  con estas variables de entorno:
  `DB_HOST=127.0.0.1 DB_PORT=5442 DB_SSL=false PGOPTIONS='-c default_transaction_read_only=on'`.
- Para mover archivos se necesita el permiso de edición de Drive. Se genera
  con `token-edicion.cjs` y queda en `secrets/google-drive-token-edicion.json`,
  que no se versiona.

Comandos:

```
NODE_PATH=./node_modules node_modules/.bin/ts-node --transpile-only --project tsconfig.json scripts/hv-carpetas-coordinacion/<script>.ts
NODE_PATH=./node_modules node scripts/hv-carpetas-coordinacion/<script>.cjs [--aplicar]
```

## Scripts

| Script | Qué hace |
|---|---|
| `propuesta.ts` | Propone una subcarpeta para cada hoja de vida de la carpeta plana. Genera un Excel y un plan JSON. |
| `mover.cjs` | Mueve los archivos según el plan. Por defecto solo simula; con `--aplicar` los mueve y deja un registro. |
| `revertir.cjs` | Devuelve a su sitio los archivos de un registro de movimientos (`--registro=<ruta> --aplicar`). |
| `lista-49.ts` / `mover-49.cjs` | Busca las hojas de vida que estaban solo en la carpeta plana, propone su subcarpeta y las pasa a la oficial. |
| `sin-cv.ts` | Lista las personas activas que no tienen hoja de vida en Drive, ni en el Organigrama, ni en Orbit, agrupadas por coordinación. |
| `cobertura-coordinacion.ts` | Muestra la cobertura de hojas de vida de una coordinación. |
| `verificar*.ts`, `comparar-carpetas.ts`, `duplicados-oficial.ts`, `origen-bd.ts`, `carpeta-original.ts` | Comprobaciones de solo lectura. |
| `token-edicion.cjs` | Genera el permiso de edición de Drive (OAuth local en el puerto 53682). |

`salidas/` contiene nombres y cédulas reales. Está en `.gitignore` y nunca se versiona.
