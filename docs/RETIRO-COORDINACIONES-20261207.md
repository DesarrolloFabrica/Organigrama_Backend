# Retiro de Proyección Social y Desarrollo Profesional (7-dic-2026)

Expediente del cambio que quita dos coordinaciones de la versión oficial del
organigrama y conserva el mapa actual como versión histórica, visible solo con
versionamiento.

## 1. Decisiones del usuario

| Decisión | Valor |
|---|---|
| Coordinaciones retiradas de la vigente | Proyección Social (Liliana Villamizar, `1193`) y Desarrollo Profesional (Alberto Valencia Zableh, `1352`, área PRACTICAS) |
| Alcance del retiro | La coordinación entera (cabeza y equipo) y en todas partes: mapa, buscador de personas, explorador MC1, buscador de skills y exportadores Excel/HTML/PDF |
| Versión con las coordinaciones | Foto **congelada** del mapa de hoy, en el histórico, no oficial |
| Quién ve versiones | Solo `desarrollofabrica@cun.edu.co` (allowlist en código, sin cambios) |

## 2. Diseño

- **Vigente (versión global 4) sin las dos coordinaciones.** Se usan supresiones
  de arista (migración 039) sobre `1082 → 1193` (relación `11317`) y
  `1082 → 1352` (relación `11309`). Sus ramas dejan de colgar de la raíz y no se
  pintan. No se borra ni se modifica `org_visual_relation`, Core ni Planta.
  Se revierte con `retire.sql`.
- **Histórico `historico-diciembre-2026`** (migración 042). Es una versión
  GLOBAL inactiva y bloqueada que materializa el grafo **publicado** de hoy:
  versión 4 + Planta + excepciones − supresiones. Hay que materializarlo porque
  las versiones no vigentes se leen sin Planta: el 7-dic, 600 de las 1573
  aristas del mapa eran sintéticas de Planta o de excepciones. Una copia cruda
  de la versión 4 no se vería como el mapa actual.
- **Backend: `OrgChartHiddenBranchService`.** Calcula las personas que una
  supresión ACTIVE deja fuera del mapa: rama suprimida − alcanzables desde la
  raíz. Las excluyen las lecturas que no recorren el árbol:
  - directorio de exportadores (`loadActiveDirectoryRows`, misma instantánea);
  - `searchOrgChart`;
  - `CompetencyPeopleSearchService.loadAuthorizedProfiles`, que alimenta el
    explorador y el buscador de skills.

  Solo actúa con la capa publicada (versión vigente). En el histórico no oculta
  nada. Sin supresiones ACTIVE, el comportamiento no cambia.

## 3. Archivos

| Archivo | Contenido |
|---|---|
| `migrations/042_org_chart_historico_diciembre_2026.sql` | Foto histórica. Idempotente. Se detiene si el retiro ya está ACTIVE |
| `migrations/043_retiro_proyeccion_social_desarrollo_profesional_draft.sql` | Lote DRAFT `retiro-proyeccion-social-desarrollo-profesional-2026-12`. No cambia nada visible |
| `scripts/sql/org-chart-relation-suppression/activate-retiro-rama.sql` | Publica el lote. Exige las cabezas exactas y el número esperado de personas, y verifica que nadie ajeno salga del mapa |
| `src/org-chart/org-chart-hidden-branch.{sql,service}.ts` | Conjunto de personas ocultas |
| `test/qa/retiro-coordinaciones/` | Reproducción en QA sintético |

## 4. Validación

- **SQL aislado** (`org-chart-coordination-removal.sql.spec.ts`, 16 pruebas):
  foto = grafo publicado, overrides y equipo por posición mapeados,
  idempotencia, rechazos de la activación, conjunto oculto, histórico intacto
  y reversión.
- **Unitarias:** servicio nuevo, buscador, explorador y exportador.
  - Suite completa: 1867 en verde.
  - Fallan 17 en 8 suites de MC1, las mismas que ya fallaban antes de este
    trabajo.
- **API HTTP en QA sintético** (dev-login, con control negativo):

  | Comprobación | Antes | Con el lote ACTIVE |
  |---|---|---|
  | Mapa: hijos de la Dirección | con las dos ramas | sin ellas |
  | Buscador «Prácticas QA», admin y usuario común | 2 resultados | 0 |
  | Universo del explorador MC1 | 4 | 3 |
  | Excel / HTML: personas de las ramas | presentes | ausentes |
  | Versiones, `desarrollofabrica` | lista con el histórico 🔒 | igual |
  | Versiones / `?versionId` del histórico, usuario común | 403 | 403 |
  | Histórico, `desarrollofabrica`: hijos de la Dirección | con las dos ramas | con las dos ramas |

- **Ensayo de solo lectura en producción** (`READ ONLY`, una conexión):
  - las cabezas coinciden por nombre;
  - las dos aristas son reales y se publican;
  - las cabezas no tienen override de Planta;
  - el histórico aún no existe;
  - al activar salen **44 personas activas** (31 de PRACTICAS y 13 de
    PROYECCION SOCIAL) y ninguna fuera de esas ramas.

## 5. Procedimiento en producción (cada paso requiere autorización)

1. **Desplegar el backend** con `scripts/release/desplegar-backend-produccion.ps1`:
   - primero al 0 % con etiqueta;
   - validar;
   - luego `update-traffic` al 100 %.

   Sin supresiones ACTIVE no cambia nada visible. El frontend no cambia.
2. **Foto histórica** (antes de activar):
   `psql ... -v ON_ERROR_STOP=1 -f migrations/042_org_chart_historico_diciembre_2026.sql`
   El NOTICE debe reportar alrededor de 1573 aristas.
3. **Lote DRAFT:** `psql ... -v ON_ERROR_STOP=1 -f migrations/043_retiro_proyeccion_social_desarrollo_profesional_draft.sql`
4. **Publicar:**

   ```
   psql ... -v ON_ERROR_STOP=1 \
     -v batch=retiro-proyeccion-social-desarrollo-profesional-2026-12 \
     -v actor=1229 -v accept_hidden_roots=1193,1352 -v expected_hidden=44 \
     -f scripts/sql/org-chart-relation-suppression/activate-retiro-rama.sql
   ```

   Si el número cambió desde el ensayo (altas o bajas en Orbit), el script se
   detiene sin publicar. Hay que repetir el ensayo y usar el número nuevo.
5. **Verificar** en ≤ ~25 s, que es lo que tarda el token de cambio:
   - mapa sin las dos coordinaciones;
   - búsqueda de «Villamizar» vacía;
   - Excel sin las pestañas PRACTICAS ni PROYECCION SOCIAL;
   - con `desarrollofabrica`, el selector muestra «Histórico diciembre 2026
     (histórico)» con las dos coordinaciones.

### Ejecución en producción (7-dic-2026)

| Paso | Resultado |
|---|---|
| Ensayo de solo lectura previo | Sin cambios: 1573 aristas, 44 activos (PRACTICAS 31, PROYECCION SOCIAL 13), 0 fuera de las ramas |
| Backend | `organigrama-backend-robusto-8dcd9b2` creado sin tráfico. Configuración idéntica a `robusto-1203c1a` salvo la imagen. Log `Fotos locales indexadas: 7`. Sin sesión: health 200, foto/exportadores/versiones 401, dev-login 404. Luego al 100 % |
| 042 | Versión `historico-diciembre-2026`, id 7: 1573 aristas, 17 overrides por persona, 0 por arista, 31 hijos por posición |
| 043 | 2 supresiones DRAFT |
| Activación | 2 supresiones ACTIVE, 44 personas activas fuera del mapa |
| Verificación SQL | Vigente sin `1082→1193` ni `1082→1352`; histórico con las dos; sin overrides de Planta en las cabezas |

**Reversión:** `retire.sql` con el mismo lote y un `-v reason`. Las
coordinaciones vuelven en ≤ ~25 s. La versión histórica se conserva.

## 6. Límites conocidos

- La ficha de una persona retirada sigue accesible por URL directa (`/person/:id`).
  Se mantiene así para que la propia persona conserve su ficha.
- Si Orbit le diera a 1193 o 1352 un override de Planta, su arista sintética
  (id negativo) no se suprime y la coordinación reaparecería. La 043 lo
  comprueba al crear el lote. Después conviene revisarlo con
  `SELECT * FROM core.planta_org_override WHERE person_id IN (1193, 1352)`.
- Las requisiciones de Orbit de esas áreas no se tocan. Ya no se atribuyen a
  ninguna coordinación visible, pero siguen en la lista global de vacantes.
- Las personas retiradas no aparecen en el explorador MC1 de nadie, tampoco en
  el de su propia jefatura.
- La foto histórica toma los datos personales de Core en vivo: quien quede
  inactivo deja de pintarse también en el histórico.
