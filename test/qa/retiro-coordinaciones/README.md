# QA: retiro de coordinaciones de la versión vigente

Reproduce en una base QA sintética el procedimiento de
`docs/RETIRO-COORDINACIONES-20261207.md`. Datos 100 % sintéticos; nunca
producción.

## Armado (PowerShell)

Copia de la base QA de vacantes en un contenedor propio, marcada como QA:

```powershell
docker run -d --name organigrama-qa-retiro -e POSTGRES_USER=qa -e POSTGRES_PASSWORD=qa_local_only `
  -e POSTGRES_DB=organigrama_qa -p 127.0.0.1:5447:5432 postgres:18
docker exec organigrama-qa-vacantes pg_dump -U qa -d organigrama_qa --no-owner --no-privileges > qa.sql
docker cp qa.sql organigrama-qa-retiro:/tmp/qa.sql
docker exec organigrama-qa-retiro psql -U qa -d organigrama_qa -v ON_ERROR_STOP=1 -q -f /tmp/qa.sql
docker cp ..\directory-export\00_marcar_base_qa.sql organigrama-qa-retiro:/tmp/00.sql
docker exec organigrama-qa-retiro psql -U qa -d organigrama_qa -v ON_ERROR_STOP=1 -f /tmp/00.sql
```

Después se ejecutan, en orden:
1. `migrations/042_org_chart_historico_diciembre_2026.sql`: crea la foto.
2. `12_retiro_coordinaciones_qa.sql`: crea el lote DRAFT sobre Prácticas QA
   (900175) y Proyección Social QA (900181), que cuelgan de 900100.
3. `activate-retiro-rama.sql` con `-v accept_hidden_roots=900175,900181 -v expected_hidden=4`.

Backend: `.env` propio apuntando **solo** a `127.0.0.1:5447`, con
`DEV_LOGIN_ENABLED=true` y `NODE_ENV=development`.

## Qué comprobar por API (dev-login)

| Usuario | Comprobación | Esperado con el lote ACTIVE |
|---|---|---|
| `qa_sintetico_admin@cun.edu.co` | `GET /api/org-chart/children/900100` | sin 900175 ni 900181 |
| admin y `qa_sintetico_sinpermisos@cun.edu.co` | `GET /api/org-chart/search?q=Prácticas QA` | `[]` |
| admin | `GET /api/org-chart/competency-people-search` | universo sin 900176 (si tiene perfil MC1) |
| `qa_sintetico_export_ambos@cun.edu.co` | `export/directory`, `export/html` | sin personas de las ramas |
| `desarrollofabrica@cun.edu.co` | `GET /api/org-chart/versions` | incluye `historico-diciembre-2026` bloqueada |
| `desarrollofabrica@cun.edu.co` | `children/900100?versionId=<histórico>&scopeVersionId=none` | con 900175 y 900181 |
| `qa_sintetico_sinpermisos@cun.edu.co` | `versions` y `?versionId=<histórico>` | 403 |

Consulte primero `GET /api/org-chart/change-token`, como hace el frontend cada
20 s. El backend vacía sus cachés cuando observa un token distinto, y el token
se memoiza 5 s.

Para revertir: `retire.sql` con el mismo lote.
