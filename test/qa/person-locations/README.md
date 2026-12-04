# QA: localizar personas en el árbol (fase 1 del buscador de skills)

Base QA desechable para probar `GET /api/org-chart/person/:id/locations` y la
revelación en el mapa. Datos 100 % sintéticos; nunca producción.

## Armado (Git Bash, `export MSYS_NO_PATHCONV=1`)

Copia de la base QA de exportadores (ya sintética) en un contenedor propio,
más las requisiciones de Orbit y un equipo grande:

```bash
docker run -d --name organigrama-qa-localizacion \
  -e POSTGRES_USER=qa -e POSTGRES_PASSWORD=qa_local_only -e POSTGRES_DB=organigrama_qa \
  -p 127.0.0.1:5438:5432 postgres:18
docker exec organigrama-qa-exports pg_dump -U qa -d organigrama_qa --no-owner --no-privileges > qa.sql
docker cp qa.sql organigrama-qa-localizacion:/tmp/qa.sql
docker exec organigrama-qa-localizacion psql -U qa -d organigrama_qa -v ON_ERROR_STOP=1 -q -f /tmp/qa.sql
# La marca QA es un ajuste de la base (ALTER DATABASE), no viaja en el volcado:
docker cp ../directory-export/00_marcar_base_qa.sql organigrama-qa-localizacion:/tmp/00.sql
docker exec organigrama-qa-localizacion psql -U qa -d organigrama_qa -v ON_ERROR_STOP=1 -f /tmp/00.sql
for f in ../vacancies/08_requisiciones_sinteticas.sql ../vacancies/09_requisiciones_por_escuela.sql 10_equipo_grande_localizacion.sql; do
  docker cp $f organigrama-qa-localizacion:/tmp/seed.sql
  docker exec organigrama-qa-localizacion psql -U qa -d organigrama_qa -v ON_ERROR_STOP=1 -f /tmp/seed.sql
done
```

## Casos que cubre el árbol sintético

| Caso | Persona | Qué debe pasar |
|---|---|---|
| Nodo visible / raíz | 1144, 900100 | encuadre y anillo en el mapa principal |
| Rama contraída o no cargada (hub de la fila) | 900101, 900145 | se abre el hub de 900100 y se resalta la mini tarjeta |
| Más de dos niveles | 900103, 900147, 900125 | página de equipo del jefe con «Volver» por la jerarquía |
| Varias posiciones | 900120 (900101 / 900102), 900159 (900140 / 900146) | selector de posiciones |
| Hijo por posición | 900123 | ruta con la posición del jefe |
| Equipo de más de 15 (lista) | 900201–900218 bajo 900140 | lista virtualizada desplazada hasta la persona |
| Persona inactiva | 900107 | aviso «sin posición», la ficha sigue abierta |
| Vacantes de Orbit | 900155, 900165 | revelación sin mover el bloque de vacantes |
