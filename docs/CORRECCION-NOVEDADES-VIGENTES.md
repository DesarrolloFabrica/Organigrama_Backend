# Corrección: novedades de Orbit que seguían vigentes (1-dic-2026)

Rama `fix/novedades-vigentes-20261201`, creada desde `76e6a95` (versión desplegada).
Solo se modifica el backend. Orbit y el frontend no cambian, y la respuesta de la API conserva su forma.

## Origen de los datos

- Fuente única: el esquema de Orbit `workforce_events` (tablas `event`, `event_type` y `event_status_log`). Organigrama solo lo lee.
- No hay sincronización ni copia local. Cada petición de árbol, hijos o equipo consulta la base en vivo, en `OrgChartWorkforceEventsService.getCurrentByPersonIds`.
  - La caché del árbol no guarda novedades: se adjuntan después de leerla.
- Historial de la ficha: `GET /api/org-chart/person/:id/workforce-events`. El campo `isCurrent` sale de `isWorkforceEventCurrent`.
- Frontend:
  - pinta `current_workforce_event` tal como llega;
  - React Query trabaja con `staleTime` de 5 minutos y no persiste nada;
  - la etiqueta «ACTIVO» solo indica que el nodo no es una vacante.

## Qué significa en Orbit una fecha fin vacía

Fuente: el frontend publicado de Orbit, `orbit-frontend` en el proyecto `it-fab-contenido-edu-6`. El código fuente de Orbit no está disponible.

- En el formulario, todas las fechas son opcionales. La única regla es «Describa la novedad o indique al menos una fecha u hora», y el fin no puede ser anterior al inicio. Los campos vacíos se envían como `null`.
- Al mostrarla, Orbit escribe «Desde <inicio>» y, si hay fecha fin, «Hasta <fin>». Sin fin, solo aparece «Desde 2026-09-10 08:00 · Hora fin 17:00». Orbit nunca la trata como un día.
- Orbit no calcula la vigencia en ninguna parte. El estado se cambia con un PATCH, y TAKEN y APPROVED se pintan igual (verde).
- `event` no tiene ninguna columna que relacione una novedad con otra.

Conclusión: un fin vacío significa duración indeterminada, no un solo día.

## Causa raíz

Organigrama mostraba la novedad abierta como vigente para siempre, aunque Orbit ya hubiera registrado después otras novedades del mismo tipo.

En producción hay una sola fila sin fin de 131: la INCAPACIDAD de la persona 1193, en estado TAKEN, desde el jueves 10-sep.
- Historial: APPROVED el 10-sep a las 12:17 y TAKEN el 11-sep a las 11:35. No hay ningún registro de cierre.
- La siguiente INCAPACIDAD es un registro independiente desde el lunes 14-sep. Después hubo 10 incapacidades más con fechas completas.

## Regla aplicada

1. **Fin nulo con inicio:** la novedad queda abierta, igual que en Orbit. Deja de estar vigente cuando empieza la siguiente novedad del **mismo tipo** de la misma persona en estado **APPROVED o TAKEN**: termina el día anterior.
   - Para la persona 1193, el fin efectivo es el 13-sep.
   - Una incapacidad abierta sin otra posterior sigue visible.
   - Una novedad posterior de otro tipo, como una cita o un permiso, no la cierra.
   - Una posterior PENDING, NOT_TAKEN, REJECTED o CANCELLED no la cierra.
   - Una posterior APPROVED o TAKEN con fecha futura solo la cierra cuando empieza, nunca antes.

> **Regla provisional de Organigrama.** Este cierre inferido no es una regla oficial confirmada por Orbit. Orbit no define cuándo termina una novedad sin fecha fin. Si Orbit publica una regla oficial, o empieza a exigir la fecha fin, hay que revisar esto. La solución de fondo es completar la fecha fin en Orbit.
2. **«Hoy» en America/Bogota:** se usa la misma fecha en el SQL (`$2::date`) y en `isCurrent`. Antes, el SQL usaba `CURRENT_DATE` en UTC y el proceso también corría en UTC.
3. **Sin cambios:**
   - las novedades sin inicio ni fin siguen vigentes (regla original, hoy no hay filas así);
   - REJECTED y CANCELLED no cuentan;
   - los rangos son inclusivos;
   - varias vigentes se muestran como «TIPO +N».

## Vacaciones

Orbit no tiene un tipo VACACIONES. Las vacaciones se registran sobre todo como PERMISO REMUNERADO (13 de 20 registros mencionan «vacaciones» en la observación) o como OTRO (5 de 5). Organigrama muestra el tipo tal como viene.

## Pruebas

- Unitarias: suite `src/org-chart`, 496 en verde.
- Integración: `test/qa/workforce-events/escenarios-vigencia.cjs` cubre 18 personas en dos fases. La segunda fase cambia los datos «en Orbit» sin reiniciar el backend. Todo en verde.
  - Incluye una incapacidad abierta seguida de otra posterior en cada uno de estos estados: pendiente, aprobada futura, cancelada, rechazada, aprobada ya iniciada, tomada ya iniciada y no tomada.
- Producción, en solo lectura: la única persona que cambia es la 1193; las otras 7 ausencias vigentes se mantienen.

## Despliegue (solo backend) y rollback

Antes de empezar, en PowerShell:
- la producción debe seguir en `organigrama-backend-robusto-76e6a95` al 100 %;
- hay que desplegar en horario hábil, porque Cloud SQL se apaga a las 22:00 de lunes a jueves.

```powershell
$P = 'it-fab-contenido-edu-5'; $R = 'us-central1'
gcloud run services describe organigrama-backend --project $P --region $R --format="value(status.traffic)"

# 1. Fuente limpia del commit
$SHA = git -C C:\dev\Organigrama\_integracion\backend-novedades rev-parse --short fix/novedades-vigentes-20261201
$DIR = "C:\dev\Organigrama\_integracion\tmp\publicacion-backend-$SHA"
New-Item -ItemType Directory $DIR | Out-Null
git -C C:\dev\Organigrama\_integracion\backend-novedades archive $SHA -o "$DIR.tar"
tar -xf "$DIR.tar" -C $DIR

# 2. Revisión nueva SIN tráfico. Hereda la configuración: sin --set-env-vars
gcloud run deploy organigrama-backend --source $DIR --project $P --region $R `
  --no-traffic --tag novedades --revision-suffix "robusto-$SHA" --update-labels "commit=$SHA"

# 3. Validar antes de mover tráfico
#    a) Ready y configuración idéntica a 76e6a95 (env, secretos, cuenta de servicio, Cloud SQL, recursos)
gcloud run revisions describe "organigrama-backend-robusto-$SHA" --project $P --region $R --format=yaml > nueva.yaml
gcloud run revisions describe organigrama-backend-robusto-76e6a95 --project $P --region $R --format=yaml > actual.yaml
#    comparar spec.containers[0].env, serviceAccountName, anotaciones cloudsql y resources
#    b) Sondas sin sesión contra la URL con tag
$U = 'https://novedades---organigrama-backend-smazwcaz4a-uc.a.run.app'
curl.exe -s -o NUL -w "%{http_code}`n" "$U/api/health"                 # 200 (el primer intento puede dar 503 en frío)
curl.exe -s -o NUL -w "%{http_code}`n" "$U/api/org-chart/export/html"  # 401
curl.exe -s -o NUL -w "%{http_code}`n" -X POST "$U/api/auth/dev-login" # 404
#    c) Logs de la revisión sin errores al arrancar

# 4. Mover el tráfico
gcloud run services update-traffic organigrama-backend --to-revisions="organigrama-backend-robusto-$SHA=100" --project $P --region $R

# 5. Después: health 200, 0 errores 5xx y, con sesión real, la tarjeta de la persona 1193 sin «INCAPACIDAD»
```

**Rollback inmediato.** No se toca el frontend: la forma de la respuesta no cambia, así que f6fb112 es compatible con ambas revisiones.

```powershell
gcloud run services update-traffic organigrama-backend --to-revisions=organigrama-backend-robusto-76e6a95=100 --project it-fab-contenido-edu-5 --region us-central1
```

No hay migraciones ni cambios de datos. La revisión 76e6a95 sigue disponible con el tag `vacantes-nodo`.
