# Localizar personas dentro del árbol (fase 1 del buscador de skills)

**Estado:** implementada en ramas aisladas, sin `push` ni despliegue (4-dic-2026).

| Repositorio | Rama | Base |
|---|---|---|
| Backend | `feat/localizar-persona-arbol-20261204` | `06ecd19`, producción (`fix/vacantes-mayoria-escuela-20261202`) |
| Frontend | `feat/localizar-persona-arbol-20261204` | `b3d2927`, producción (`fix/vacantes-conteo-orbit-20261202`) |

Antecedente: auditoría de solo lectura `_integracion/auditoria/AUDITORIA-BUSCADOR-SKILLS-20261204.md`, aprobada como base.

## 1. Objetivo y decisiones aprobadas

La fase 1 construye la infraestructura que el buscador de skills (fase 2) necesita: dada una persona, saber dónde está en el árbol y llevar el mapa hasta ella. Se estrena con el buscador de personas que ya existe.

Al elegir a alguien en el buscador:

- su ficha se abre de inmediato, como hasta ahora;
- se localizan sus posiciones vigentes y visibles;
- se cargan y abren los niveles necesarios;
- la cámara la encuadra y la tarjeta se resalta unos segundos.

Decisiones de producto que esta fase ya respeta:

- **Sin rediseño.** Se conservan colores e iconos de coordinación, fotos, tarjetas, el panel de detalle, los videos, los controles y la distribución de las vacantes. El resaltado es un anillo blanco neutro y aditivo.
- **Jerarquía visible.** Si el mapa principal no puede dibujar la posición, se abre la página de equipo de su jefe directo, y «Volver» sube por la jerarquía real.
- **Varias posiciones.** Se muestra un selector sencillo con la ruta y la coordinación de cada una. Nunca se elige una al azar.
- **Sin ubicación.** La ficha sigue abierta y se informa con un aviso no bloqueante.
- **Sin IA, sin migraciones y sin cambios en Orbit.** Ningún contrato existente cambia.

Las decisiones de la fase 2 (campo de skills, autocompletado del catálogo real, filtros AND por dominio y especialidad, contadores por rama, no tratar la falta de perfil MC1 como falta de habilidades) están en la §8.

## 2. Arquitectura

```text
Buscador de personas (OrgChartSearchPanel, sin cambios)
   │ onSelectHit(personId)
   ▼
useOrgPersonLocator ──► GET /api/org-chart/person/:id/locations   (React Query, 60 s)
   │  · abre la ficha al instante
   │  · 1 posición → revela · varias → selector · ninguna → aviso
   │  · secuencia: una búsqueda nueva invalida la anterior
   ├─ la ruta pasa por el lienzo actual → revealRequest
   │      ├─ OrgMapView: planCanvasReveal → carga niveles (ensureChildrenLoaded)
   │      │     → abre raíz / hub → OrgMapRevealCamera encuadra → anillo
   │      └─ TeamScrollListView: planListReveal → virtualizador → anillo
   └─ no pasa, o el lienzo no puede dibujarla → navegación con foco
          (/org o /org/team/<jefe>) → la página destino lo consume una vez
```

### Backend

`OrgChartPersonLocationService` construye en memoria un índice del árbol visual con el **mismo plan de lectura** que el mapa (`OrgChartVersionReadPlanInterceptor`: versión global, overlays de coordinación, Planta y excepciones).

- **Fuente de aristas:** `visualRelationSqlSource`, la misma del árbol, las vacantes y el directorio.
- **Regla de hijos:** la de `OrgChartTreeEngine.buildDirectChildrenForPerson`.
  - Si la posición tiene hijos por posición (`org_visual_relation_position_child`), esos mandan.
  - Si no, los hijos son las aristas efectivas de la persona.
  - Con aristas duplicadas al mismo hijo gana la última.
  - Solo se materializan personas activas: un jefe inactivo corta su rama.
- **Coordinación de cada ruta:** se usa `groupDirectoryByCoordination`, la regla estructural de las vacantes y el Excel. La define la primera cabeza de coordinación de la ruta; si no hay, la persona puede estar en la Dirección.
- **Caché:** una entrada por clave del plan (`g4|onone|planta|exc`) durante 60 s. Las peticiones simultáneas se deduplican y un fallo no queda en caché.
- **Coste:** en producción el índice se construye en unos 650 ms con 1247 posiciones y 1224 personas.

No reutiliza `directoryPlacementCtes`: esa consulta aplana los hijos por posición, pierde de qué posición cuelgan y no aplica su precedencia, así que sus rutas podrían no coincidir con el mapa.

### Frontend

| Pieza | Papel |
|---|---|
| `utils/orgTreeReveal.ts` | Funciones puras con pruebas: índice del lienzo en la ruta, plan en el mapa o la lista, navegación, breadcrumb, zona libre de paneles y lectura del foco que viaja en la navegación. |
| `hooks/useOrgPersonLocator.ts` | Orquesta búsqueda → ubicaciones → revelación o navegación. Se ocupa de las carreras, del *watchdog* de 20 s y de reintentar. |
| `components/OrgPersonLocatorPanel.tsx` | Progreso, selector de posiciones y avisos sobre el lienzo, arriba y al centro. |
| `context/OrgRevealHighlightContext.ts` | Clave de la tarjeta resaltada. |
| `OrgMapView` | Recibe `revealRequest` y `onRevealResult`. Ejecuta la revelación con `ensureChildrenLoaded` y los mismos estados de la expansión manual (`showRootChildren`, `expandedHubNodeId`); la cámara usa `planOrbitBlockFocus`. |
| `TeamScrollListView` | Lleva el virtualizador hasta la fila y centra la tarjeta con el scroll propio. |
| `OrgMapNode` y `OrgMapTeamMemberMiniCard` | Exponen `data-org-node-key` y `data-reveal-highlight`. |

Reglas de presentación: las mismas de `orgMapDisplayPolicy`.

| Ubicación de la persona | Qué se muestra |
|---|---|
| Raíz del lienzo | La raíz |
| Hijo de la raíz | Fila (≤5 hijos), mini tarjeta en la caja de la raíz (6–15) o página de lista (>15) |
| Nieto | Mini tarjeta en el hub del nodo de la fila, si ese equipo tiene ≤15 |
| Cualquier otro caso | Página de equipo del jefe directo |

Desde una página de equipo, una posición que no pasa por ese lienzo y tiene profundidad ≤2 se muestra en el mapa principal. Cada búsqueda admite como mucho dos saltos de página.

**Cámara.** Se espera a que la tarjeta esté dibujada y estable, con un mínimo de 6 frames para que actúe antes el viewport persistido. Con `onlyRenderVisibleElements` un nodo fuera de vista no se mide, así que primero se acerca la cámara a su posición conocida. Después se centra en la zona libre del resumen y de la ficha, con zoom legible.

**Gestos del usuario.** La revelación marca `userMovedRef`, de modo que los encuadres automáticos de Orbit no le quitan la cámara. Si el usuario arrastra o hace zoom durante la espera, se cancela el movimiento.

**Foco en la navegación.** El estado de la ruta lleva `orgRevealFocus: { location, hop }`. Se consume una vez por entrada del historial: atrás y adelante no lo repiten, y el estado no se reescribe porque eso reabriría la transición de carga.

## 3. Contrato de API

`GET /api/org-chart/person/:personId/locations?versionId=&versionCode=&scopeVersionId=`

Usa el mismo guard global de JWT y la misma resolución de versión que el resto del controlador.

```jsonc
{
  "personId": "900120",
  "status": "LOCATED",          // LOCATED | NOT_IN_TREE (activa sin posición) | NOT_FOUND (no existe, inactiva o id inválido)
  "rootPersonId": "1144",
  "truncated": false,            // más de 12 posiciones (límite de seguridad)
  "locations": [
    {
      "nodeKey": "900120::15",   // misma clave que orgMapNodeKey
      "relationId": "15",
      "parentPersonId": "900101",
      "depth": 3,
      "path": [                  // raíz → persona
        { "personId": "1144", "relationId": null, "name": "…" },
        { "personId": "900100", "relationId": "9", "name": "…" },
        { "personId": "900101", "relationId": "1", "name": "…" },
        { "personId": "900120", "relationId": "15", "name": "…" }
      ],
      "coordination": { "kind": "coordination", "areaName": "…", "headPersonId": "900101" }
    }
  ]
}
```

**Permisos (caso «ubicación no autorizada»).** La estructura del árbol (identidad, nombre, rol y jerarquía de cada nodo) ya es visible para cualquier sesión autenticada: `redactOrgNodeTreeForViewer` solo redacta campos de contacto. El endpoint aplica la misma regla:

- sin sesión responde 401;
- la versión se valida con `resolveVersion`, igual que el árbol, así que el versionamiento solo admite a quien está autorizado;
- solo devuelve id de persona y de relación, y nombre; nunca contacto ni ficha;
- un id no numérico no llega a la base.

Si en el futuro se restringe la visibilidad de ramas, el filtro debe aplicarse aquí con la misma regla que use el árbol. Mientras tanto, el frontend trata cualquier 401/403/5xx como «no se pudo ubicar», con reintento y la ficha abierta.

## 4. Archivos

**Backend**

- `src/org-chart/locations/org-chart-person-location.graph.ts` (nuevo): grafo puro y enumeración de rutas, con límite de ubicaciones, de profundidad y tolerancia a ciclos.
- `src/org-chart/locations/org-chart-person-location.service.ts` (nuevo): lecturas, índice por plan, caché y DTO.
- `src/org-chart/dto/person-locations.response.dto.ts` (nuevo): contrato.
- `src/org-chart/org-chart.controller.ts`: endpoint nuevo, declarado antes de `person/:id`.
- `src/org-chart/org-chart.module.ts`: registra el proveedor.
- Pruebas: `*.graph.spec.ts`, `*.service.spec.ts` y `*.http.spec.ts`, que recorre la cadena real JWT → interceptor → controlador.
- `org-chart-export.http.spec.ts` y `vacancies/org-chart-vacancies.http.spec.ts`: registran el proveedor nuevo en su módulo de prueba.
- `test/qa/person-locations/`: semilla sintética de un equipo de más de 15 y README de la base QA.

**Frontend**

- Nuevos:
  - `utils/orgTreeReveal.ts` y su `.spec.ts`;
  - `hooks/useOrgPersonLocator.ts`;
  - `components/OrgPersonLocatorPanel.tsx`;
  - `context/OrgRevealHighlightContext.ts`;
  - `e2e/localizar-persona-arbol.spec.ts`.
- `types.ts`, `services/orgChartService.ts` y `lib/react-query/queryKeys.ts`: tipos, `fetchOrgPersonLocations` y la clave `org-person-locations`, que se invalida con el token de cambios.
- `OrgMapView.tsx`: ejecutor de la revelación y `OrgMapRevealCamera`.
- `TeamScrollListView.tsx`: revelación en la lista y atributos del líder.
- `OrgMapNode.tsx` y `OrgMapTeamMemberMiniCard.tsx`: atributos `data-org-node-key` y `data-reveal-highlight`.
- `pages/OrgChartPage.tsx` y `pages/OrgChartExplorePage.tsx`: el buscador usa el localizador, y el mapa y la lista reciben la petición.
- `index.css`: anillo temporal, por fuera en las mini tarjetas y por dentro en las tarjetas holográficas, que tienen `clip-path`.

## 5. Pruebas

| Prueba | Resultado |
|---|---|
| Backend `jest src/org-chart` | 41 suites, 527 en verde, 27 omitidas (ya lo estaban) |
| Backend: ubicaciones | 28 en verde (grafo, servicio y HTTP) |
| Backend `tsc -p tsconfig.build.json`, `nest build`, ESLint de lo nuevo | OK |
| Frontend `vitest` | 51 archivos, 397 en verde, 22 del planificador |
| Frontend `tsc -b`, `vite build`, ESLint de lo nuevo | OK; los avisos de `OrgMapView` y de las páginas ya existían en la base |
| Cruce API (QA) | Las 71 personas alcanzables recorriendo `/root` y `/children` tienen exactamente las mismas rutas en `/locations`: 0 diferencias |
| E2E Playwright (QA, 1440×900) | 14/14 |
| Conteo en producción (solo lectura, agregado) | Plan `g4`, sin overlays, Planta y excepciones: 1224 personas, 1247 posiciones, 23 personas con varias posiciones, 8 coordinaciones. MC1: 166 perfiles activos; 146 de personas activas, todos con posición vigente y ninguno con varias |

Casos obligatorios, cubiertos en `e2e/localizar-persona-arbol.spec.ts`:

1. **Nodo visible:** la raíz se resalta y queda en el lienzo.
2. **Rama contraída:** se abre la fila de la raíz.
3. **Rama no cargada:** se carga y abre el hub, con una sola carga de hijos.
4. **Otra coordinación y equipo de más de 15:** lista virtualizada desplazada hasta la persona.
5. **Varias posiciones:** selector y navegación a la elegida.
6. **Sin ubicación:** aviso y ficha abierta.
7. **Ubicación no autorizada:** un 403 simulado da aviso con «Reintentar»; reintentar la revela.
8. **Búsquedas consecutivas en ramas distintas.**
9. **Selección nueva durante una navegación:** con la primera respuesta retrasada, gana la segunda y no hay navegación tardía.
10. **Restauración:** «Volver» sube por la jerarquía hasta `/org`, y «atrás» no repite el foco.
11. **Fichas:** la tarjeta queda seleccionada, la ficha se cierra y el anillo se retira solo.
12. **Nodo con vacantes de Orbit:** el bloque de vacantes sigue visible y la cámara no se va a otra parte.
13. **Respuestas de error o incompletas:** aviso, sin navegación.

Además, buscar dos veces a la misma persona hace **una** sola consulta de ubicaciones (sin solicitudes repetitivas).

## 6. Riesgos y límites

- **Memoria y latencia:** índice de unos 1250 nodos por plan, cacheado 60 s; la primera consulta tras expirar tarda unos 0,65 s en producción. Con muchos overlays distintos crece una entrada por plan.
- **Cambios en el árbol:** si cambia dentro del minuto de caché, una ruta puede no coincidir con lo cargado. El lienzo lo detecta y avisa sin navegar a ciegas. El token de cambios invalida la consulta del frontend.
- **Hijos por posición:** se leen sin filtro de versión, igual que el motor actual. Si el motor cambia esa regla, hay que cambiarla también en `buildPersonLocationGraph`.
- **Breadcrumb:** «Volver» abre los equipos intermedios sin `relationId`, que es el comportamiento existente de la navegación de equipos.
- **Pantallas pequeñas:** la ficha es una hoja inferior. El encuadre ignora paneles que dejarían una franja inútil; en móvil la tarjeta puede quedar parcialmente bajo la hoja.
- **Playwright local:** el paquete pide Chromium 1223 y la caché tiene el 1228. Las E2E se ejecutaron con `executablePath` apuntando al 1228 mediante una configuración temporal no versionada.

## 7. Entorno local aislado

| Pieza | Valor |
|---|---|
| Frontend | http://localhost:5187 (vite del worktree `frontend-localizacion`) |
| Backend | http://localhost:3063 (`backend-localizacion/dist/main.js`, cwd `_integracion/qa-localizacion`) |
| Base | Docker `organigrama-qa-localizacion` en `127.0.0.1:5438`, marcada `qa`; armado en `test/qa/person-locations/README.md` |
| Ingreso | «Acceso dev» con `qa_sintetico_directora@cun.edu.co` |

No usa los puertos de la versión robusta (5173/3001), de QA (5175/3002) ni del PDF (5184/3084/3040/3024/5178/5199/5436). `qa-localizacion/src` es una *junction* a `backend-localizacion/src` (catálogos MC1): hay que retirarla antes de borrar la carpeta.

Arrancar (PowerShell):

```powershell
docker start organigrama-qa-localizacion
$r='C:\dev\Organigrama\_integracion'
Start-Process cmd.exe -ArgumentList '/d','/s','/c',"node --enable-source-maps $r\backend-localizacion\dist\main.js 1>$r\logs\localizacion-backend.log 2>&1" -WorkingDirectory "$r\qa-localizacion" -WindowStyle Hidden
$env:VITE_API_BASE_URL='http://localhost:3063'
Start-Process cmd.exe -ArgumentList '/d','/s','/c',"node $r\frontend-localizacion\node_modules\vite\bin\vite.js --port 5187 --strictPort 1>$r\logs\localizacion-frontend.log 2>&1" -WorkingDirectory "$r\frontend-localizacion" -WindowStyle Hidden
```

`VITE_API_BASE_URL` debe ir en el entorno porque `.env.development.local` apunta a 3001, que es producción.

Para detener, cerrar los procesos que escuchan en 3063 y 5187 y ejecutar `docker stop organigrama-qa-localizacion`.

E2E:

```bash
SMOKE_FRONTEND_URL=http://localhost:5187 SMOKE_API_BASE_URL=http://localhost:3063 \
  npx playwright test e2e/localizar-persona-arbol.spec.ts
```

La especificación se niega a correr sin esas variables o contra 5173/5174/3000/3001.

## 8. Fase 2 (plan original; ya implementada)

La fase 2 se aprobó e implementó en `9f03bb2`. La versión vigente está en `docs/BUSCADOR-SKILLS-ARBOL.md`, y el expediente completo en `docs/BUSCADOR-SKILLS-EXPEDIENTE.md`. Esta sección conserva el plan original.

1. **Campo de skills junto al buscador de personas**, con autocompletado del catálogo real. El backend `CompetencyPeopleSearchService` ya existe.
2. **Filtros avanzados opcionales** de dominio y especialidad, y varias skills combinadas con AND.
3. **Resultados sobre el árbol:**
   - resaltado múltiple (generalizar `OrgRevealHighlightContext` a un conjunto de claves);
   - contadores por rama o coordinación, con un endpoint agregado que reutilice el índice de esta fase (`personId → rutas`);
   - «ir a» cada persona con el mismo `useOrgPersonLocator`.
4. **Combinación** del buscador de personas con los filtros de competencias.
5. **Página del explorador:** se conserva.
6. **Semántica MC1:** la ausencia de perfil publicado se muestra como «sin perfil publicado», nunca como «sin la habilidad».
7. **Restricciones:** sin IA, migraciones ni cambios en Orbit salvo aprobación expresa.
