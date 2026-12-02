# QA del exportador PDF (entorno aislado, datos sintéticos)

Todo se ejecuta en local, sin red hacia Google Cloud y sin datos reales:

- base PostgreSQL desechable `organigrama_qa_pdf` (Docker);
- ~200 personas sintéticas y retratos dibujados;
- un servidor de fotos de prueba.

Nunca apunte estos scripts a producción. Los que hablan con un backend
rechazan cualquier URL que no sea `localhost` o `127.0.0.1`.

La arquitectura del exportador está en `docs/EXPORTADOR-PDF.md`.

## Fase 6: renderizador independiente

El QA de la fase 5 (tabla siguiente) sigue intacto. El de la fase 6 convive con él:

| Pieza | Puerto | Arranque |
|---|---|---|
| Renderizador QA (contenedor `organigrama-renderizador-qa`, endurecido) | 3040 (127.0.0.1) | `.\test\qa\pdf-export\iniciar-renderizador-qa.ps1 [-Construir]` |
| Backend QA fase 6 (sin Chromium) | 3024 | `node ../../backend-pdf-servicio/dist/main.js` con cwd `_integracion/qa-pdf-servicio/backend-cwd` |
| Frontend QA fase 6 | 5178 | `VITE_API_BASE_URL=http://localhost:3024 npx vite --port 5178 --strictPort` |

Claves locales RSA en `_integracion/qa-pdf-servicio/claves`:
- fuera de Git;
- ACL de usuario y SYSTEM;
- el renderizador solo monta `publica.pem`.

`backend-cwd/src` es una **junction**: retírela antes de borrar la carpeta.

Scripts de la fase 6:

| Script | Qué prueba |
|---|---|
| `probar-http.cjs --base http://localhost:3024 --salida ../qa-pdf-servicio/salida` | Permisos, descarga, cola y regresión de HTML y Excel. |
| `probar-fallos-renderizador.cjs` | Renderizador caído o no configurado, identidad, tiempo agotado, respuesta inválida, ocupado, cancelación y auditoría que falla. Comprueba que el resto de la aplicación sigue disponible. |
| `probar-aislamiento-chromium.cjs` | Dentro de la imagen del renderizador: usuario, capacidades, solo lectura, credenciales, metadatos, loopback, Internet, `file://` y zombis. |
| `renderizar-sintetico.cjs`, `probar-textos-extremos.cjs` | El documento por el servicio y el control negativo de desbordes. |
| `medir-arquitecturas.cjs --montaje anterior\|nueva` | Latencia p50/p95/p99, memoria y CPU, frío y caliente. |

Ayudas compartidas: `renderizador-qa.cjs`.

## Piezas (fase 5)

| Pieza | Puerto | Origen |
|---|---|---|
| PostgreSQL QA (contenedor `organigrama-qa-vacantes`) | 5436 | Base `organigrama_qa_pdf`, copia de `organigrama_qa` marcada QA |
| Servidor de fotos sintéticas | 5199 | `servidor-fotos-qa.cjs` (solo escucha en 127.0.0.1) |
| Backend QA (rama del PDF) | 3014 | `node <worktree>/dist/main.js` con cwd `_integracion/qa-pdf/backend-cwd` |
| Frontend QA | 5177 | `VITE_API_BASE_URL=http://localhost:3014 npx vite --port 5177` |

`_integracion/qa-pdf/backend-cwd/` contiene:
- el `.env` QA (base 5436, `DEV_LOGIN_ENABLED=true`, `PUBLIC_ASSET_BASE_URL=http://127.0.0.1:5199`);
- una carpeta `public/` vacía;
- una **junction** `src` → `backend-pdf/src`.

Antes de borrar esa carpeta hay que retirar la junction. Si no, el borrado
recursivo puede alcanzar el código fuente del worktree.

## Preparación (una vez)

```bash
# 1) Base QA desechable: copia de organigrama_qa (ya marcada con 00_marcar_base_qa.sql)
docker exec organigrama-qa-vacantes createdb -U qa -T organigrama_qa organigrama_qa_pdf
docker exec -i organigrama-qa-vacantes psql -U qa -d organigrama_qa_pdf -v ON_ERROR_STOP=1 < ../directory-export/00_marcar_base_qa.sql

# 2) Migración 041 (formato 'pdf' en la auditoría) SOLO en esta base
docker exec -i organigrama-qa-vacantes psql -U qa -d organigrama_qa_pdf -v ON_ERROR_STOP=1 < migrations/041_org_chart_directory_export_audit_pdf.sql

# 3) Organigrama sintético + cuenta solo-PDF (idempotente: se puede reaplicar)
node test/qa/pdf-export/generar-seed.cjs > test/qa/pdf-export/10_organigrama_pdf.sql
docker exec -i organigrama-qa-vacantes psql -U qa -d organigrama_qa_pdf -v ON_ERROR_STOP=1 < test/qa/pdf-export/10_organigrama_pdf.sql

# 4) Retratos sintéticos (170 JPEG) y servidor de fotos
node test/qa/pdf-export/generar-fotos-qa.cjs ../qa-pdf/fotos
node test/qa/pdf-export/servidor-fotos-qa.cjs ../qa-pdf/fotos 5199
```

El seed se niega a correr si la base no está marcada como QA, si es Cloud
SQL o si `core.person` contiene personas no sintéticas.

### Cuentas (dev-login, solo QA)

| Correo | Permisos de exportación |
|---|---|
| `qa_sintetico_export_pdf@cun.edu.co` | solo PDF |
| `qa_sintetico_directora@cun.edu.co` | HTML + Excel (sin PDF) |
| `qa_sintetico_admin@cun.edu.co` | ninguno (ORG_ADMIN no habilita exportar) |

### Casos de fotografía del organigrama sintético

| Caso | Resultado esperado |
|---|---|
| Foto válida | Incrustada, reescalada a JPEG de 360 px (o 720 px si es retrato grande) |
| Sin foto | Iniciales |
| Lenta (12 s) | `tiempo-agotado` → iniciales (si la caché del sistema de fotos ya la tiene, se incrusta) |
| Dañada (firma JPEG, cuerpo basura) | Chromium no la decodifica → `danada` → iniciales |
| Inexistente (404) | `sin-foto` → iniciales |
| Grande (6 MB) | `demasiado-grande` → iniciales |
| URL en un dominio no autorizado | `destino-no-autorizado`: no se descarga nada |

## Pruebas

```bash
# Unitarias (Jest): estructura, fotos, HTML, servicio, HTTP, script de permisos
npx jest src/org-chart/pdf-export src/org-chart/org-chart-directory-export src/org-chart/org-chart-export.http.spec.ts src/database/scripts/utils

# Render sin servidor ni base (dist compilado) + análisis del PDF
npm run build
node test/qa/pdf-export/renderizar-sintetico.cjs ../qa-pdf/salida/sintetico.pdf ../qa-pdf/fotos
node test/qa/pdf-export/analizar-pdf.cjs ../qa-pdf/salida/sintetico.pdf

# Comparación visual con el prototipo aprobado (capturas lado a lado)
node test/qa/pdf-export/capturar-paginas.cjs ../qa-pdf/salida/sintetico.html ../qa-pdf/capturas ../prototipo-pdf

# HTTP contra el backend QA: permisos, 403/401, descarga, simultáneas, regresión
node test/qa/pdf-export/probar-http.cjs --simultaneas 5

# Fallos controlados del motor (Chromium ausente, tiempo agotado, maquetación fallida)
node test/qa/pdf-export/probar-fallos-motor.cjs

# Botón en la app (navegador real): visibilidad, carga, doble clic, descarga, revocación
node test/qa/pdf-export/probar-boton-ui.cjs

# Regresión: HTML y Excel idénticos a los de la base (otro backend en :3015 con la base compilada)
node test/qa/pdf-export/comparar-regresion.cjs --base http://localhost:3015 --rama http://localhost:3014

# Contenedor (imagen local, límites tipo Cloud Run)
docker build --build-arg PROFILE_PHOTOS_MODE=synthetic -t organigrama-backend:qa-pdf-local .
node test/qa/pdf-export/medir-contenedor.cjs --memoria 1g
```

Notas:

- **Fallos del motor.** `probar-fallos-motor.cjs` levanta instancias temporales
  en :3016. El tiempo agotado se prueba directamente contra el motor, porque
  `PDF_RENDER_TIMEOUT_MS` tiene un mínimo de 5 s: un valor menor vuelve al
  defecto, a propósito.
- **Dev-login en el contenedor.** `medir-contenedor.cjs` obtiene el token del
  backend QA del host. Dentro del contenedor el dev-login está bloqueado
  (`HOST_NO_LOCAL`) y así debe seguir.
- **Vitest en Windows.** Ejecute vitest con la ruta `C:\…` (PowerShell). Con
  `c:/…` (Git Bash) carga dos copias del *runner* y falla con
  «Cannot read properties of undefined (reading 'config')».

## Limpieza

1. Detenga el backend (3014), el frontend (5177) y el servidor de fotos (5199).
2. `docker exec organigrama-qa-vacantes dropdb -U qa organigrama_qa_pdf`
3. Retire la junction `backend-cwd/src`. Después borre `_integracion/qa-pdf`,
   comprobando antes la ruta absoluta. Esa carpeta tiene los PDF, las
   capturas y los retratos generados.
