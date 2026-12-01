# Corrección: novedades de Orbit que seguían vigentes (1-dic-2026)

Rama `fix/novedades-vigentes-20261201`, creada desde `76e6a95` (versión desplegada).
Solo se modifica el backend. Orbit y el frontend no cambian.

## Origen de los datos

- Fuente única: el esquema de Orbit `workforce_events` (tablas `event`, `event_type` y `event_status_log`). Organigrama solo lo lee.
- No hay sincronización ni copia local. Cada petición de árbol, hijos o equipo consulta la base en vivo, en `OrgChartWorkforceEventsService.getCurrentByPersonIds`.
  - La caché del árbol no guarda novedades: se adjuntan después de leerla.
- Historial de la ficha: `GET /api/org-chart/person/:id/workforce-events`. El campo `isCurrent` sale de `isWorkforceEventCurrent`.
- Frontend:
  - pinta `current_workforce_event` tal como llega;
  - React Query trabaja con `staleTime` de 5 minutos y no persiste nada;
  - la etiqueta «ACTIVO» solo indica que el nodo no es una vacante (`isVacancy ? "VACANTE" : "ACTIVO"`). No depende de la novedad.
- En `workforce_events` no existe un tipo «VACACIONES». Las vacaciones, si se registran, entran con otro tipo, como LICENCIA u OTRO.

## Causa raíz

La regla anterior trataba como abierta la fecha de fin nula: «un extremo nulo se trata como abierto». Por eso, una novedad con inicio y sin fin quedaba vigente para siempre.

En producción hay una sola fila así de 131: una INCAPACIDAD en estado TAKEN, del 10-sep-2026 y sin fecha de fin, de la persona 1193. Ella tiene registradas después otras 12 novedades con fechas completas, y la última terminó el 23-nov.

## Corrección

1. **Fin nulo con inicio**: se trata como una novedad de un solo día (fin = inicio).
   - Así guarda Orbit las novedades de un día.
   - El fin nulo es una anomalía y no puede dejar la novedad vigente para siempre.
   - Una novedad sin inicio ni fin conserva la regla anterior.
2. **«Hoy» en America/Bogota**: antes se usaba `CURRENT_DATE` de la sesión de la BD (UTC) en el SQL y la hora local del proceso (UTC en Cloud Run) en `isCurrent`.
   - Entre las 19:00 y las 23:59 en Colombia, una novedad que terminaba hoy desaparecía y una que empezaba mañana ya aparecía.
   - Ahora el SQL recibe `$2::date` calculado con `todayDateOnly()`, la misma fuente que usa `isCurrent`.

Sin cambios:
- REJECTED y CANCELLED no cuentan como vigentes;
- PENDING, APPROVED, TAKEN y NOT_TAKEN sí cuentan cuando las fechas cubren hoy;
- los rangos son inclusivos;
- varias novedades vigentes se muestran como «TIPO +N», con la más reciente como principal.

## Pruebas

- Unitarias: `workforce-event.current.spec.ts` y `org-chart-workforce-events.service.spec.ts`. Suite `src/org-chart`: 493 en verde.
- Integración en QA: `test/qa/workforce-events/escenarios-vigencia.cjs`.
  - Usa la base sintética `organigrama_qa_novedades`, un clon de `organigrama_qa` con `00_schema_workforce_events.sql`.
  - Compara esta rama (3013) con la 76e6a95 (3014).
  - Cubre 10 escenarios y los cambios hechos en Orbit sin reiniciar el backend.
- Producción, en solo lectura: la regla nueva frente a la anterior sobre todas las personas. La única diferencia es la persona 1193; las otras 7 ausencias vigentes no cambian.
