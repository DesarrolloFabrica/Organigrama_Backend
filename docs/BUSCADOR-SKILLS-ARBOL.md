# Buscador de skills en el árbol (fase 2 del buscador de skills)

Estado (fase 5, 4-dic-2026): **respaldado en GitHub** en la rama propia. Sin despliegue, sin fusionar y sin integración con las ramas del PDF. La validación con la sesión institucional está pendiente.

El expediente completo está en `docs/BUSCADOR-SKILLS-EXPEDIENTE.md`: auditoría, validación con datos reales, rendimiento, deudas, integración tras el PDF, regresión y *rollback*.

Esta fase se construye sobre la fase 1, documentada en `docs/LOCALIZACION-PERSONAS-ARBOL.md`.

## 0. Restricción permanente: no desplegar desde una base antigua

Ya hubo un incidente: un despliegue hecho desde una versión vieja de la rama borró funcionalidades recientes de Organigrama. Para que no se repita:

1. **Antes de desplegar, la rama debe contener las revisiones que sirven el 100 % en producción.**
   - Compruébelo con `git merge-base --is-ancestor <commit-de-producción> HEAD` tanto en el backend como en el frontend.
   - Los commits de producción se leen en los nombres de las revisiones de Cloud Run (`organigrama-backend-robusto-<commit>`).
2. **Si el PDF se despliega antes que esta funcionalidad, la base cambia.**
   - Las ramas de este buscador deben integrar primero los commits del PDF, con aprobación expresa.
   - No basta con desplegar las ramas tal como están: hacerlo **quitaría el PDF**.
3. **Prohibido:**
   - desplegar con `gcloud run deploy --source`;
   - desplegar desde `main`, que está obsoleta;
   - desplegar desde un worktree que no sea el de la rama integrada.
   - El backend solo se despliega con `scripts/release/desplegar-backend-produccion.ps1`.
4. **Cada despliegue deja anotada su reversión:** la revisión anterior al 100 %.

### Estado observado al empezar la fase (4-dic, solo lectura)

| Servicio | Al 100 % | Etiquetadas sin tráfico |
|---|---|---|
| `organigrama-backend` | `robusto-06ecd19` (tag `vacantes-mayoria`) | `23b0241` (`pdf-candidata`), `b710a70` (`pdf-final`) y anteriores |
| `organigrama-frontend` | `robusto-b3d2927` (tag `vacantes-mayoria`) | `c5409a6` (`pdf-candidata`) y anteriores |
| `organigrama-pdf-renderer` | `031997b-gen2-s2-cerrado` | — |

El PDF estaba **desplegado sin tráfico**: sus candidatas no servían a los usuarios. Esta fase no lo tocó.

### Commits exclusivos del buscador

Ambas ramas se llaman `feat/localizar-persona-arbol-20261204`.

| Fase | Backend | Frontend | Base |
|---|---|---|---|
| 1 · localizar persona | `0ff73f2` | `223fab2` | `06ecd19` / `b3d2927` (producción) |
| 2 · skills en el árbol | `9f03bb2` | `fc44665` | fase 1 |
| 5 · tooltip y documentación | commit de documentación siguiente a `9f03bb2` | `3fa8e08` y su commit de documentación | fase 2 |

Las dos ramas **no** contienen los commits del PDF (`23b0241`, `b710a70`, `c5409a6`, ni los de las fases 7–8).

### Cómo evitar conflictos con el despliegue paralelo del PDF

- **No se tocaron:**
  - los worktrees, las ramas ni las instancias del PDF;
  - sus puertos: 3084, 5184, 5199, 5436, 3040, 3024 y 5178;
  - el renderizador ni sus migraciones.
- **Archivos compartidos con alta probabilidad de conflicto al integrar:**
  - backend: `org-chart.controller.ts`, `org-chart.module.ts` y las especificaciones HTTP que construyen el controlador (cada una añade su proveedor);
  - frontend: `OrgChartHeader.tsx`, `OrgChartPage.tsx`, `OrgChartExplorePage.tsx`, `index.css` y `queryKeys.ts`.
- **Orden recomendado una vez autorizado:**
  1. Integrar el PDF en estas ramas (o estas ramas sobre la del PDF).
  2. Resolver los archivos anteriores.
  3. Volver a ejecutar todas las pruebas, incluidas las E2E del PDF y las de las fases 1 y 2.
  4. Solo entonces desplegar al 0 % con etiqueta.

## 1. Qué hace

- **Un campo «Buscar skill…» junto a «Buscar persona…».**
  - Autocompleta con las skills de los perfiles MC1 publicados que el usuario puede ver, sin exigir antes un dominio.
  - Se pueden elegir varias skills, que se combinan con **AND**. Cada una se quita sola, o todas con «Limpiar».
  - Filtros avanzados opcionales: dominio y especialidad.
- **Resultados sobre el árbol:**
  - marca persistente «◆ Coincide» en cada posición de cada persona que coincide;
  - contador «N en su rama» en cada jefe, aunque la rama esté contraída o no cargada;
  - panel con el total y una lista agrupada por coordinación, paginada de 50 en 50;
  - cada persona de la lista se ubica con el localizador de la fase 1.
- **Con skills activas, «Buscar persona» busca nombre Y skills.** Sin skills, funciona igual que siempre.
- **El explorador de competencias (`/org/competency-explorer`) no cambia.**

## 2. Arquitectura

```text
GET /api/org-chart/competency-tree-search      GET /api/org-chart/competency-tree-skills
                 │                                          │
                 └──────────► CompetencyTreeSearchService ◄─┘
                                   │                │
              loadAuthorizedProfiles│                │locatePeople (una lectura del índice)
                                   ▼                ▼
                 CompetencyPeopleSearchService   OrgChartPersonLocationService
                 (motor MC1 del explorador)      (índice personId → rutas, fase 1)
```

### Piezas reutilizadas (no hay un segundo motor)

**`CompetencyPeopleSearchService`**, el motor del explorador.
- El bloque de autorización y lectura de `search()` se extrajo **sin cambios de comportamiento** a `loadAuthorizedProfiles(viewer, versionId)`. `search()` lo llama.
- Se hicieron públicos, sin cambiarlos, `findMatchingFields`, `usableFields`, `usableSpecialties`, `skillsForSpecialty`, `contextualSkillCodes` y `pickStableLabel`.
- Las pruebas del explorador pasan igual.

**`OrgChartPersonLocationService`**, el índice de ubicaciones de la fase 1.
- Se agregó `locatePeople(ids, versionId)`: **una sola** lectura del índice cacheado para todas las coincidencias.
- No hace una consulta por persona.

**Los demás servicios se usan igual que en el resto del organigrama:**
- `OrgChartVisibilityService`, a través del motor;
- `buildOrgViewerContext`;
- `resolveVersion`, que respeta versiones, Planta, overlays por coordinación y excepciones, porque el plan del índice es el mismo del árbol.

### Piezas nuevas

`src/org-chart/competency-tree/`:
- `competency-tree-search.rules.ts`: reglas puras. Claves de skill, filtro de contexto, agrupación por contexto, nombre, conteos por rama y por coordinación.
- `competency-tree-search.service.ts`: la orquestación y una caché de perfiles de 15 s.

Además, `src/org-chart/dto/competency-tree-search.response.dto.ts` define los contratos.

## 3. Contratos de API

Ambos endpoints exigen sesión (401 sin ella).

**Parámetros de versión.** Aceptan `versionId`, `versionCode` y `scopeVersionId`, igual que el resto de `/api/org-chart`.
- `scopeVersionId` lo resuelve el interceptor del plan de lectura.
- El resultado corresponde al árbol que se ve en pantalla. Por ejemplo, el mapa principal pide `scopeVersionId=none` y la página de una coordinación con overlay usa el overlay.

### `GET /api/org-chart/competency-tree-skills`

Autocompletado.

| Parámetro | Uso |
|---|---|
| `q` | Texto. Se compara por términos (ver «Calidad de búsqueda» abajo). |
| `domain`, `specialty` | Filtros avanzados opcionales. |
| `limit` | 20 por defecto, máximo 50. |

Respuesta:
- `query`: `q`, `domainCode`, `specialtyCode`, `terms[]` (`{ text, alternatives[] }`: cómo se interpretó `q`) y `lexiconVersion`;
- `authorizedUniverseTotal`;
- `domains[]` y `specialties[]`: facetas con su conteo;
- `skills[]`: `{ key, domain{code,label}, specialty{code,label}, skill{code,label}, count, ambiguousLabel, match[] }`. `match[]` tiene un elemento por término: `{ term, field: 'skill'|'skillCode'|'specialty'|'domain', via }`, con `via` = forma del léxico o `null` si coincidió lo escrito;
- `contexts[]` (máximo 5): especialidades y dominios cuyo nombre o código coincide con `q`: `{ key, kind: 'domain'|'specialty', domain, specialty|null, count, match[] }`. `key` es `DOMINIO` o `DOMINIO|ESPECIALIDAD`; `count`, personas del universo autorizado con ese contexto;
- `term`: `{ text, skillCount, peopleCount }` o `null`. Solo aparece si `q` coincide con **2 o más** skills. Se calcula sobre todo el catálogo autorizado, no sobre las `limit` primeras;
- `totalSkills`.

El orden es: puntuación, después número de personas y luego etiqueta.

#### Calidad de búsqueda (7-dic-2026)

Antes, `q` se buscaba como una sola cadena dentro del nombre o el código. Por eso «IA» encontraba «soc**ia**l» o «exper**ia**», y «diseño ux/ui» no encontraba nada. Las reglas actuales están en `competency-tree/competency-tree-skill-search.ts`:

- **Términos con AND, en cualquier orden.** «ux/ui» es un término con dos alternativas. Las palabras vacías («de», «y», «the») se ignoran.
- **Por palabras.**
  - Palabra exacta, incluido singular y plural.
  - Inicio de palabra: desde 2 letras para lo escrito y desde 4 para las formas del léxico, así «BI» no encuentra «bienestar».
  - Dentro de una palabra: solo lo escrito, con 4 letras o más, para que «script» siga encontrando «TypeScript».
- **Campos y pesos.**
  - Nombre de la skill (todas sus variantes publicadas): 1.
  - Código en inglés: 0,8.
  - Especialidad: 0,6.
  - Dominio: 0,45.
  - Por eso «diseño ux/ui» encuentra también las skills de la especialidad «Diseño UX / producto» aunque su nombre no lo diga.
- **Léxico** (`competency-tree/competency-tree-skill-lexicon.ts`, versionado):
  - `terms` son equivalentes, con peso 0,75.
  - `related` son conceptos más específicos, en un solo sentido, con peso 0,6.
  - **Solo amplía la consulta.** No fusiona skills ni crea equivalencias entre identidades MC1; es la decisión aprobada el 7-dic-2026.
  - Para cambiarlo hay que subir `SKILL_LEXICON_VERSION` y revisar el conjunto de referencia.
- **Conjunto de referencia para QA:** `competency-tree/competency-tree-skill-search.spec.ts`. Cubre IA, AI, inteligencia artificial, desarrollo, programación, diseño, diseño ux/ui, experiencia de usuario, educación, docencia y datos, sobre un catálogo sintético con especialidades y dominios reales de MC1.
#### Calibración con el catálogo real (7-dic-2026, léxico `2026-12-07.2`)

La extracción la autorizó el usuario.
- **Garantías.**
  - Se hizo con una sola conexión a `core-database`, con `default_transaction_read_only=on` verificado y en una transacción `READ ONLY`.
  - Solo se extrajeron agregados: dominio, especialidad, código, variantes de nombre y número de personas.
  - El catálogo y los scripts están **fuera del repositorio**, en `_integracion/datos-reales-skills/`.
- **Universo.** 146 perfiles, 0 inválidos, 544 skills, 50 especialidades y 13 dominios. Es igual que en la fase 4.

Resultados por consulta (número de sugerencias, antes → ahora):

| Consulta | Antes | Ahora | Observación |
|---|---|---|---|
| IA | 118 | 6 | Antes era ruido (exper**ia**, soc**ia**l…). Ahora salen las 6 skills de IA del catálogo, todas. |
| AI / inteligencia artificial | 18 / 1 | 6 / 6 | Mismo conjunto que «IA» |
| diseño ux/ui | 0 | 3 | Todas de «Diseño UX / producto» |
| desarrollo web | 0 | 3 | Frontend |
| desarrollo | 16 | 48 | Primero lo literal, después Backend y Frontend |
| programación | 3 | 24 | Programación académica y software, sin «desarrollo profesional» |
| educación | 3 | 208 | Todo el dominio Educación; primero lo literal |
| pedagogía | 0 | 20 | Antes de calibrar, 208 |
| tecnología | 0 | 35 | Proyectos tecnológicos, TIC, software, LMS e IA |
| diseño gráfico | 2 | 27 | |
| video / audiovisual | 5 / 10 | 31 / 31 | |
| marketing | 1 | 11 | |

**Ajustes de la calibración.**
- «pedagogía» tiene ahora su propia entrada.
- Nuevas entradas para «tecnología» (con TIC e ICT) e «innovación».

**Límites conocidos.**
- «ux» incluye «Experiencia del Usuario», de atención al cliente, por debajo de las de diseño.
- «TIC» encuentra por el código una skill de soporte (`ticket…`) en cuarto lugar.
- **Las herramientas (React, Python, Figma, Excel, Power BI) no son skills en MC1:** viven en `fields[].tools` y hoy no se pueden buscar. Por eso «power bi» da 0.

#### Escritura progresiva y siglas (10-dic-2026, léxico `2026-12-10.1`)

**Motivo.** En producción, el 10-dic, se escribió «inteligencia» en el buscador y solo apareció 1 skill. Las equivalencias de «inteligencia artificial» (IA, AI…) solo se activaban con la frase completa. El usuario pidió que una misma cosa escrita de otra forma encuentre lo mismo.

**Reglas nuevas** (`competency-tree/competency-tree-skill-search.ts`). Solo **agregan** coincidencias. Lo que ya coincidía conserva su puntuación y su motivo, y la interpretación de la consulta no cambia.
- **Frase que se está escribiendo (`completion`).** Si el final de la consulta empieza una frase del léxico, se buscan también la frase y sus formas.
  - Pesos: 0,7 para la frase y sus equivalentes; 0,55 para los relacionados.
  - «inteligencia», «intel», «inteligencia a» e «inteligencia art» completan «inteligencia artificial» y encuentran las skills de IA.
  - Lo anterior a ese final se interpreta como siempre: «diseño inteligencia» = diseño Y la frase.
  - Una palabra a medias completa desde 5 letras, salvo que pueda ser el inicio de una forma de una sola palabra del léxico («desar» → «desarrollo»).
  - No se completa lo que ya es una forma del léxico («desarrollo», «interfaz»).
  - Máximo 5 frases a la vez.
- **Siglas de la consulta (`acronym`).**
  - Con 3 a 6 palabras con contenido se buscan también sus iniciales, solo como palabra exacta y con peso 0,6. Ejemplo: «sistema de gestión de calidad» → «SGC».
  - Con 2 palabras no: «investigación aplicada» no es IA.
- **De siglas a frase no.** Se probó sobre el catálogo real y todo lo que encontraba era ruido:
  - API → «administración de procesos institucionales»;
  - STEM → «soporte técnico especializado en mantenimiento»;
  - SLA → «student lifecycle advising»;
  - BI → «brand identity».
  - Por eso cada sigla con su significado se escribe en el léxico.
- **Léxico.** Nuevas entradas con las siglas que aparecen en los nombres del catálogo real y su significado: BI, ML, API, ETL, KPI, SLA/ANS, PQRS/PQR, NIIF/IFRS, TI/IT, QA, RSE, PEI, SIEE, LMS, STEM/STEAM, CI/CD, ATS, LAN/WAN y SST.
- **Interfaz.** No cambia: el motivo ya se muestra como «por «IA»».

**Calibración.** Catálogo de la copia local de datos reales del 9-dic: 121 perfiles y 455 skills. Se extrajo con la API local, sin tocar producción. Número de sugerencias, antes → ahora:

| Consulta | Antes | Ahora | Observación |
|---|---|---|---|
| intel / inteligencia | 9 / 1 | 14 / 14 | Las 6 de IA y las de *business intelligence* («inteligencia de negocios»); primero lo literal |
| inteligencia a / inteligencia art | 1 / 1 | 6 / 6 | Las mismas 6 que «IA» |
| inteligencia artificial / IA / AI | 6 | 6 | Sin cambios |
| peticiones quejas y reclamos | 0 | 4 | Las de PQRS |
| tecnologías de la información | 0 | 17 | Soporte TI y proyectos IT |
| inteligencia de negocios | 0 | 8 | Especialidad Business Intelligence |
| aprendizaje automático / ML | 0 / 0 | 2 / 2 | Machine learning |
| QA / aseguramiento de calidad | 1 / 4 | 10 / 10 | Aseguramiento de calidad académica |
| proyecto educativo institucional | 0 | 1 | «… (PEI / SIEE)» |
| experiencia / servicio / recursos | 1 / 27 / 9 | 4 / 42 / 18 | Completan «experiencia de usuario», «servicio al cliente» y «recursos humanos» |

- **Regresión.** El conjunto calibrado el 7-dic (desarrollo, programación, diseño, diseño ux/ui, educación, pedagogía, tecnología, video, marketing, datos, gestión, ux, tic…) no cambia.
- **Pérdidas.** Ninguna consulta pierde resultados.

**Límites conocidos.**
- «inteligencia» sola es ambigua: trae IA y BI, y la fila «Todas las skills con «inteligencia»» las incluye a las dos.
- Lo escrito sigue coincidiendo por inicio de palabra desde 2 letras, así que «BI» todavía encuentra «Bidding» por debajo de lo exacto. No cambió.

### `GET /api/org-chart/competency-tree-search`

| Parámetro | Uso |
|---|---|
| `skills` | Claves `DOMINIO\|ESPECIALIDAD\|skill`, repetidas o separadas por comas. |
| `contexts` | Especialidades o dominios elegidos como criterio: `DOMINIO` o `DOMINIO\|ESPECIALIDAD`, repetidos o separados por comas. |
| `terms` | Términos de búsqueda general, **repetidos** (una coma no los separa: «diseño, ux» es un solo término). Mínimo 2 caracteres. |
| `domain`, `specialty` | Filtro avanzado opcional. |
| `q` | Nombre: todas las palabras, sin tildes, mínimo 2 caracteres. |
| `page`, `pageSize` | `pageSize` vale 50 por defecto y como máximo. |

Respuesta:

| Campo | Contenido |
|---|---|
| `active` | `false` sin criterios. En ese caso no se lee MC1. |
| `selectedCriteria` | Skills, contextos (`{ key, domain, specialty\|null }`), términos (`{ text, skillCount, skills[] }`, hasta 30 skills listadas), dominio y especialidad reconocidos, con sus etiquetas. |
| `warnings[]` | `SKILL_KEY_INVALID`, `SKILL_INVALID`, `TOO_MANY_SKILLS`, `CONTEXT_INVALID`, `TERM_EMPTY`, `TOO_MANY_CRITERIA`, `DOMAIN_INVALID`, `SPECIALTY_*`. Lo inválido se retira y se avisa; nunca se reinterpreta. Un término sin skills **no** se retira: deja el resultado en 0 y avisa `TERM_EMPTY`. |
| `authorizedUniverseTotal` | Perfiles publicados que el usuario puede evaluar. |
| `total`, `locatedTotal`, `unlocatedTotal` | Personas **distintas** que coinciden, en todas las páginas. |
| `matches[]` | `{ personId, nodeKeys[] }` de **todas** las coincidencias ubicadas. Sirve para las marcas del árbol. |
| `branches` | `{ nodeKey: n }`: personas distintas por debajo de cada nodo. |
| `coordinations[]` | Conteo por coordinación, más el grupo «sin posición vigente». |
| `people[]` | Solo la página pedida: `{ personId, displayName, jobTitle, matchedSkills[], matchedTerms[], group, locations[], locationsTruncated }`. `matchedTerms[]` es `{ text, skills[] (hasta 3), total }`: qué skills del término tiene la persona. |
| `pagination` | `page`, `pageSize`, `totalPages`. |

No incluye correos, teléfonos, porcentajes ni niveles: solo las skills que coincidieron.

## 4. Reglas de búsqueda

1. **Identidad de una skill: `(dominio, especialidad, código)`.**
   - Dos skills con el mismo nombre en especialidades distintas son **dos opciones**. El autocompletado las marca con «mismo nombre en otra especialidad».
   - No se inventan equivalencias ni agrupaciones.
2. **AND dentro de un mismo contexto.**
   - Las skills de la misma especialidad se evalúan como en el explorador: una ocurrencia de ese dominio y especialidad en el perfil debe contenerlas **todas**.
   - Con todas las skills en un solo contexto, el resultado es **idéntico** al del explorador, y hay una prueba que lo compara.
3. **AND entre contextos distintos.** Esto es una extensión documentada, no un cambio del explorador.
   - Las skills de especialidades o dominios distintos se agrupan por contexto.
   - Cada grupo se evalúa como una consulta del explorador.
   - La persona debe cumplir **todos** los grupos.
   - Ejemplo: React (Ingeniería frontend) Y Comunicación efectiva (Gestión de proyectos) exige ambas, cada una en su propio contexto.
4. **Filtro avanzado.** Dominio solo, o dominio + especialidad, añade la condición de tener ese contexto con al menos una skill. Es la misma regla del explorador.
4b. **Especialidad o dominio como criterio** (`contexts`, 7-dic-2026). Cada uno exige tener ese contexto con al menos una skill, igual que el filtro avanzado, pero se pueden elegir varios y se combinan con AND. Las claves se validan contra la taxonomía MC1 (`FIELD_BY_CODE`, `SPECIALTY_BY_CODE` y su dominio padre); una clave desconocida se retira con `CONTEXT_INVALID`.
4c. **Término de búsqueda general** (`terms`, 7-dic-2026). Pensado para el director: «IA», «diseño ux/ui», «educación».
   - El término se resuelve con el mismo comparador del autocompletado (léxico incluido) sobre el catálogo **autorizado**, en el momento de la consulta.
   - La persona cumple el término si tiene **cualquiera** de esas skills (OR dentro del término).
   - Entre términos, skills y contextos sigue siendo AND.
   - No es una equivalencia entre skills: el término no se guarda resuelto, y la lista de skills que cubre se muestra en `selectedCriteria.terms` y en cada persona (`matchedTerms`).
4d. **Tope común.** Skills + contextos + términos suman como máximo 12 (`MAX_TREE_CRITERIA`). Se conservan en ese orden y lo excedente se retira con `TOO_MANY_CRITERIA` (las skills excedentes siguen avisando `TOO_MANY_SKILLS`).
4e. **Menciones del perfil en los términos** (10-dic-2026, léxico `2026-12-10.2`). Un término también se cumple si la persona lo **menciona** aunque la consolidación MC1 no lo haya conservado como skill.
   - **Motivo.** Con datos reales, «IA» encontraba 6 personas: la consolidación MC1 descartaba skills de la hoja de vida («inteligencia artificial aplicada al desarrollo», «prompting») y las herramientas del perfil (`fields[].tools`) no se buscaban.
   - **Fuentes:**
     - herramientas del perfil MC1 publicado, de los campos que usa el explorador (`usableFields`);
     - skills extraídas de la hoja de vida: extracción activa y `SUCCEEDED`, inventario `cv_skill` activo, nombre normalizado y nombre original. Son las mismas tablas que ya leen la ficha de competencias y el exportador del directorio.
     - El texto de **evidencia** de la hoja de vida **no** se usa: es un fragmento literal, más ruidoso y más delicado de exponer.
   - **Reglas:**
     - Cuentan en los términos (`terms=`, «Todas las skills con «X»») y, desde el 10-dic por la tarde, como **opciones del autocompletado por área**: después de las skills del catálogo sale una opción por área, ««ia» en herramientas y hoja de vida · Menciones · Ingeniería de software · 2 personas», con el color de esa área y las dos menciones más comunes como «por «…»». Elegirla envía la clave `DOMINIO|MENCION|texto`: las personas de esa área que mencionan el texto, resuelto en cada consulta como un término (AND con los demás criterios; fuera del alcance, `SKILL_INVALID`). Cada persona dice qué menciona en `matchedTerms`. No es una skill MC1: el explorador no la entiende (si se abre el enlace al explorador con solo ese criterio, avisa de especialidad inválida y busca por el área).
     - **Área:** la de una herramienta es el campo del perfil donde aparece; la de una skill de la hoja de vida, el campo principal (`PRIMARY`) de la persona; sin campo utilizable, el área sintética `MENCIONES_PERFIL`.
     - Se unifican por área y texto normalizado: «Moodle» como herramienta y como skill de la hoja de vida, en la misma área, es una sola mención, con sus fuentes.
     - Solo **palabras completas** (también singular/plural): «excel» no encuentra «excelente», y lo escrito a medias no encuentra menciones (sí skills del catálogo).
     - Mismo léxico que el catálogo, salvo la forma relacionada «software»: en una hoja de vida suele ser usar un programa («software contable»), no programar.
     - Solo personas del universo autorizado: la consulta de hoja de vida recibe únicamente los `person_id` de ese universo (una consulta, en la misma caché de 15 s, y solo cuando hay un término).
     - Si la hoja de vida no se puede leer, el término sigue con las herramientas y queda un aviso en el registro.
   - **Respuesta** (sin cambios de contrato; el frontend no cambia):
     - `selectedCriteria.terms[].skillCount` suma skills y menciones; `skills` lista primero las del catálogo. Una mención usa el dominio de su área (la interfaz la pinta con ese color), su fuente como especialidad («Herramienta del perfil», «Hoja de vida» o ambas; código `MENCION`) y la clave `DOMINIO|MENCION|<texto normalizado>`.
     - En `matchedTerms` de cada persona, primero sus skills del catálogo y después sus menciones, con la fuente: «ChatGPT (herramienta)», «Prompting (hoja de vida)».
     - El autocompletado ofrece la fila del término cuando hay 2 o más skills **o** alguna mención: «Excel» no tiene skills en el catálogo y ahora ofrece «Todas las skills con «Excel»» (24 personas en la copia local).
   - **Léxico `2026-12-10.2`** (herramientas → concepto, en un solo sentido): IA (ChatGPT, Copilot, Gemini, Claude, Midjourney, Runway, ElevenLabs, NotebookLM, prompting…), BI (Power BI, Tableau, Looker Studio, Qlik), ofimática y hojas de cálculo (Excel, PowerPoint, Google Workspace…; nunca «Office» o «Word» solos: «World Office», «WordPress»), frontend y backend (React, Angular, NestJS, Node.js…), lenguajes de programación, bases de datos, editores de video, Blackboard y CRM (solo la sigla). «Canvas» no es plural de «Canva».
   - **Calibración** (copia local, 121 perfiles autorizados): catálogo sin pérdidas en 105 consultas («front end» 0 → 7). Personas por término, antes → ahora: IA 6 → 36, Excel 0 → 24, ofimática 0 → 39, Python 0 → 12, Power BI 0 → 17, Moodle 0 → 27, CRM 0 → 18, liderazgo 20 → 65, trabajo en equipo 0 → 39, gestión de proyectos 21 → 47.
5. **Nombre + skills.** Las palabras de `q` deben aparecer todas en el nombre. Se combinan con AND con las skills.
6. **Universo.** Solo cuentan los perfiles MC1 **publicados**, activos y vigentes de personas activas.
   - Quien no tiene perfil publicado **no se evalúa**: no es «quien carece de la skill».
   - El panel lo dice expresamente.
7. **Sin porcentajes ni niveles.** Solo existe «coincide» o «no coincide».

## 5. Permisos

Se aplica la misma regla del explorador: autorización, coincidencia, conteos y resultados, en ese orden.

- **Universo de ficha completa:**
  - con `ORG_READ_ALL`, todos;
  - si no, la persona misma y sus descendientes (`OrgChartVisibilityService.getVisibleDescendantIds`).
- **Ver una posición en el árbol no autoriza a ver competencias.** Por eso el universo se filtra **antes** de comparar, y lo que queda fuera no aporta:
  - ni coincidencias;
  - ni conteos por rama o coordinación;
  - ni marcas;
  - ni opciones de autocompletado, cuyo catálogo sale solo de los perfiles autorizados.
- **Sin universo**, las respuestas vienen vacías. Un 401 o 403 se muestra como «No tienes permiso…», sin datos.
- **La caché nunca mezcla universos.** Su clave es versión, plan, persona que consulta y alcance.

## 6. Resaltado y conteo

- **Marcas.**
  - `matches[].nodeKeys` trae **todas** las posiciones de cada coincidencia, no solo las de la página.
  - El frontend marca esas claves en las tarjetas del mapa, las mini tarjetas y la lista de equipo.
  - La marca es un contorno punteado ámbar persistente, distinto del anillo de 3,2 s de la fase 1, y un chip «◆ Coincide». No cambia colores, fotos ni insignias.
- **Contador por rama.**
  - Para cada ruta de cada persona ubicada, se suman todos los ancestros de la ruta.
  - Cada nodo cuenta personas **distintas**: una persona con dos posiciones bajo el mismo jefe cuenta una vez, y bajo dos jefes, una vez en cada uno.
  - La persona no se cuenta en su propia rama.
  - Como sale del índice completo, cuenta también los niveles no cargados o contraídos.
- **Coordinaciones.** Son las del índice de la fase 1 (dirección, coordinación o ninguna).
  - Si dos coordinaciones tienen el mismo nombre, el jefe las distingue.
  - Las personas sin posición vigente forman su propio grupo, al final.
- **Paginación.** `total`, `branches`, `coordinations` y `matches` son globales; solo `people` se pagina. Cambiar de página no cambia las marcas ni los contadores.

## 7. Archivos

**Nuevos**
- `src/org-chart/competency-tree/competency-tree-search.rules.ts` y `.rules.spec.ts`
- `src/org-chart/competency-tree/competency-tree-search.service.ts` y `.service.spec.ts`
- `src/org-chart/competency-tree/competency-tree-search.http.spec.ts`
- `src/org-chart/competency-tree/competency-tree-skill-search.ts` y `.spec.ts` (comparador, 7-dic-2026)
- `src/org-chart/competency-tree/competency-tree-skill-lexicon.ts` (léxico versionado, 7-dic-2026)
- `src/org-chart/dto/competency-tree-search.response.dto.ts`
- `test/qa/skills-tree/11_perfiles_skills_arbol.sql` y `README.md`
- `docs/BUSCADOR-SKILLS-ARBOL.md`

**Modificados**
- `src/org-chart/competency-people-search.service.ts`: se extrajo `loadAuthorizedProfiles` y los ayudantes pasaron a públicos. La semántica no cambia.
- `src/org-chart/locations/org-chart-person-location.service.ts`: `locatePeople`. Se prueba en `.service.spec.ts`.
- `src/org-chart/org-chart.controller.ts`: los dos endpoints.
- `src/org-chart/org-chart.module.ts`: el proveedor.
- `org-chart-export.http.spec.ts`, `vacancies/org-chart-vacancies.http.spec.ts` y `locations/org-chart-person-location.http.spec.ts`: el proveedor nuevo en sus módulos de prueba.

## 8. Pruebas

**Unitarias e integración (jest).** `npx jest src/org-chart`: 44 suites y 579 pruebas en verde. La suite omitida, de 27 pruebas, ya estaba omitida antes.

**`competency-tree-search.service.spec.ts`.** Usa el motor real con datos falsos y cubre:
- búsqueda directa;
- AND equivalente al explorador, con 5 consultas comparadas;
- contextos distintos y mismo nombre en dos especialidades;
- nombre + skills;
- cero resultados y personas sin perfil;
- varias posiciones, personas sin ubicación, lista agrupada y una sola lectura del índice;
- 63 coincidencias, con páginas de 50 + 13 y la raíz contando 63;
- permisos, también en el autocompletado;
- claves inválidas, filtro avanzado, sin criterios y sin datos de contacto;
- autocompletado (4 pruebas);
- caché por persona y plan, y fallos que no se cachean.

**Las demás especificaciones:**
- `competency-tree-search.rules.spec.ts`: claves, contexto, agrupación, nombre y conteos (niveles no cargados, dos posiciones, autoexclusión, sin ubicación, coordinaciones homónimas);
- `competency-tree-search.http.spec.ts`: 401, parámetros, plan de versión y que la ruta del explorador no cambie;
- `org-chart-person-location.service.spec.ts`: `locatePeople` lee en lote y devuelve las mismas rutas que `locatePerson`.

**Calidad de búsqueda, términos y contextos (7-dic-2026).** `npx jest src/org-chart/competency-tree`: 84 pruebas; `npx jest src/org-chart`: 788 en verde (43 omitidas, de base de datos, como antes).
- `competency-tree-skill-search.spec.ts`: conjunto de referencia del comparador y del léxico.
- `competency-tree-search.service.spec.ts`, bloque «criterios de contexto y de término»: OR dentro del término, AND con skills y contextos, `TERM_EMPTY`, `CONTEXT_INVALID`, tope común y permisos del término.
- `competency-tree-search.http.spec.ts`: `contexts` y `terms` repetidos; un término con coma no se parte.

**Verificaciones estáticas.**
- `tsconfig.build.json` compila sin errores.
- ESLint: los archivos nuevos y modificados no tienen errores.
- `tsc -p tsconfig.json` muestra errores en `scripts/*`, `competency-people-search.service.spec.ts:93` y `video/org-chart-video-stream.service.spec.ts:30`. Ya estaban antes; esta fase no los introduce.

**E2E.** Están en el frontend: `e2e/skills-arbol.spec.ts`. Ver `docs/BUSCADOR-SKILLS-ARBOL.md` del frontend.

## 9. Riesgos y límites

- **Caché de perfiles de 15 s.** Un perfil publicado hace menos de 15 s puede no aparecer todavía. Hay como máximo 200 entradas y las consultas iguales en curso se agrupan.
- **Costo.** Cada búsqueda evalúa en memoria el universo autorizado: unos cientos de perfiles en producción. El índice de ubicaciones ya está cacheado (60 s).
  - Medido en la fase 4 con datos reales y en solo lectura: primera búsqueda ~0,5 s (4 consultas), después 1–2,5 ms desde la caché. Ver el expediente, §7.
- **AND entre contextos.** Extiende el explorador, que exige elegir un único contexto.
  - Si el negocio prefiere otra semántica, por ejemplo «cualquiera de», el cambio queda aislado en `groupSkillsByContext` y en el filtro del servicio.
- **`unlocatedTotal`.** Las personas con perfil y sin posición vigente cuentan en el total y en la lista, pero no tienen marca en el árbol.
- **Hasta 12 criterios por búsqueda** (skills, contextos y términos juntos). Los excedentes se retiran con un aviso.
- **Un término cambia con el catálogo.** Se resuelve en cada consulta: si se publica un perfil con una skill nueva que coincide, el término la incluye. Es lo esperado para una búsqueda general; quien necesite un conjunto fijo debe elegir las skills una a una.
- **Un término amplio puede cubrir muchas skills** (por ejemplo «educación» cubre todo el dominio). El autocompletado muestra cuántas antes de elegirlo y el chip permite ver la lista.
- **Menciones (4e): lo que no está escrito no se encuentra.** Si una persona usa IA pero no lo dice ni en sus herramientas ni en su hoja de vida, ninguna extracción la encuentra. Queda para la fase B: palabras clave registradas perfil por perfil por quien conoce el equipo (requiere tabla nueva y autorización).
- **Menciones: coincidencias literales.** Una palabra completa cuenta aunque el sentido sea otro: «programación» encuentra «Programación académica»; «datos», «Protección de datos personales»; «trabajo en equipo», «Liderazgo de equipos». Las formas del léxico que traían ruido sistemático se retiraron o se excluyeron («software», «Office», «Word», «Canvas»).
- **Menciones: universo.** Quien tiene hoja de vida extraída pero no perfil MC1 publicado no está en el universo (7 personas en la copia local).

## 10. Entorno local aislado

Es el mismo de la fase 1 (`docs/LOCALIZACION-PERSONAS-ARBOL.md` §7): frontend en 5187, backend en 3063 y base en 5438.

- Hay que aplicar además `test/qa/skills-tree/11_perfiles_skills_arbol.sql`; ver su `README.md`.
- Tras recompilar el backend (`npx nest build`), hay que reiniciar el proceso que escucha en 3063.
- Antes de reiniciar, compruebe que el puerto es de este entorno y no del PDF.

**Armado alternativo (7-dic-2026).** Si `organigrama-qa-exports` ya no existe, se puede partir de otra base QA sintética que tenga los seeds 01–08 (por ejemplo `organigrama-qa-vacantes`) sin modificarla:
1. `pg_dump -Fc` de esa base y `pg_restore` en un contenedor nuevo (`organigrama-qa-skills`, puerto 5438).
2. Aplicar `00` (la marca QA no viaja en el volcado), `09` si falta (11 necesita a 900174), `10` y `11`.
3. Arrancar `dist/main.js` **desde la raíz del worktree** (los catálogos MC1 se buscan relativos al directorio de trabajo), con las variables QA en el entorno del proceso y sin `.env` en el worktree.
