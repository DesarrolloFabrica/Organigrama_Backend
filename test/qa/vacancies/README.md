# QA: requisiciones de Orbit por coordinación

Prueba el alcance de `GET /api/org-chart/vacancies?personId=` y del bloque
«Requisiciones de Orbit» del panel de resumen, con datos 100 % sintéticos.

## Requisitos

La base QA desechable del kit [`../directory-export`](../directory-export/README.md),
con `00`, `01` y `07` aplicados (raíz 1144, Dirección y coordinaciones). No
usar la base de producción: el seed se niega a correr si la base no está
marcada como QA o si `core.person` contiene personas no sintéticas.

```bash
docker cp test/qa/vacancies/08_requisiciones_sinteticas.sql <contenedor-qa>:/tmp/08.sql
docker exec <contenedor-qa> psql -U qa -d organigrama_qa -v ON_ERROR_STOP=1 -f /tmp/08.sql
```

## Resultado esperado

Filtro `requisition_sent`. «X requisiciones · Y plazas» = filas y suma de
`quantity`. El seed respeta el esquema real de `vacancies.vacancy`
(`area_id` y `quantity` NOT NULL, `quantity > 0`); el tratamiento de una
cantidad nula (suma 0) solo lo cubren las pruebas unitarias.

| Nodo | Alcance | Panel |
|---|---|---|
| Raíz 1144 | `global` | 9 requisiciones · 15 plazas |
| 900155 ESPECIALIZACIONES | `coordination` (área 9005) | 2 · 4 (incluye un programa sin persona y `quantity = 3`) |
| 900165 OPERACION ACADEMICA | `coordination` (área 9010) | 3 · 3 |
| 900184 SABER PRO | `coordination` (área 9007) | 0 · 0 |
| 900101 OPERACIONES QA | `coordination` (área 9002) | 0 · 0 (9908 trae su escuela y programa, pero el área de la Dirección) |
| 900100 Directora (staff de Dirección) | `none` | bloque omitido |
| 900166 / 900156 (bajo una coordinación) | `none` | bloque omitido |
| `abc`, vacío, `20::77` | — | 400 |
| 900107 (inactiva), 99999999 | — | 404 |

Las filas 9905–9908 (área sin personas, área de la Dirección, área sin cabeza
y escuela de otra área con área de la Dirección) solo cuentan en la raíz. La 9903 (`open`) no aparece en
ninguna vista. El placeholder 900190 (`VAC-…`) es una vacante DEL ÁRBOL: debe
seguir sumando «1 vac.» en Equipo directo de 900165 (fila 900166).

## Ubicación en el nodo de la escuela (seed 09)

`09_requisiciones_por_escuela.sql` (requiere 08) agrega escuelas y programas
de Operación Académica, asigna `school_id` a sus personas sintéticas y crea
dos escuelas sin equipo (900174 Transversales, con requisición, y 900177
Transformación Empresarial, sin requisiciones). Prueba
`org-chart-vacancy-placement`: el área delimita la rama y la escuela (o la
escuela oficial del programa) ubica el nodo.

| Nodo | Alcance | Rama (indicador) | Tarjetas / listado |
|---|---|---|---|
| 900165 OPERACION ACADEMICA | `coordination` | «Total de la rama» 7 · 9 | 9904, 9909, 9910 (solo área); 9914 sin nodo (escuela 9525 sin persona) |
| 900166 Escuela Ingenierías | `branch` | 1 · 1 | 9911 «APRENDIZ QA», solo programa (9531 → escuela 9521) |
| 900170 Escuela Bellas Artes | `branch` | 1 · 3 | 9913, 3 plazas |
| 900174 Escuela Transversales (sin equipo) | `branch` | 1 · 1 | 9912 «ANALISTA ACADEMICA BE QA» de Idiomas QA; se abre con «Expandir» / «Ver equipo» |
| 900177 Escuela Transformación (sin nada) | `branch` | 0 · 0 | bloque visible y vacío, sin «Expandir» |
| 900167 (docente bajo 900166) | `none` | bloque omitido | — |
| 900155 ESPECIALIZACIONES | `coordination` | «Total de la rama» 2 · 4 | 9902; 9901 sin nodo (escuela 9502 sin persona) |
| Raíz 1144 / Directora 900100 | `global` / `direction` | 13 · 21 / 11 · 16 | listado completo con emblema |

900172 tiene la escuela 9521 pero cuelga de Bellas Artes (más abajo que 900166):
no compite por las requisiciones de Ingenierías.
