# QA: skills en el árbol (fase 2 del buscador de skills)

Este seed llena una base QA desechable con perfiles MC1 publicados **100 % sintéticos**. Sirve para probar dos endpoints:

- `GET /api/org-chart/competency-tree-search`
- `GET /api/org-chart/competency-tree-skills`

Nunca se aplica en producción.

## Requisitos y aplicación

Se aplica sobre la base de la fase 1, armada como indica `../person-locations/README.md`:
- los seeds 01–07 de `directory-export`;
- los seeds 08–09 de `vacancies`;
- el seed 10 de `person-locations`.

```bash
export MSYS_NO_PATHCONV=1
docker cp 11_perfiles_skills_arbol.sql organigrama-qa-localizacion:/tmp/seed11.sql
docker exec organigrama-qa-localizacion psql -U qa -d organigrama_qa -v ON_ERROR_STOP=1 -f /tmp/seed11.sql
```

**Salvaguardas.** El seed aborta en dos casos:
- si la base no está marcada `organigrama.environment = qa`;
- si `core.person` tiene correos que no son `qa_sintetico_*@cun.edu.co`.

**Repetición.** Se puede volver a ejecutar: cada persona desactiva su presentación activa y crea una nueva con la huella `qa-sintetico-skills-arbol-v1`.

**Reinicio.** El backend cachea los perfiles 15 s. Tras aplicar el seed, espere ese tiempo o reinicie el proceso de 3063.

## Catálogo sintético

| Skill | Clave (`dominio\|especialidad\|código`) |
|---|---|
| Power BI QA | `DATA_ANALYTICS\|BUSINESS_INTELLIGENCE\|power_bi_qa` |
| Excel avanzado QA | `DATA_ANALYTICS\|BUSINESS_INTELLIGENCE\|excel_avanzado_qa` |
| Comunicación efectiva QA | `PROJECT_PROGRAM_MGMT\|PROJECT_MANAGEMENT\|comunicacion_efectiva_qa` |
| Documentación técnica QA (frontend) | `SOFTWARE_ENGINEERING\|FRONTEND_ENGINEERING\|documentacion_tecnica_qa` |
| Documentación técnica QA (proyectos) | `PROJECT_PROGRAM_MGMT\|PROJECT_MANAGEMENT\|documentacion_tecnica_qa` |
| React | `SOFTWARE_ENGINEERING\|FRONTEND_ENGINEERING\|react` |
| Mapeo de procesos QA | `PROJECT_PROGRAM_MGMT\|PROCESS_IMPROVEMENT\|mapeo_procesos_qa` |

«Documentación técnica QA» aparece a propósito en dos especialidades. Así se prueba que esas dos skills no se tratan como equivalentes.

## Personas y casos

| Persona (id) | Skills | Caso |
|---|---|---|
| Analista Contenidos QA Uno (900147) | Power BI | Solo una skill; rama no cargada bajo Líder Contenidos QA |
| Analista Contenidos QA Dos (900148) | Comunicación, Power BI, Excel, Documentación (proyectos) | AND en el mismo contexto y entre contextos |
| Desarrolladora QA (900150) | Comunicación, React, Power BI, Documentación (frontend) | Skills de tres dominios |
| Analista Operativa QA (900162) | Comunicación, Power BI, Excel | AND Power BI + Excel |
| Analista Bellas Artes QA (900172) | Comunicación, Power BI, Excel, Mapeo de procesos | Otra coordinación |
| Analista Proyección Social QA (900182) | Comunicación, Power BI | Otra coordinación |
| Analista QA Dos Jefes (900120) | Comunicación, Power BI, Excel | Dos posiciones, bajo 900101 y bajo 900102 |
| Analista Compartida QA (900159) | Comunicación, Power BI, Excel, Documentación (proyectos) | Dos posiciones bajo el mismo jefe superior: cuenta una vez |
| Auxiliar QA Equipo Huérfano (900125) | Comunicación, Power BI | Con perfil y sin posición vigente en el árbol |
| Líder Contenidos QA (900146) | Comunicación, Documentación (frontend) | Mismo nombre, otra especialidad |
| Profesional Saber QA (900185) | Comunicación, Mapeo de procesos | Mapeo de procesos solo fuera del alcance del Coordinador QA Uno |
| Monitora Especializaciones QA (900157) | Power BI, Excel, **sin publicar** | No debe contar |
| Persona QA Inactiva (900107) | Power BI, publicada | Persona inactiva: no debe contar |
| Raíz (1144), Directora (900100), 900105, 900108, 900110, 900199 | Sin perfil | «Sin perfil publicado» ≠ «sin la skill» |
| 900103, 900104, 900113 | Perfiles del seed 05, intactos | Convivencia con los datos anteriores |
| El resto de personas activas | Comunicación | Más de 50 coincidencias, para la paginación |

## Valores de referencia en la versión vigente QA (9201)

**El universo depende de la vista.** La búsqueda usa el mismo plan de lectura que el árbol que se ve en pantalla.
- En el mapa principal, la interfaz pide `scopeVersionId=none`, sin overlay: la Directora evalúa **61** perfiles.
- Con el overlay de coordinación 9202 (`scopeVersionId=9202`, o una llamada sin parámetros, que toma los overlays activos), evalúa **62**.

Valores observados:
- **Power BI QA.**
  - Administrador: 9 coincidencias.
  - Directora: 8, con universo de 61 o 62 según el overlay.
  - Coordinador QA Uno: 1 de 7.
  - Sin permisos: universo 0.
- **Power BI QA + Excel avanzado QA:** 5.
- **Comunicación efectiva QA (Directora):** 57 sin overlay y 58 con él. Las pruebas leen el total de la respuesta que recibe la interfaz.

Las pruebas E2E fijan solo los valores que dependen del seed, no de la versión. Los totales mayores a 50 y los de permisos los leen de la respuesta que recibe la propia interfaz.

## Usuarios de prueba («Acceso dev»)

| Usuario | Para qué |
|---|---|
| `qa_sintetico_directora@cun.edu.co` | Usuario principal |
| `qa_sintetico_coord1@cun.edu.co` | Sin permisos globales: su universo es él mismo y sus descendientes |
| `qa_sintetico_sinpermisos@cun.edu.co` | Universo vacío |
