# Organigrama: continuidad del trabajo (corte del 27-nov-2026)

Documento para retomar el trabajo desde otro computador o en otra conversación. No contiene credenciales. Si algo de aquí contradice al código o a Cloud Run, manda lo verificado; actualice este documento.

## 1. Estado actual

> **Actualización del 18-dic-2026: «2.º al mando» desde Planta Activa de Orbit, EN PRODUCCIÓN.** Esta nota prevalece sobre las siguientes.
> - **Producción** (verificada en Cloud Run el 18-dic-2026):
>   - backend `organigrama-backend-robusto-4042718` (rama `feat/segundo-al-mando-20261218`, sobre `86d972d`) al 100 %, etiqueta `segundo-mando`. Cloud Build `2b42668f`, 7 fotos indexadas;
>   - frontend `organigrama-frontend-robusto-b2fdbea` (misma rama, sobre `54e93a9`) al 100 %, etiqueta `segundo-mando`. Imagen `organigrama-frontend:robusto-b2fdbea` (`sha256:dbd6046f…`), Cloud Build `96bcb5c8`.
>   - Antes de este despliegue corrían `robusto-86d972d` (etiqueta `pdf-docentes`) y `robusto-54e93a9` (etiqueta `header`).
> - **Qué cambió:**
>   - Cada nodo trae `second_in_command_scopes`, leído de `core.person.second_in_command_scopes`, que Orbit administra en Planta Activa. Son las unidades en las que la persona es segunda al mando de su responsable. Se lee directo de la base compartida, sin HTTP a Orbit.
>   - Solo en la versión vigente con Planta; las versiones históricas y los borradores lo devuelven vacío. Es un dato organizacional: se adjunta después de la redacción, igual que las novedades.
>   - Si la base no tiene la columna o la consulta falla, sale vacío y el árbol no se rompe.
>   - Frontend: píldora violeta «2.º al mando» junto a la de novedades. La unidad aparece en el título.
> - **Validación:** jest de `src/org-chart` 933 OK; vitest 474 OK; API contra la copia local con admin y control negativo; revisiones con configuración idéntica a las anteriores; salud 200, foto y exportadores 401, dev-login 404; sin errores en los registros tras mover el tráfico.
> - **Procedimiento del frontend usado:** `git archive` del commit → `gcloud builds submit <dir> --tag=…/organigrama-frontend:robusto-<sha7>` → `gcloud run deploy organigrama-frontend --image=… --revision-suffix=robusto-<sha7> --no-traffic --tag=<tag>` → `update-traffic`.
> - **Base para los próximos despliegues:** backend debe contener `4042718`; frontend debe contener `b2fdbea`.
> - **Reversión:**
>   - Frontend: `gcloud run services update-traffic organigrama-frontend --to-revisions=organigrama-frontend-robusto-54e93a9=100 --region=us-central1 --project=it-fab-contenido-edu-5`.
>   - Backend: `gcloud run services update-traffic organigrama-backend --to-revisions=organigrama-backend-robusto-86d972d=100 --region=us-central1 --project=it-fab-contenido-edu-5`.
>   - Son independientes: el frontend anterior ignora el campo nuevo, y con el backend anterior la píldora simplemente no aparece. No hay datos que revertir.

> **Actualización del 10-dic-2026 (19:35 UTC): docentes en el buscador de skills (programa + asignaturas), EN PRODUCCIÓN.** Esta nota prevalece sobre las siguientes.
> - **Producción** (verificada en Cloud Run el 10-dic-2026):
>   - backend `organigrama-backend-robusto-2c45b04` (rama `feat/skills-docentes-20261210`, sobre `9b6043f` = `7d3e343` + docs) al 100 %, etiqueta `docentes`. Cloud Build `8bab4295`, 7/7 fotos verificadas por SHA256;
>   - frontend `organigrama-frontend-robusto-6a2a608` (rama `feat/skills-docentes-20261210`, sobre `8e77c45`) al 100 %, etiqueta `docentes`. Imagen `organigrama-frontend:robusto-6a2a608` (`sha256:bdc11cb9…`), Cloud Build `68c5ad1e`.
> - **Qué cambió:**
>   - El buscador tiene un selector Admin./Docentes (`population=docentes`).
>   - Cada docente tiene como skill primaria su programa (`core.person.program_id`, pseudo-especialidad `DOCENCIA`).
>   - Como skills secundarias suma las asignaturas que dicta, leídas de `academic_workload.academic_load` + `subject` en solo lectura (pseudo-especialidad `ASIGNATURAS`).
>   - El área de cada asignatura sale de reglas por palabras clave. Si ninguna aplica, se usa el área mayoritaria de quienes la dictan.
>   - Si la carga académica no se puede leer, el buscador sigue con solo el programa y deja un aviso en los registros.
> - **Dependencia nueva:** el esquema `academic_workload`, del aplicativo Carga Académica.
> - **Validación:**
>   - jest de `src/org-chart` 886 OK; vitest 384 OK; interfaz local contra la copia de datos reales.
>   - Candidata con 43 campos iguales a `7d3e343`: salud 200, 401 sin sesión, dev-login 404. El bundle del frontend apunta al backend de producción.
> - **Base para los próximos despliegues:** backend debe contener `2c45b04`; frontend debe contener `6a2a608`.
> - **Reversión:**
>   - Frontend: `gcloud run services update-traffic organigrama-frontend --to-revisions=organigrama-frontend-robusto-8e77c45=100 --region=us-central1 --project=it-fab-contenido-edu-5`.
>   - Backend: `gcloud run services update-traffic organigrama-backend --to-revisions=organigrama-backend-robusto-7d3e343=100 --region=us-central1 --project=it-fab-contenido-edu-5`.
>   - Se puede revertir solo el frontend. Si se revierte el backend, revertir también el frontend: el selector Docentes requiere el backend nuevo.

> **Actualización del 10-dic-2026 (15:44 UTC): menciones del perfil por área en el desplegable de skills, EN PRODUCCIÓN.** Esta nota prevalece sobre las siguientes.
> - **Producción** (verificada en Cloud Run el 10-dic-2026, 15:44 UTC):
>   - backend `organigrama-backend-robusto-7d3e343` (`7d3e343`, rama `feat/skills-fuentes-20261210`, sobre `a58f0bd` = `8a6fc59` + docs) al 100 %, etiqueta `menciones-areas`. Cloud Build `b30f6418`, 7 fotos;
>   - frontend sin cambios: `organigrama-frontend-robusto-8e77c45` al 100 %. Hay una revisión de frontend `robusto-b5cdd2e` (etiqueta `colores-area`) al 0 % creada por otra sesión; no se tocó.
> - **Qué cambió:** el autocompletado ofrece, tras las skills del catálogo, una opción por área: ««ia» en herramientas y hoja de vida · Menciones · Ingeniería de software · 2 personas», con el color del área. Al elegirla, el árbol filtra a quienes lo mencionan en esa área. Claves `DOMINIO|MENCION|texto`, validadas y acotadas al alcance. Ver `docs/BUSCADOR-SKILLS-ARBOL.md`.
> - **Limitación conocida:** con una sola opción de menciones elegida, el frontend `8e77c45` ofrece el enlace al explorador, que busca solo por el dominio (aviso SPECIALTY_INVALID). Se corrige con un ajuste menor del frontend.
> - **Validación:** jest de `src/org-chart` 861 OK; interfaz local («ia»: 6 áreas; «excel»: 24 personas en 6 áreas); candidata con 51 campos iguales a `8a6fc59`; arranque con reintentos de conexión a la base (la primera instancia se relanzó y la segunda conectó); salud 200, 401 sin sesión, dev-login 404, CORS 204.
> - **Base para los próximos despliegues:** cualquier rama de backend debe contener `7d3e343`.
> - **Reversión:** solo el backend, `gcloud run services update-traffic organigrama-backend --to-revisions=organigrama-backend-robusto-8a6fc59=100 --region=us-central1 --project=it-fab-contenido-edu-5` (etiqueta `menciones`).

> **Actualización del 10-dic-2026 (tarde): términos del buscador de skills también por herramientas del perfil y hoja de vida, EN PRODUCCIÓN.** Esta nota prevalece sobre las siguientes.
> - **Producción** (verificada en Cloud Run el 10-dic-2026, 14:59 UTC):
>   - backend `organigrama-backend-robusto-8a6fc59` (`8a6fc59`, rama `feat/skills-fuentes-20261210`, sobre `66167dd` = `d1d111b` + docs) al 100 %, etiqueta `menciones`. Cloud Build `82edf677`, 7/7 fotos;
>   - frontend sin cambios: `organigrama-frontend-robusto-8e77c45` al 100 %, etiqueta `coordinadores`.
> - **Qué cambió:** un término («IA», «Excel») se cumple también si la persona lo menciona en las herramientas de su perfil MC1 o en las skills extraídas de su hoja de vida (nunca la evidencia), solo por palabras completas. Las menciones no son skills elegibles y el explorador no cambia. Léxico `2026-12-10.2` (herramientas → concepto). Regla 4e de `docs/BUSCADOR-SKILLS-ARBOL.md`. Sin migraciones ni cambios de frontend.
> - **Validación:**
>   - jest de `src/org-chart`: 858 OK; catálogo sin pérdidas en 105 consultas; en la copia local, «IA» pasa de 6 a 36 personas y «Excel» de 0 a 24;
>   - candidata con 51 campos de configuración iguales a `d1d111b`; arranque con un reintento de conexión a la base (el segundo conectó); 7 fotos; salud 200; 401 sin sesión; dev-login 404; CORS del frontend productivo 204.
> - **Pendiente:** prueba con sesión real. Si la lectura de la hoja de vida fallara en producción, el término sigue con las herramientas y queda el aviso «Skills de hoja de vida no disponibles» en el registro.
> - **Siguiente fase (B):** palabras clave registradas perfil por perfil para quien no lo dice en ningún dato (el usuario indicará personas y categorías). Requiere tabla nueva y autorización.
> - **Base para los próximos despliegues:** cualquier rama de backend debe contener `8a6fc59`.
> - **Reversión:** solo el backend, `gcloud run services update-traffic organigrama-backend --to-revisions=organigrama-backend-robusto-d1d111b=100` (etiqueta `siglas`). El frontend no se toca. No hay datos que revertir.

> **Actualización del 10-dic-2026: escritura progresiva y siglas en el buscador de skills, EN PRODUCCIÓN.** Esta nota prevalece sobre las siguientes.
> - **Producción** (verificada en Cloud Run el 10-dic-2026, 13:23 UTC):
>   - backend `organigrama-backend-robusto-d1d111b` (`d1d111b`, rama `feat/skills-siglas-20261210`, sobre `fcd7c64` = `79840ee` + docs) al 100 %, etiqueta `siglas`. Imagen `sha256:099dd0e3…`, Cloud Build `f723e979`, 7/7 fotos;
>   - frontend sin cambios: `organigrama-frontend-robusto-8e77c45` al 100 %, etiqueta `coordinadores`.
> - **Qué cambió:** solo el comparador del autocompletado de skills. Al escribir «inteligencia», «intel» o «inteligencia a» ya aparecen las skills de IA; las frases de 3 o más palabras buscan también sus siglas; el léxico `2026-12-10.1` incluye las siglas del catálogo. Las reglas nuevas solo agregan resultados. Detalle y calibración en `docs/BUSCADOR-SKILLS-ARBOL.md`. Sin migraciones ni cambios de frontend.
> - **Validación:**
>   - jest de `src/org-chart`: 835 OK;
>   - revisión candidata con 51 campos de configuración iguales a `79840ee` (incluye `EVAL_DB_*`, JWT v1 y `PDF_*`);
>   - 7 fotos indexadas; salud 200; 401 sin sesión; dev-login 404; CORS del frontend productivo 204.
> - **Base para los próximos despliegues:** cualquier rama de backend debe contener `d1d111b`.
> - **Reversión:** solo el backend, `gcloud run services update-traffic organigrama-backend --to-revisions=organigrama-backend-robusto-79840ee=100` (etiqueta `coordinadores`). El frontend no se toca. No hay datos que revertir.

> **Actualización del 9-dic-2026 (tarde): competencias para coordinadores, EN PRODUCCIÓN.** Esta nota prevalece sobre las siguientes.
> - **Producción:**
>   - backend `organigrama-backend-robusto-79840ee` al 100 %, etiqueta `coordinadores`, con la misma configuración que `78deab9-eval` (incluye `EVAL_DB_*` y el secreto);
>   - frontend `organigrama-frontend-robusto-8e77c45` al 100 %, etiqueta `coordinadores`.
> - **Activación completa:** secreto creado; IP de la NAT autorizada en Evaluaciones (`organigrama-backend-nat`); `ORG_PERFORMANCE_READ` concedido en producción a las 5 personas. El usuario lo validó con su sesión.
> - **Qué cambió:**
>   - `GET /api/org-chart/evaluation-competencies/access` devuelve `FULL`, `TEAM_NAMES_ONLY` o `NONE`.
>   - Los coordinadores (`core.person.hierarchy_id` 2 o 3) ven las competencias de su equipo (descendientes en la versión vigente) **solo con los nombres**: la nota, el nivel, los conteos y las fechas no salen del servidor.
>   - Su propia ficha y las personas fuera de su equipo responden 403.
> - **Reversión:**
>   - `gcloud run services update-traffic organigrama-backend --to-revisions=organigrama-backend-robusto-78deab9-eval=100` (etiqueta `competencias-eval`);
>   - `gcloud run services update-traffic organigrama-frontend --to-revisions=organigrama-frontend-robusto-ccbd688=100` (etiqueta `competencias`).
>   - Hay que revertir los dos juntos: el frontend nuevo consulta `/access`, que el backend anterior no tiene (respondería 404 y se trataría como `NONE`).

> **Actualización del 9-dic-2026: competencias organizacionales desde Evaluaciones 360, EN PRODUCCIÓN (aún sin activar).** Esta nota prevalece sobre las siguientes.
> - **Producción verificada en Cloud Run el 9-dic-2026:**
>   - backend `organigrama-backend-robusto-78deab9` (rama `feat/competencias-evaluaciones-20261209`, sobre `2ae0bae`) al 100 %, etiqueta `competencias`, desplegado con `desplegar-backend-produccion.ps1` (fotos indexadas: 7);
>   - frontend `organigrama-frontend-robusto-ccbd688` (misma rama, sobre `b5cdd2e`, más `79178a6` como `33c46b3`) al 100 %, etiqueta `competencias`; imagen `organigrama-frontend:robusto-ccbd688` (`sha256:672fc08c…`).
>   - Configuración de ambas revisiones idéntica a `69dd6b9` / `b5cdd2e`: variables, secretos (JWT, token de Drive), PDF, conector VPC y cuenta de servicio. Ninguna etiqueta borrada.
> - **Qué cambió:**
>   - `GET /api/org-chart/person/:id/evaluation-competencies` devuelve las 5 mejores competencias por perspectiva (jefe, equipo, autoevaluación) de los últimos 6 meses de Evaluaciones 360. Exige el permiso nuevo `ORG_PERFORMANCE_READ`.
>   - La sección «Competencias organizacionales» va al final del módulo Competencias de la ficha.
>   - El botón de hoja de vida describe su origen, Organigrama u Orbit (`79178a6`, que estaba pendiente desde el 7-dic).
> - **Activación pendiente (scripts en `_integracion/competencias-produccion/`, fuera de Git):**
>   1. Secreto `organigrama-evaluaciones-db-password` en edu-5, con acceso solo para la cuenta de servicio del backend.
>   2. Variables `EVAL_DB_HOST=35.193.47.3`, `EVAL_DB_PORT=5432`, `EVAL_DB_NAME=evaluaciones-360`, `EVAL_DB_USER`, `EVAL_DB_SSL=true` y `EVAL_DB_PASSWORD` (desde el secreto). Requiere una revisión nueva.
>   3. Agregar la IP de la NAT `organigrama-egress` (`34.133.225.159`, asignada automáticamente) a las redes autorizadas de `gen-lang-client-0710567437:evaluaciones-360-cun`. Es un cambio en la instancia de otro equipo.
>   4. Conceder `ORG_PERFORMANCE_READ` en la base `core` de producción a desarrollofabrica@, Iron, Raúl, Sara y Cindy.
>   - Sin estos pasos el endpoint responde 403 a todos y la sección no se pinta.
> - **Reversión:**
>   - `gcloud run services update-traffic organigrama-backend --to-revisions=organigrama-backend-robusto-69dd6b9=100` (etiqueta `busqueda-general`);
>   - `gcloud run services update-traffic organigrama-frontend --to-revisions=organigrama-frontend-robusto-b5cdd2e=100` (etiqueta `colores-area`).
>   - Son independientes entre sí.
> - **Base para los próximos despliegues:** backend con `78deab9`; frontend con `ccbd688`.

> **Actualización del 7-dic-2026 (noche, 2): colores por área en el panel de skills, EN PRODUCCIÓN.** Esta nota prevalece sobre las siguientes.
> - **Producción verificada en Cloud Run el 7-dic-2026:** frontend `organigrama-frontend-robusto-b5cdd2e` (`b5cdd2e`, rama `feat/skills-busqueda-20261207`, sobre `817fcee`) al 100 %, etiqueta `colores-area`; imagen `organigrama-frontend:robusto-b5cdd2e` (`sha256:a49c1f1d…`). Backend sin cambios: `organigrama-backend-robusto-69dd6b9`.
> - **Qué cambió:** los 14 dominios MC1 se agrupan en 6 áreas con color y forma propios en los chips y el autocompletado; botón «Colores por área» con la leyenda; panel de 22 a 27rem con tipografía mayor. Solo visual. Detalle en el `docs/BUSCADOR-SKILLS-ARBOL.md` del frontend.
> - **Validación:** vitest 298; E2E 47/47 en QA; revisión de la interfaz con la copia local de producción (`_integracion/local-produccion`); revisión etiquetada con configuración idéntica a `817fcee` y bundle con la API de producción.
> - **Base para los próximos despliegues del frontend:** debe contener `b5cdd2e`.
> - **Reversión:** `gcloud run services update-traffic organigrama-frontend --to-revisions=organigrama-frontend-robusto-817fcee=100` (etiqueta `busqueda-general`). Es compatible con el backend actual.

> **Actualización del 7-dic-2026 (noche): calidad de búsqueda y búsqueda general del buscador de skills, EN PRODUCCIÓN.** Esta nota prevalece sobre las siguientes.
> - **Producción verificada en Cloud Run el 7-dic-2026:**
>   - backend `organigrama-backend-robusto-69dd6b9` (`69dd6b9`, rama `feat/skills-busqueda-20261207`, sobre `b1cfdaf` + `7749233`) al 100 %, etiqueta `busqueda-general`;
>   - frontend `organigrama-frontend-robusto-817fcee` (`817fcee`, rama `feat/skills-busqueda-20261207`, sobre `c677f63`) al 100 %, etiqueta `busqueda-general`. Imagen `organigrama-frontend:robusto-817fcee` (`sha256:0ed9cc1d…`).
> - **Qué cambió:** comparación por términos y léxico versionado (`2026-12-07.2`) en el autocompletado; criterios `contexts` (especialidad o dominio) y `terms` («todas las skills con…») en `competency-tree-search`. Detalle en `docs/BUSCADOR-SKILLS-ARBOL.md`. Sin migraciones.
> - **Validación:** jest 788 (src/org-chart); vitest 293; E2E `localizar-persona-arbol` + `skills-arbol` 46/46 dos veces en QA; revisiones etiquetadas con configuración idéntica a `b1cfdaf` / `c677f63`, 7 fotos indexadas, dev-login 404, salud 200 y 401 sin sesión.
> - **Base para los próximos despliegues:** cualquier rama que se despliegue debe contener `69dd6b9` (backend) y `817fcee` (frontend). En particular, el frontend pendiente de `feat/cv-orbit-planta-20261207` (`79178a6`) parte de `c677f63`: desplegarlo tal cual retiraría el buscador nuevo.
> - **Reversión:** `gcloud run services update-traffic organigrama-backend --to-revisions=organigrama-backend-robusto-b1cfdaf=100` (etiqueta `hoja-vida`) y `gcloud run services update-traffic organigrama-frontend --to-revisions=organigrama-frontend-robusto-c677f63=100` (etiqueta `skills`). Se puede revertir solo el frontend (el backend nuevo acepta el anterior); si se revierte el backend, hay que revertir también el frontend, porque el backend anterior ignora `contexts` y `terms`. No hay cambios de base de datos que revertir.

> **Actualización del 7-dic-2026 (tarde): hoja de vida desde Planta Activa de Orbit, EN PRODUCCIÓN.** Esta nota prevalece sobre las siguientes.
> - **Producción verificada en Cloud Run el 7-dic-2026:**
>   - backend `organigrama-backend-robusto-b1cfdaf` (`b1cfdaf`, rama `feat/cv-orbit-planta-20261207`, sobre `ec21a9d`) al 100 %, etiqueta `hoja-vida`;
>   - frontend `organigrama-frontend-robusto-c677f63` al 100 %, etiqueta `skills` (sin cambios).
> - **Qué cambió:** `GET /api/org-chart/person/:id/cv` usa primero `organigrama.person_cv` y, si no hay, `core.person.cv_url` (el enlace que Orbit administra en Planta Activa). Misma política de visibilidad que la ficha completa. Personas activas con hoja de vida visible: 159 → 1.156.
> - **MC1 no cambia:** sigue leyendo solo `person_cv`. Los enlaces de Orbit no se copiaron a `person_cv`.
> - **Frontend pendiente (opcional):** `feat/cv-orbit-planta-20261207` (`79178a6`) solo cambia la descripción del botón según el origen. Sin desplegar.
> - **Validación:** QA con `test/qa/cv-orbit/12_cv_url_orbit.sql` (admin, control negativo y la propia persona); revisión etiquetada con 7 fotos indexadas, dev-login 404, salud 200 y 401 sin sesión; configuración idéntica a `8dcd9b2`.
> - **Reversión:** `gcloud run services update-traffic organigrama-backend --to-revisions=organigrama-backend-robusto-8dcd9b2=100` (etiqueta `retiro`). No hay cambios de base de datos que revertir.

> **Actualización del 7-dic-2026: retiro de Proyección Social y Desarrollo Profesional, EN PRODUCCIÓN.** Esta nota prevalece sobre la del 6-dic.
> - **Producción verificada en Cloud Run el 7-dic-2026:**
>   - backend `organigrama-backend-robusto-8dcd9b2` (`8dcd9b2e2dddc291aff2bc88fb27090af5a0bc04`, rama `release/retiro-coordinaciones-20261207`) al 100 %, etiqueta `retiro`;
>   - frontend `organigrama-frontend-robusto-c677f63` al 100 %, etiqueta `skills` (sin cambios).
> - La nota del 6-dic quedó desactualizada: antes de este despliegue ya corrían `robusto-1203c1a` / `robusto-c677f63`, es decir, `integracion/pdf-skills-20261206` con el buscador de skills.
> - **Reversión del código:** `robusto-1203c1a` (etiqueta `skills`). Para devolver las coordinaciones basta `retire.sql` con el lote; ver `docs/RETIRO-COORDINACIONES-20261207.md`.
> - **Base de producción:** 042 aplicada (histórico `historico-diciembre-2026`, id 7, 1573 aristas) y 043 aplicada. Lote `retiro-proyeccion-social-desarrollo-profesional-2026-12` ACTIVE, con 44 personas activas fuera del mapa.
> - El despliegue usó el procedimiento anterior a la fase 8F.2, porque la cuenta dedicada `organigrama-backend@` y sus secretos aún no existen. Producción sigue con la cuenta compartida. La 8F.2 (`seguridad/cuenta-dedicada-8f2`) sigue pendiente.
> - La rama `feat/retiro-coordinaciones-20261207` es el mismo cambio, rebasado sobre la 8F.2; no es lo desplegado.

> **Actualización del 6-dic-2026 (fase 7A).** Esta sección prevalece sobre las líneas siguientes donde las contradiga.
>
> - **Producción con el exportador PDF publicado** (6-dic-2026, 10:49):
>   - backend `organigrama-backend-robusto-b710a70-final` (`b710a70e969515397c3513c7dec06a8748230bcb`) al 100 %, etiqueta `pdf-publicacion`;
>   - frontend `organigrama-frontend-robusto-c5409a6` (`c5409a6ba87b8889777d83f4e660e30916a939f6`) al 100 %;
>   - renderizador `031997b-gen2-s2-compartida`.
> - `AUTH_JWT_SECRET` es una referencia a Secret Manager (`organigrama-auth-jwt-secret`, v1). La migración 041 está aplicada. El PDF solo lo tiene `desarrollofabrica`. Informe: `_integracion/qa-pdf-servicio/cloudrun-8g1/PUBLICACION-PDF-8G1.md`, fuera de Git.
> - **Reversión ordinaria:** `b710a70-final` / `c5409a6`, que conserva el PDF. `robusto-06ecd19-segura` / `b3d2927` quita el PDF y no es la reversión ordinaria. Nunca `robusto-06ecd19` sin `-segura`.
> - **Buscador de skills integrado en local:** rama `integracion/pdf-skills-20261206` en los dos repositorios, sobre esas bases. Sin *push* y sin desplegar. Ver `docs/INTEGRACION-PDF-SKILLS-20261206.md`.

- **Producción:** la versión robusta de Organigrama más todo lo entregado hasta el 27-nov-2026.
  - Base robusta: mapa, Orbit, MC1, Presentación y videos, PersonContactEditor y exportadores HTML/Excel con permisos y auditoría.
  - Rediseño del HTML v1 y ajuste de analistas.
  - Vacantes de Orbit en el panel y en el mapa.
  - Versionamiento visible solo para la cuenta de desarrollo.
- **Pendiente de desplegar, ya publicado:** requisiciones de la Coordinación General con el emblema de su coordinación. Corresponde al backend `d90e9fb` y al frontend `450aa7f`; ver §5.
- **`main` está obsoleta en ambos repositorios.** No es la base del trabajo, no se modifica y no se fusiona.
  - Backend `main` = `64a720f`, frontend `main` = `a61ef0e`.
  - Las ramas de trabajo **no** descienden de `main`.
- **Exportador PDF (1-dic-2026): implementado solo en QA.** Ramas `feat/exportador-pdf-20261201` en ambos repositorios; backend desde `4edf9e3` y frontend desde `3e17843`, en los worktrees `_integracion/backend-pdf` y `_integracion/frontend-pdf`.
  - Sin desplegar, sin migración 041 en producción y sin permisos concedidos.
  - Ver §11 y `docs/EXPORTADOR-PDF.md`.
- No hay GitHub Actions ni triggers de Cloud Build: un `push` **no despliega**. Los despliegues son manuales (ver §5 y `docs/DEPLOY_PRODUCCION.md`).
- **Desde el 1-dic-2026, el backend se despliega solo con `scripts/release/desplegar-backend-produccion.ps1`** (`cloudbuild.production.yaml`).
  - Ese procedimiento recupera del bucket privado las fotografías manuales y las verifica.
  - El procedimiento anterior (`git archive` + `gcloud run deploy --source`) las perdía y ahora falla a propósito.
  - Ver `docs/FOTOS-MANUALES.md`.

## 2. Frontend

| Dato | Valor |
|---|---|
| Repositorio | https://github.com/DesarrolloFabrica/Organigrama_Frontend |
| Rama de trabajo | `feat/vacantes-por-coordinacion-20261125` |
| Punta publicada | `450aa7ffb3e415f749177b752c1e27fcaecc1113` (`450aa7f`). Añade el emblema de la coordinación junto a cada vacante del resumen. **No desplegada** |
| En producción | `122d969` → `organigrama-frontend-robusto-122d969` (tag `vacantes`), al 100 % desde el 26-nov-2026 |
| Revisión para revertir | `organigrama-frontend-robusto-16b490d` (tag `robusto`) |
| Worktree original | `C:\dev\Organigrama\_integracion\frontend` |

Linaje de la rama:

| Commit | Contenido |
|---|---|
| `16b490d` | Robusta: mapa, Orbit, MC1, Presentación y videos, PersonContactEditor y botones HTML/Excel por permiso (rama `integracion/organigrama-exportadores-20261123`) |
| `0b7a7b6` | Panel con requisiciones del nodo |
| `ab46ccd` | Indicador «Plazas solicitadas» |
| `b8f4afc` | Vacantes de Orbit como tarjetas en el mapa |
| `af841e7` | La tarjeta de requisición dice solo «Vacante» |
| `122d969` | Selector de versiones solo para la cuenta de desarrollo (**producción**) |
| `450aa7f` | Emblema de la coordinación junto a cada vacante |

## 3. Backend

| Dato | Valor |
|---|---|
| Repositorio | https://github.com/DesarrolloFabrica/Organigrama_Backend |
| **Rama base de trabajo** | **`integracion/organigrama-20261127`**, en `64198073efd04fb8865791d652b36df5eda0055f` (`6419807`) más este commit de documentación |
| En producción | `f2a4ffb` → `organigrama-backend-robusto-f2a4ffb` (tag `analistas-juntas`), al 100 % desde el 27-nov-2026 16:03 |
| Revisión para revertir | `organigrama-backend-robusto-0f13a17` (tag `vacantes`) |
| Worktree original | `C:\dev\Organigrama\_integracion\backend-integrado` |

La rama base une las dos líneas que salieron de `0f13a17`: vacantes (`d90e9fb`) y el ajuste de analistas (`f2a4ffb`, aplicado con `cherry-pick -x` como `6419807`). **Los próximos despliegues del backend salen de esta rama.**

Linaje lineal:

| Commit | Contenido |
|---|---|
| `d060340` | Integración robusta |
| `2928dee` | Fase 2: los exportadores leen datos vigentes |
| `c5f2a0f` | Fase 3: Excel con 10 pestañas |
| `6736e60` | Rediseño HTML v1 |
| `cc30ecf` | Docs de continuidad del 24-nov |
| `b4b3a71` | Requisiciones de Orbit con el alcance del nodo del panel |
| `ee48a2d` | Corrección del seed de requisiciones de QA |
| `0f13a17` | Versionamiento solo para la cuenta de desarrollo |
| `d90e9fb` | Alcance `direction`: la Coordinación General recibe las requisiciones de sus coordinaciones, y cada requisición trae `coordination` |
| `6419807` | Analistas juntos en la vista jerárquica del HTML (= `f2a4ffb`) |

Ramas anteriores conservadas en GitHub, sin cambios:
- `rediseno-html/etapa1-iconos-20261124`;
- `rediseno-html/analistas-juntas-20261127`;
- `feat/vacantes-por-coordinacion-20261125`, que en GitHub sigue en `0f13a17` (su `d90e9fb` está dentro de la rama base);
- `fase3/…`, `fase2/…` e `integracion/organigrama-exportadores-20261123`.

## 4. Funcionalidades terminadas

- **Exportador Excel** (`GET /api/org-chart/export/directory`).
  - Tiene 10 pestañas: Base general, Dirección y 8 coordinaciones.
  - Los datos se leen vigentes en cada descarga.
  - Valida permisos en `core.person_permission` y registra la auditoría *fail-closed*.
- **Exportador HTML** (`GET /api/org-chart/export/html`).
  - Mismos datos, permisos y auditoría que el Excel.
  - Rediseño v1: iconos oficiales incrustados, color por coordinación con contraste WCAG, menú LED, vista jerárquica en azul profundo y sin JavaScript.
  - Analistas juntos al final de su grupo en la vista jerárquica.
  - Detalle en `docs/rediseno-html/README.md`.
- **Vacantes de Orbit** (`/api/org-chart/vacancies`).
  - Panel con las requisiciones del nodo seleccionado, con su alcance.
  - Indicador «Plazas solicitadas» y tarjetas «Vacante» en el mapa.
  - Pendiente de despliegue: la Coordinación General (alcance `direction`) ve sus requisiciones, con el emblema de su coordinación.
- **Versionamiento** (selector y vistas de versiones): solo para `desarrollofabrica@cun.edu.co`. El resto ve la versión oficial.

## Restricción: buscador de skills y exportador PDF (4-dic-2026; cumplida el 6-dic-2026)

> **Histórico.** El PDF se publicó el 6-dic-2026: backend `b710a70-final` y frontend `c5409a6`.
>
> El buscador se integró sobre esos SHA en `integracion/pdf-skills-20261206`, con los 12 commits por `cherry-pick -x` y sin conflictos (ver `docs/INTEGRACION-PDF-SKILLS-20261206.md`). Siguen vigentes:
> - el despliegue al 0 % con etiqueta y autorización expresa;
> - la prohibición de desplegar las ramas originales de skills, que retirarían el PDF.
>
> Lo que sigue documenta la regla de entonces.

Había dos desarrollos en paralelo que parten de los **mismos commits de producción**: backend `06ecd19` y frontend `b3d2927`.

| Desarrollo | Ramas | Estado |
|---|---|---|
| Exportador PDF | Las suyas: candidatas BE `b710a70` / FE `c5409a6` y siguientes. Se lleva en otra sesión de trabajo. | **Publicado el 6-dic-2026** (antes: «se despliega primero») |
| Buscador de skills | `feat/localizar-persona-arbol-20261204`, en los dos repositorios | Desarrollo por fases en local y en QA aislado |

**Reglas mientras el PDF no esté desplegado:**
- El buscador continúa solo en su entorno local y en su QA aislado (5187/3063/5438), con una instancia de solo lectura para datos reales (5173/3066/5443).
- No se integran todavía los cambios del PDF en el buscador, ni al revés.
- No se despliega ni se modifica producción. No se tocan las ramas, worktrees, instancias, permisos, migraciones ni el renderizador del PDF.
- `main` no se modifica ni se fusiona.
- Cada cambio del buscador va en un **commit independiente** que se respalda en su rama de GitHub. Así se pueden aplicar con `cherry-pick` uno por uno.
- Los archivos compartidos y sus riesgos se documentan en `docs/BUSCADOR-SKILLS-EXPEDIENTE.md` §11.

**Procedimiento cuando el PDF esté desplegado:**
1. El usuario entrega los SHA definitivos de frontend y backend que queden al 100 %. Se verifican en Cloud Run.
2. Se crea una **rama de integración nueva** desde esos SHA.
3. Se incorporan **exclusivamente** los commits del buscador, listados en el expediente §1.
4. Antes de desplegar se ejecutan las pruebas de regresión de las dos funcionalidades y de las anteriores: exportadores HTML/Excel/PDF, vacantes, versionamiento, fotos y explorador. Ver el expediente §12.
5. El despliegue se hace al 0 % con etiqueta y requiere autorización expresa.

## 5. Despliegue en producción

- **Proyecto y región:** `it-fab-contenido-edu-5`, `us-central1`.
- **Servicios:** `organigrama-backend` y `organigrama-frontend`.
- **Revisiones del backend conservadas, con su tag:**

  | Tag | Revisión | Uso |
  |---|---|---|
  | `analistas-juntas` | `…-robusto-f2a4ffb` | Activa |
  | `vacantes` | `…-robusto-0f13a17` | Reversión inmediata |
  | `html-v1` | `…-robusto-6736e60` | Anterior |
  | `fase3` | `…-robusto-c5f2a0f` | Anterior |
  | `fase2` | `…-robusto-2928dee` | Anterior |
  | `robusto` | `…-robusto-d060340` | Anterior |
  | `candidate` | `organigrama-backend-00113-hep` | Anterior |

- **Revisiones del frontend:** `organigrama-frontend-robusto-122d969` (tag `vacantes`, activa) y `…-robusto-16b490d` (tag `robusto`).
- **Reversión, solo ante una regresión crítica:**

  ```powershell
  gcloud run services update-traffic organigrama-backend  --to-revisions=organigrama-backend-robusto-0f13a17=100  --region=us-central1 --project=it-fab-contenido-edu-5
  gcloud run services update-traffic organigrama-frontend --to-revisions=organigrama-frontend-robusto-16b490d=100 --region=us-central1 --project=it-fab-contenido-edu-5
  ```

- **Procedimiento del backend (obligatorio desde el 1-dic-2026):**
  1. Publicar la rama en GitHub.
  2. `.\scripts\release\desplegar-backend-produccion.ps1 -TrafficTag <tag> -Commit <sha>`. Hace el `git archive`, descarga y verifica las fotos del bucket privado, construye, comprueba el contenedor y despliega sin tráfico con `robusto-<sha7>`, heredando la configuración.
  3. Validar:
     - estado `Ready`;
     - configuración idéntica a la revisión anterior;
     - log `Fotos locales indexadas: 7`;
     - sondas sin sesión: salud 200, foto 401, exportadores 401, `dev-login` 404;
     - logs.
  4. `update-traffic` al 100 %.
  - El procedimiento anterior (`gcloud run deploy --source`) perdió las fotos manuales del 24-nov al 1-dic y ahora falla a propósito. Ver `docs/FOTOS-MANUALES.md`.
- **Procedimiento del frontend** (26-nov): `gcloud storage cp` del `git archive` a `gs://…_cloudbuild/source/`, luego `builds submit --region=us-central1`, después `deploy --image`.
- **`gcloud`:** en Windows, usarlo desde PowerShell. Si pide reautenticarse: `gcloud auth login desarrollofabrica@cun.edu.co`.
- **Reglas:**
  - producción es de solo lectura;
  - Cloud SQL, permisos (`core.person_permission`), auditoría, tráfico de Cloud Run, *push* a `main` y el cliente OAuth requieren autorización explícita;
  - las cuentas técnicas no se usan para descargas reales.
- **Horario de Cloud SQL:** la instancia se apaga a las 22:00 (Colombia) de lunes a jueves.

## 6. Cómo levantar el proyecto localmente

- **Requisitos:** Git, Node 24 / npm 11 (probado con 24.18 y 11.16) y Google Chrome. Docker solo para QA.
- **Disposición recomendada:** worktrees bajo `C:\dev\Organigrama\_integracion\`, nunca en los clones que están en `main`:
  - `Organigrama_Backend\` (en `main`, no usar) → worktree **`_integracion\backend-integrado`** (rama base);
  - `Organigrama_Frontend\` (en `main`, no usar) → worktree **`_integracion\frontend`** (rama `feat/vacantes-por-coordinacion-20261125`).
- **Configuración que no está en Git** (se crea a mano en cada computador y no se sube nunca):

  | Archivo | Contenido |
  |---|---|
  | Backend `.env` (plantilla `.env.example`) | Ver la lista de abajo |
  | Frontend `.env.development.local` | `VITE_API_BASE_URL=http://localhost:3001` |

  Valores obligatorios del `.env` del backend:
  - `PORT=3001`;
  - `DEV_LOGIN_ENABLED=false`;
  - `API_PUBLIC_BASE_URL=http://localhost:3001`;
  - `ORG_CHART_PHOTO_TEST_URL` en :3001;
  - `CORS_ORIGIN=http://localhost:5173,http://localhost:5174`;
  - la base `DB_*` (Cloud SQL `core-database`);
  - `AUTH_JWT_SECRET`, `PERSON_VIDEO_STREAM_TICKET_SECRET` y las rutas **absolutas** a las credenciales de Google.

  Las credenciales de Google viven en `Organigrama_Backend\secrets\`, carpeta ignorada por Git. Se trasladan por un canal seguro, nunca por Git.
- **Fotos de perfil locales** (`public/profile-photos/*.webp`): no se versionan porque son de personas reales.
- **Login local:** solo funciona con Google en `http://localhost:5173`, el único origen autorizado en el cliente OAuth.

### 6.1. Ejecución manual con datos reales (solo lectura)

```powershell
# Terminal 1: backend en :3001
cd C:\dev\Organigrama\_integracion\backend-integrado
npm run build
npm run start            # node dist/main.js, lee .env (PORT=3001)

# Terminal 2: frontend en :5173
cd C:\dev\Organigrama\_integracion\frontend
npx vite --port 5173 --strictPort
# http://localhost:5173 → Google. Toda descarga escribe auditoría en producción.
# Los archivos descargados contienen datos reales: no versionarlos.
```

### 6.2. Lanzador `.\organigrama` (opcional, con un desfase conocido)

Respaldo y restauración en `docs/entorno-local/README.md`. El lanzador tiene rutas fijas:
- espera `_integracion\backend` y `_integracion\frontend` en la rama `integracion/organigrama-exportadores-20261123`;
- desde el 26-nov esos worktrees están en `feat/vacantes-por-coordinacion-20261125`, así que `verificar` puede marcar la rama como inesperada;
- no conoce `_integracion\backend-integrado`.

Para trabajar con la rama base, use §6.1.

### 6.3. QA sintético de vacantes

Guía en `docs/entorno-local/QA-VACANTES.md`: Docker 5436, backend 3012 y frontend 5176, con datos 100 % sintéticos.

### 6.4. Sin base de datos: vista previa sintética del HTML

Ver `docs/rediseno-html/README.md` §3: `node scripts/vista-previa-html-sintetica.cjs <salida.html>`. El SHA-256 esperado es `785965b2…`; el ajuste de analistas no lo cambia, porque los datos sintéticos no tienen líderes bajo la Coordinación General.

### 6.5. Pruebas

- **Backend:** `npx jest` da 1596 en verde. Fallan 17 tests en 8 suites de MC1 (`mc-catalog`, `mc-pipeline`), que ya fallaban antes de este trabajo.
  - Exportador: `npx jest src/org-chart/html-export src/org-chart/org-chart-directory src/org-chart/org-chart-export.http` (159 pruebas).
- **Frontend:** `npx vitest run --config vitest.config.ts` (318 en verde) y `npx tsc -b`. **vitest debe correrse desde PowerShell**: desde Git Bash falla con el error «reading 'config'».

## 7. Recuperar las ramas desde GitHub

El procedimiento completo y comentado está en **`docs/entorno-local/RECUPERAR-EN-OTRO-COMPUTADOR.md`**:
- conserva los cambios locales existentes;
- verifica los SHA;
- instala dependencias;
- crea la configuración sin sobrescribir.

Resumen:

```powershell
git -C C:\dev\Organigrama\Organigrama_Backend  fetch origin --prune
git -C C:\dev\Organigrama\Organigrama_Frontend fetch origin --prune
git -C C:\dev\Organigrama\Organigrama_Backend  worktree add C:\dev\Organigrama\_integracion\backend-integrado integracion/organigrama-20261127
git -C C:\dev\Organigrama\Organigrama_Frontend worktree add C:\dev\Organigrama\_integracion\frontend         feat/vacantes-por-coordinacion-20261125
```

Ojo: con `git -C <repo> worktree add`, una ruta **relativa** se resuelve dentro del repositorio. Use siempre rutas absolutas.

## 8. Archivos relevantes del exportador HTML

Ver la tabla en `docs/rediseno-html/README.md` §2. Los puntos de entrada son:

- **Cadena de la descarga:** `src/org-chart/org-chart.controller.ts` (`export/html`) → `org-chart-directory-export.service.ts` (`exportActiveHtml` → `runAuditedExport` → `buildHtmlFile`) → `org-chart-directory-presentation.ts` (`buildOrgChartHtml`).
- **Estilos e iconos:** `src/org-chart/html-export/`.
- **SQL de ubicaciones:** desde `0f13a17` está en `org-chart-directory-placements.sql.ts`.
- **Datos compartidos con el Excel**, que no se tocan en el rediseño: `loadActiveDirectoryPeople`, `directorySql`, `resolveDirectoryPeople`, `shouldIncludeDirectoryRow` y `xmlEscape`.

## 9. Estado del rediseño UX/UI

| Etapa | Contenido | Estado |
|---|---|---|
| Auditoría | Estado previo al rediseño | Terminada: `docs/rediseno-html/AUDITORIA-INICIAL-EXPORTADOR-HTML.md` |
| Etapa 1 | Iconos | Desplegada y aprobada |
| Etapa 2 | Color y espaciado | Desplegada y aprobada: `docs/rediseno-html/COLORES-Y-ESPACIADO.md` |
| Etapa 2.1 | Menú LED y vista jerárquica | Desplegada y aprobada |
| Ajuste del 27-nov | Analistas juntos | Desplegado y aprobado |

La siguiente etapa no se ha iniciado. Las ramas nuevas conviene crearlas desde la punta de `integracion/organigrama-20261127`.

## 10. Próximos pasos

1. **Desplegar la pareja `d90e9fb` + `450aa7f`**, es decir, las requisiciones de la Coordinación General con el emblema.
   - El backend sale de la rama base (incluye el ajuste de analistas) y el frontend de la punta de su rama.
   - Requiere autorización.
2. **Pruebas pendientes del usuario:** el versionamiento en pantalla con su cuenta y con la de desarrollo, y una descarga real del Excel por coordinaciones.
3. **Decisiones del rediseño HTML:** conservar la cédula, agrupar por área o por coordinación, datos de contacto, fotos incrustadas e impresión o PDF.
4. **Correcciones técnicas del HTML:**
   - pintar de forma recursiva, para corregir la omisión por profundidad;
   - quitar el nombre propio de la vista jerárquica;
   - accesibilidad, impresión, fecha de generación visible y aviso de uso interno.
5. **Lanzador local:** actualizar la rama esperada y añadir `backend-integrado`, si se quiere seguir usando `.\organigrama`.

## 11. Exportador PDF (fase 3, solo QA)

- **Ramas:** `feat/exportador-pdf-20261201`.
  - Backend: worktree `_integracion/backend-pdf`, base `4edf9e3`.
  - Frontend: worktree `_integracion/frontend-pdf`, base `3e17843`.
- **Contenido:**
  - módulo `src/org-chart/pdf-export/` (datos, plantilla portada del prototipo aprobado, fotos, motor Chromium);
  - endpoint `GET /api/org-chart/export/pdf`;
  - permiso `ORG_DIRECTORY_EXPORT_PDF`;
  - migración `041` (formato `pdf` en la auditoría);
  - tercer botón en la barra «Directorio activo».
- **Arquitectura, seguridad, mediciones, riesgos y habilitación:** `docs/EXPORTADOR-PDF.md`.
- **QA reproducible:** `test/qa/pdf-export/README.md` (base `organigrama_qa_pdf`, backend 3014, frontend 5177, fotos 5199).
- **Antes de habilitar, cada paso requiere autorización:**
  - aprobar los textos;
  - decidir la memoria de Cloud Run (512 MiB no alcanza; recomendado 2 GiB) o un servicio dedicado;
  - aplicar la 041 en producción;
  - desplegar con el script oficial;
  - conceder `--format=pdf`.
