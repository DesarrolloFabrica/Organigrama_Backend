# Buscador de skills en el árbol — expediente (fases 1 a 6)

**Estado al 4-dic-2026:** respaldado en GitHub en ramas propias. Sin despliegue ni tráfico, sin fusionar y sin integrar con el PDF.

**La validación personal con la sesión institucional está PENDIENTE** (§9.2).

Documentos de detalle:
- `docs/LOCALIZACION-PERSONAS-ARBOL.md`: fase 1, localizar a una persona.
- `docs/BUSCADOR-SKILLS-ARBOL.md`: fase 2, contratos, reglas, permisos y conteo.
- `docs/BUSCADOR-SKILLS-ARBOL.md` del frontend: flujo de interfaz, estado y E2E.

## 1. Commits exclusivos de la funcionalidad

Ambos repositorios usan la rama `feat/localizar-persona-arbol-20261204`.

| Repositorio | Commit | Contenido | Base |
|---|---|---|---|
| Backend | `0ff73f2` | Fase 1: endpoint de ubicaciones de una persona | `06ecd19` (producción) |
| Backend | `9f03bb2` | Fase 2: búsqueda y autocompletado de skills en el árbol | `0ff73f2` |
| Backend | `ab1a420` | Fase 5: este expediente (solo documentación) | `9f03bb2` |
| Backend | `d2be7d9` | Restricción de integración con el PDF y riesgos de los archivos compartidos (solo documentación) | `ab1a420` |
| Backend | commit siguiente a `d2be7d9` | Fase 6 en este expediente (solo documentación) | `d2be7d9` |
| Frontend | `223fab2` | Fase 1: el buscador de personas revela la posición | `b3d2927` (producción) |
| Frontend | `fc44665` | Fase 2: campo de skills, panel, marcas y contadores | `223fab2` |
| Frontend | `3fa8e08` | Fase 5: tooltip en las etiquetas de skills truncadas | `fc44665` |
| Frontend | `32960f9` | Fase 5: documentación | `3fa8e08` |
| Frontend | `73162ba` | Restricción de integración con el PDF (solo documentación) | `32960f9` |
| Frontend | `b66cae6` | Fase 6: puente entre el explorador de competencias y el árbol | `73162ba` |
| Frontend | commit siguiente a `b66cae6` | Fase 6: documentación | `b66cae6` |

Verificación: `git log --oneline 06ecd19..origin/feat/localizar-persona-arbol-20261204` (backend) y `b3d2927..origin/feat/…` (frontend). Deben listar exactamente estos commits.

Las ramas **no** contienen commits del PDF: ni `23b0241`, ni `b710a70`, ni `c5409a6`.

## 2. Auditoría original (resumen)

Auditoría de solo lectura del 4-dic-2026 sobre producción (FE `b3d2927`, BE `06ecd19`). El informe está fuera del repositorio, en `_integracion/auditoria/AUDITORIA-BUSCADOR-SKILLS-20261204.md`.

**Hallazgos**
- El explorador `/org/competency-explorer` es real: lee los perfiles MC1 publicados (`organigrama.mc1_person_profile_presentation`) y aplica la visibilidad de ficha completa. Los *mocks* son legado y la página no los usa.
- Elegir a alguien en el buscador de personas solo abría su ficha: no desplegaba ni encuadraba el mapa.
- No había un servicio de posiciones o ancestros por persona. La pieza reutilizable era la de ubicación de vacantes (`directoryPlacementCtes`).

**Decisiones aprobadas**
- Dos fases: primero localizar a la persona en el árbol, después buscar skills sobre él.
- No construir un segundo motor de competencias: reutilizar el del explorador.
- No inventar equivalencias entre skills.
- Quien no tiene perfil publicado no se evalúa.

## 3. Arquitectura

### Fase 1: localizar a una persona

- `GET /api/org-chart/person/:id/locations`, servido por `OrgChartPersonLocationService`.
- Ese servicio mantiene un índice cacheado 60 s de `personId → rutas`. Respeta versiones, Planta, overlays y excepciones.
- En el frontend, `useOrgPersonLocator`:
  - abre la ficha al instante;
  - carga y abre los niveles necesarios;
  - encuadra la tarjeta y la resalta con un anillo de 3,2 s;
  - si la persona tiene varias posiciones, muestra un selector;
  - si no tiene ubicación, avisa sin bloquear.
- Detalle: `docs/LOCALIZACION-PERSONAS-ARBOL.md`.

### Fase 2: skills en el árbol

- `GET /api/org-chart/competency-tree-skills` sirve el autocompletado y `GET /api/org-chart/competency-tree-search` la búsqueda.
- Los dos pasan por `CompetencyTreeSearchService`, que:
  - reutiliza el motor del explorador (`CompetencyPeopleSearchService.loadAuthorizedProfiles`);
  - usa una sola lectura del índice de la fase 1 (`locatePeople`);
  - guarda los perfiles en caché 15 s.
- En el frontend:
  - campo «Buscar skill…» junto a «Buscar persona…»;
  - panel «Skills en el árbol»;
  - marcas «◆ Coincide» y contadores «N en su rama»;
  - lista por coordinación, paginada de 50 en 50.
- Detalle: `docs/BUSCADOR-SKILLS-ARBOL.md`.

### Fase 6: puente con el explorador de competencias (solo frontend)

Está en el frontend, `b66cae6`. No cambia el backend, las reglas ni los permisos: solo traduce criterios entre los dos motores.

- **Explorador → árbol, la consulta.** «Ver en el árbol» en la consulta activa.
  - Pasa dominio, especialidad y skills al filtro del árbol: claves `DOMINIO|ESPECIALIDAD|skill` del mismo contexto, o el filtro avanzado.
  - Abre `/org` con las marcas y contadores.
- **Explorador → árbol, una persona.** «Ubicar en el árbol» en cada tarjeta.
  - Navega a `/org` con la petición `orgLocatePerson`.
  - El localizador de la fase 1 la consume con el mismo flujo que el buscador de personas.
- **Árbol → explorador.** «Abrir esta consulta en el explorador» en el panel.
  - Solo aparece si la consulta cabe en un único contexto; si no, no se ofrece.
- **Equivalencia.** Con un único contexto, el árbol y el explorador devuelven las mismas personas. Se verificó con datos reales en la fase 4 (24/24 consultas) y la E2E lo vuelve a comprobar.
- **Universo.** Cada usuario conserva el suyo: la E2E con un coordinador compara `authorizedUniverseTotal` entre los dos motores.

## 4. Diseño aprobado

El usuario aprobó en la fase 4 la cabecera actual con los dos buscadores. **No se rediseña:** se conservan dimensiones, colores, iconos, bordes y distribución.

- **Por debajo de 1280 px**, el campo de skills pasa a ser el botón ◆ junto a «Buscar persona». Ese botón abre el campo flotante.
- **Coincidencias:** contorno punteado ámbar y chip «◆ Coincide». No cambia colores, fotos ni insignias.
- **Único ajuste posterior (fase 5, `3fa8e08`):** las etiquetas de skills truncadas con «…» muestran el nombre completo como tooltip.
  - Lo hace un `title` nativo, que solo se añade cuando el texto no cabe.
  - Aplica a las sugerencias del autocompletado y a los chips del panel.
  - El texto completo sigue en el DOM, así que los lectores de pantalla lo leen entero.
  - Límite conocido: el `title` nativo no aparece con el foco del teclado (§8).

## 5. Reglas de búsqueda y permisos (resumen)

**Reglas**
- **Identidad de una skill:** `(dominio, especialidad, código)`. El mismo nombre en dos especialidades da dos opciones, marcadas como «mismo nombre en otra especialidad».
- **AND dentro de una especialidad:** idéntico al explorador.
- **AND entre especialidades o dominios:** cada contexto se evalúa como una consulta del explorador y la persona debe cumplirlos todos. Es una extensión documentada, no un cambio del explorador.
- **Filtros avanzados:** dominio, o dominio y especialidad.
- **Nombre:** las palabras del nombre se combinan con AND con las skills.
- **Universo:** solo perfiles MC1 **publicados**, activos y vigentes, de personas activas. Quien no tiene perfil no es «quien carece de la skill».
- **Sin porcentajes ni niveles.**

**Permisos**
- Universo de ficha completa:
  - con `ORG_READ_ALL`, todos;
  - sin él, la persona misma y sus descendientes.
- Ver una posición en el árbol no autoriza a ver competencias. El universo se filtra **antes** de comparar, y lo que queda fuera no aporta ni coincidencias, ni conteos, ni marcas, ni opciones de autocompletado.
- Un 401 o 403 se muestra como «sin permiso», sin datos.
- La caché se separa por versión, plan, persona que consulta y alcance.

Detalle: `docs/BUSCADOR-SKILLS-ARBOL.md` §4–§6.

## 6. Resultados de QA (datos sintéticos)

El entorno QA usa frontend 5187, backend 3063 y PostgreSQL 5438, con los seeds `test/qa/person-locations/10` y `test/qa/skills-tree/11`.

| Prueba | Resultado (fase 5, tras el tooltip) |
|---|---|
| Backend: `npx jest src/org-chart` | 44 suites, 579 pruebas en verde. 1 suite omitida desde antes. |
| Frontend: `npx vitest run` | 52 archivos, 411 pruebas en verde |
| Frontend: `npx tsc -b` y `npx vite build` | Sin errores |
| ESLint en los archivos de la fase 5 | Sin errores |
| E2E `skills-arbol.spec.ts` | Fase 6: 27 en verde. Las 23 anteriores, incluida la de tooltip, y 4 del puente con el explorador. |
| Frontend fase 6: `orgSkillExplorerBridge.spec.ts` | 15 pruebas de la traducción, de `replace` y de `orgLocatePerson`. El total de `vitest` es de 53 archivos y 426 pruebas. |
| E2E `localizar-persona-arbol.spec.ts` (fase 1) | 14 en verde |

Las E2E cubren:
- autocompletado;
- AND en la misma especialidad y entre especialidades y dominios;
- nombre + skills;
- cero resultados;
- personas sin perfil;
- ramas contraídas y no cargadas;
- varias posiciones;
- más de 50 coincidencias;
- limpiar;
- respuestas fuera de orden;
- errores de red;
- permisos de tres usuarios;
- persistencia entre el mapa y los equipos;
- cambio de versión;
- cabecera estrecha;
- explorador de competencias disponible;
- vacantes de Orbit intactas.

## 7. Validación con datos reales (fase 4) y rendimiento

### Entorno y garantías

La validación usó una instancia local de **solo lectura** contra producción. Su procedimiento está fuera del repositorio, en `_integracion/real-localizacion/README.md`.

- **Base de datos:** el servidor impone `default_transaction_read_only=on` y `statement_timeout=20s`.
- **Guardia precargada:** solo deja pasar lecturas y limita cada pool a 3 conexiones.
- **Conexión:** proxy local de Cloud SQL con ADC.
- **Autenticación:** Google real, con el acceso dev deshabilitado y sin administradores configurados.
- **Ninguna sentencia bloqueada** durante toda la validación.

### Resultados

Todos los conteos se verificaron contra fuentes independientes.

| Comprobación | Resultado |
|---|---|
| Universo | 146 perfiles publicados, igual que un conteo SQL independiente. 0 inválidos. |
| Catálogo | 544 skills, 50 especialidades, 13 dominios |
| Una a tres skills en una especialidad, contra el explorador | 24/24 iguales |
| Filtros de dominio, y dominio con especialidad | Iguales al explorador (79, 36, 31 y 41 personas) |
| AND entre contextos | Igual a la intersección de consultas del explorador (6/6) |
| Total global contra SQL directo sobre el JSON del perfil | 12/12 |
| Paginación y conteos | 79 personas en 50 + 29. Ubicadas, marcas y suma por coordinación cuadran. |
| «N en su rama» contra un recorrido independiente del árbol | 212 nodos, 0 diferencias |
| Nombre + filtro, y nombre + skill | Iguales a lo esperado |
| Visibilidad (4 jefes no administradores y una persona sin equipo) | Universos exactos. Nada fuera del alcance. Sugerencias exactas. Iguales al explorador. |

### Rendimiento (backend en el mismo proceso, sin carga masiva)

| Operación | Tiempo | Consultas | Respuesta |
|---|---|---|---|
| Autocompletado en frío | 150–173 ms | 1 | 13,4 KiB |
| Autocompletado en caché | 8–11 ms | 0 | |
| Primera búsqueda en frío (perfiles + índice) | 464–547 ms | 4 | 10,9 KiB |
| Construcción del índice de ubicaciones | ~320 ms | 3 | |
| Búsqueda en caché, también con 6 skills en 4 especialidades | 1–2,5 ms | 0 | |
| Explorador, misma consulta (sin caché de perfiles) | 115–128 ms | 1 por llamada | |

- No hay consultas N+1.
- **Frontend** (compilación de producción, 146 coincidencias y 400 ramas simuladas):
  - las marcas aparecen en ~0,9 s, y en ~1,5 s con la CPU cuatro veces más lenta;
  - cambiar de página tarda 0,35–0,87 s.

## 8. Deudas técnicas identificadas

Ninguna se corrigió: cambiarían reglas o diseño aprobados, o necesitan autorización.

1. **Catálogo MC1 fragmentado,** con casi-duplicados en inglés y español. La mayoría de los AND reales dan 0. No se normaliza, por decisión.
2. **El autocompletado muestra hasta 50 opciones.** Gestión académica (87 skills) y Gestión administrativa operativa (55) exigen escribir más.
3. **El autocompletado envía las facetas de dominio y especialidad en cada respuesta** (13 KiB). Se podrían omitir.
4. **El explorador no guarda los perfiles en caché:** cada consulta lee la base.
5. **El tooltip nativo no aparece con el foco del teclado.** Los lectores de pantalla sí leen el nombre completo.
6. **En móvil (390 px) la cabecera desborda su altura.** Ya pasaba antes; la cabecera móvil de altura variable quedó fuera de alcance.
7. **Caché de perfiles de 15 s:** un perfil recién publicado tarda hasta 15 s en aparecer.
8. **No hay un rol de base de datos limitado a SELECT** para validaciones locales. Crearlo cambia permisos de producción y requiere autorización.
9. **Las E2E necesitan una configuración temporal de Playwright** con `executablePath`, no versionada. `creative-competencies-visibility.spec.ts` está fijada a 5173/3000 con acceso dev.
10. **Errores de lint y tipos anteriores:**
    - ESLint `react-hooks/*` en archivos modificados del frontend: 23 errores y 3 avisos;
    - `tsc -p tsconfig.json` en `scripts/*` del backend.

    Ninguno es nuevo.

## 9. Comprobaciones realizadas y pendientes

### 9.1 Realizadas (técnicas)

Están en las §6 y §7:
- pruebas automatizadas en QA;
- equivalencia con el explorador y conteos independientes con datos reales;
- visibilidad con contextos de usuario simulados en el mismo proceso, sin cuentas reales;
- rendimiento;
- revisión visual con etiquetas de longitud real en QA.

### 9.2 Pendientes con la sesión institucional del usuario (NO completadas)

Las hace el usuario en `http://localhost:5173`:

- [ ] Inicio de sesión real con Google.
- [ ] Ver solo lo que permiten sus permisos reales.
- [ ] Autocompletado con skills reales. Ejemplos: «Higher Education Teaching», «Document and Record Management».
- [ ] AND real. Ejemplo: «Document and Record Management» + «Soporte Administrativo», 2 personas.
- [ ] Marcas y contadores en el mapa con datos reales.
- [ ] «Ubicar» desde la lista y navegación a las páginas de equipo.
- [ ] Persistencia de los filtros al navegar y al recargar, y «Limpiar».
- [ ] Tarjetas de vacantes de Orbit con filtros activos, sin chip de coincidencia.
- [ ] Tooltip de las etiquetas largas.
- [ ] Cabecera en la resolución habitual del usuario.
- [ ] Fase 6, explorador → árbol: «Ver en el árbol» con una consulta real; el total del panel debe coincidir con el del explorador.
- [ ] Fase 6: «Ubicar en el árbol» desde una tarjeta del explorador.
- [ ] Fase 6, árbol → explorador: el enlace aparece con skills de una especialidad y desaparece al mezclar contextos.

## 10. Ejecución local

| Entorno | Frontend | Backend | Base |
|---|---|---|---|
| QA sintético | 5187 | 3063 | 5438 (Docker `organigrama-qa-localizacion`) |
| Datos reales, solo lectura | 5173 | 127.0.0.1:3066 | proxy 127.0.0.1:5443 |

**QA**
- El backend corre con `node --enable-source-maps dist/main.js` desde `_integracion/qa-localizacion`, que tiene una *junction* `src`.
- Tras `npx nest build`, reinicie solo el proceso que escucha en 3063.
- El frontend corre desde el worktree del frontend con `VITE_API_BASE_URL=http://localhost:3063 npx vite --port 5187 --strictPort`. La variable va en el entorno del proceso, no en un `.env`.
- Las E2E se lanzan así:

  ```bash
  SMOKE_FRONTEND_URL=http://localhost:5187 SMOKE_API_BASE_URL=http://localhost:3063 \
    npx playwright test e2e/skills-arbol.spec.ts e2e/localizar-persona-arbol.spec.ts
  ```

**Datos reales:** ver `_integracion/real-localizacion/README.md`.
- 5173 es el único origen autorizado del cliente OAuth y coincide con el lanzador robusto. No arranque los dos a la vez.

**No tocar:** las instancias del PDF, en 3084, 5184, 5199, 5436, 3040, 3024 y 5178.

## 11. Integración posterior al despliegue del PDF

**Restricción vigente (desde el 4-dic-2026).** Está registrada también en `docs/CONTINUIDAD-ORGANIGRAMA.md`.
- El PDF se desarrolla en otra sesión y **se despliega primero**.
- Los dos desarrollos parten de `06ecd19` / `b3d2927`.
- Hasta entonces, el buscador avanza solo en local y en QA:
  - sin integrar el PDF;
  - sin tocar producción ni las ramas o worktrees del PDF;
  - sin modificar `main`;
  - con commits independientes respaldados en su rama.
- Cuando el PDF esté desplegado, **el usuario entregará los SHA definitivos**. Desde ellos se crea la rama de integración.

### Antes de integrar

1. Obtener la autorización expresa del usuario.
2. Completar la validación institucional (§9.2).
3. Auditar de nuevo las revisiones activas:

   ```bash
   gcloud run services describe organigrama-backend --region=us-central1 --project=it-fab-contenido-edu-5
   ```

   Repita lo mismo con `organigrama-frontend`.

### Pasos

1. Crear ramas de integración **nuevas** desde los SHA definitivos que entregue el usuario. Antes, verifique en Cloud Run que son los que sirven el 100 %.
   - Las candidatas actuales del PDF son BE `b710a70` / FE `c5409a6`, pero pueden cambiar antes del despliegue.
   - No se usa como base ninguna candidata sin tráfico.
2. Aplicar con `cherry-pick`, en este orden, solo los commits exclusivos de la §1:

   | Repositorio | Commits |
   |---|---|
   | Backend | `git log --reverse --oneline 06ecd19..origin/feat/localizar-persona-arbol-20261204` |
   | Frontend | `git log --reverse --oneline b3d2927..origin/feat/localizar-persona-arbol-20261204` |

   Hoy son BE `0ff73f2`, `9f03bb2`, `ab1a420` y siguientes, y FE `223fab2`, `fc44665`, `3fa8e08`, `32960f9` y siguientes. Las fases nuevas añaden commits a esta lista.

3. Resolver los archivos compartidos con el PDF (tabla siguiente). Un `git merge-tree` en seco contra las candidatas no dio conflictos textuales, pero hay que repetirlo contra los SHA definitivos.
4. Verificar que la rama contiene la revisión al 100 %:

   ```bash
   git merge-base --is-ancestor <SHA al 100 %> HEAD
   ```

   Hágalo en el backend y en el frontend.
5. Ejecutar todas las suites (§12).

### Archivos compartidos y riesgos de integración

Análisis del 4-dic-2026 sobre `06ecd19..b710a70` (PDF) frente a `06ecd19..` del buscador. El frontend compara `b3d2927..c5409a6`.

| Archivo | PDF | Buscador | Riesgo |
|---|---|---|---|
| `src/org-chart/org-chart.controller.ts` | Endpoint `GET export/pdf`, que usa el `directoryExportService` existente | 2 *imports*, 2 parámetros en el constructor y 3 endpoints | **Bajo.** Zonas distintas. El PDF no añade dependencias al constructor. |
| `src/org-chart/org-chart.module.ts` | Importa `OrgChartPdfExportModule` | 2 proveedores | **Bajo.** Bloques distintos (`imports` y `providers`). |
| `src/org-chart/org-chart-export.http.spec.ts` | Doble del generador PDF, casos 503 y `ServiceUnavailableException` | 2 proveedores dobles | **Medio.** Sin conflicto textual, pero el módulo de prueba tiene que acabar con los proveedores de los dos lados. Confírmelo ejecutando la especificación. |
| `docs/CONTINUIDAD-ORGANIGRAMA.md` | Estado del PDF en §1, fotos en §5 y su §11 al final | Esta sección, antes del §5 | **Bajo.** Zonas separadas a propósito. Si aparece un conflicto, conserve los dos textos. |
| FE `services/orgChartService.ts` | Formato `pdf` en las descargas y mensajes de los 503 | `OrgChartHttpError` en `getJson` y 3 llamadas nuevas | **Bajo.** `OrgChartHttpError` hereda de `Error` con el mismo mensaje. La descarga del PDF usa su propio `fetch` (`requestOrgChartExport`), no `getJson`; verificado sobre `c5409a6`. |

**Riesgos que no son textuales:**
- **Inyección de dependencias.** `OrgChartDirectoryExportService` recibe `OrgChartPdfExportService` en el PDF.
  - Las especificaciones HTTP del buscador (`competency-tree-search.http.spec.ts` y `locations/org-chart-person-location.http.spec.ts`) sustituyen ese servicio por un doble, así que no deberían romperse.
  - Las del PDF que montan el controlador (`org-chart-export.http.spec.ts` y `vacancies/org-chart-vacancies.http.spec.ts`) ya reciben los proveedores del buscador en esta rama.
  - Hay que confirmarlo con `npx jest src/org-chart` en la rama integrada.
- **Fotografías.** El PDF añade la foto manual 1144 al inventario (7 fotos). Una integración que parta de una base sin ese commit perdería la foto. Por eso se parte siempre del SHA desplegado.
- **Migración 041 y permiso `ORG_DIRECTORY_EXPORT_PDF`.** Son del PDF. El buscador no añade migraciones ni permisos.
- **Recursos de producción.** Los dos desarrollos leen Cloud SQL (máximo 25 conexiones).
  - El buscador cachea los perfiles 15 s y no abre conexiones nuevas: usa el pool del backend.
  - Tras integrar, hay que vigilar la latencia del backend con el PDF activo.
- **Interfaz.** El PDF añade un tercer botón en la barra «Directorio activo» y el buscador añade el campo de skills a la cabecera.
  - No comparten componentes.
  - Hay que revisar visualmente las dos barras juntas a 1920, 1280, 1024 y 768 px.

### Despliegue

1. Desplegar **primero el backend**, al 0 % y con etiqueta, solo con `scripts/release/desplegar-backend-produccion.ps1`. Sus endpoints son aditivos.
2. Después el frontend, también al 0 % y con etiqueta.
3. Probar por la URL de la etiqueta.
4. Pasar el tráfico solo con aprobación.

## 12. Plan de pruebas de regresión

### Automáticas, antes de desplegar, sobre la rama integrada

- Backend:
  - `npx jest src/org-chart`, incluidas las suites del PDF y la exportación;
  - `tsconfig.build.json` sin errores.
- Frontend:
  - `npx vitest run`, desde `C:\` en mayúscula;
  - `npx tsc -b` y `npx vite build`.
- E2E en QA:
  - `skills-arbol.spec.ts` y `localizar-persona-arbol.spec.ts`;
  - las E2E del PDF;
  - `smoke-react-query.spec.ts`;
  - `org-versioning-security.spec.ts`.

### Manuales, por la URL de la etiqueta al 0 %

- **Mapa principal:** fotos, colores de coordinación, vacantes de Orbit, novedades y videos.
- **Buscador de personas:** ficha, ubicación en el árbol y selector de varias posiciones.
- **Buscador de skills:** los casos de la §9.2.
- **Explorador de competencias:** las mismas consultas dan los mismos resultados.
- **Exportadores:** HTML, Excel por coordinaciones y PDF, si está activo.
- **Versionamiento:** cambio de versión y overlays por coordinación.

## 13. Rollback

- **No hay migraciones, datos ni permisos que revertir.** Los endpoints nuevos son aditivos y el estado del frontend vive en `sessionStorage` (`organigrama.skillFilter.v1`).
- **Reversión:** devolver el 100 % del tráfico a las revisiones anteriores, que se anotan en el momento del despliegue. Hoy serían `organigrama-backend-robusto-06ecd19` y `organigrama-frontend-robusto-b3d2927`, o las del PDF si ya está activo.

  ```bash
  gcloud run services update-traffic organigrama-frontend --to-revisions=<FE anterior>=100 --region=us-central1 --project=it-fab-contenido-edu-5
  gcloud run services update-traffic organigrama-backend  --to-revisions=<BE anterior>=100 --region=us-central1 --project=it-fab-contenido-edu-5
  ```

- **Orden:** primero el frontend, después el backend.
  - Un frontend nuevo con un backend viejo recibiría 404 en los endpoints de skills y mostraría un error en el campo, sin afectar al resto.
  - Un backend nuevo con un frontend viejo no tiene efecto visible.
- **Revertir no debe retirar el PDF** si ya estaba activo: la revisión anterior es la del PDF, no `06ecd19`/`b3d2927`.
