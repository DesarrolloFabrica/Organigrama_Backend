import { effectiveRelationsCte } from './org-chart-effective-relation.sql';

/**
 * Personas que quedan FUERA del mapa publicado por una supresión de arista
 * ACTIVE (migración 039): las del subárbol del hijo de cada arista suprimida
 * que ya no se alcanzan desde la raíz.
 *
 * Caso de uso: retirar una coordinación entera de la versión vigente
 * (p. ej. 1082 → 1193). El árbol deja de pintarla por sí solo, porque su rama
 * no cuelga de la raíz; este conjunto permite que las lecturas que NO recorren
 * el árbol (directorio de los exportadores, buscador de personas, perfiles
 * MC1) la oculten también.
 *
 * Reglas:
 * - Aristas = las del grafo publicado (mismo `effective` que el mapa) más los
 *   hijos por posición, sin autoaristas.
 * - `reach`: alcanzables desde la raíz. Se ignora `is_active` a propósito (es
 *   una cota conservadora: nunca oculta a alguien que el mapa sí podría
 *   pintar, y respeta la regla del directorio para quien cuelga de un jefe
 *   inactivo).
 * - `cut`: hijo de cada supresión ACTIVE de esta versión global y todo lo que
 *   cuelga de él.
 * - Ocultas = `cut` − `reach`. Una persona del subárbol retirado que además
 *   tiene jefe en otra rama visible NO se oculta: sigue en el mapa.
 *
 * Sin supresiones ACTIVE devuelve vacío. Solo tiene sentido con la capa
 * publicada (versión global vigente): el llamador lo comprueba.
 *
 * Parámetros: `$1` = versión global, `$2` = overlays (solo si los hay; ver
 * `withOverlayQueryParams`). La raíz va inline: es una constante numérica.
 */
export function hiddenBranchPersonIdsSql(rootPersonId: string): {
  sql: string;
  overlayIds: string[];
} {
  if (!/^\d+$/.test(rootPersonId)) {
    throw new Error(`raíz del organigrama no numérica: ${rootPersonId}`);
  }
  const cte = effectiveRelationsCte('$1', '$2');
  const sql = `
WITH RECURSIVE ${cte.sql},
edges AS (
  SELECT e.parent_person_id AS parent_id, e.child_person_id AS child_id
  FROM effective e
  WHERE e.parent_person_id <> e.child_person_id
  UNION ALL
  SELECT e.child_person_id, pc.child_person_id
  FROM organigrama.org_visual_relation_position_child pc
  INNER JOIN effective e ON e.id = pc.parent_relation_id
  WHERE pc.is_active = true
    AND pc.child_person_id <> e.child_person_id
),
reach AS (
  SELECT ${rootPersonId}::bigint AS person_id
  UNION
  SELECT ed.child_id
  FROM reach r
  INNER JOIN edges ed ON ed.parent_id = r.person_id
),
cut AS (
  SELECT s.child_person_id AS person_id
  FROM organigrama.org_chart_relation_suppression s
  WHERE s.status = 'ACTIVE'
    AND s.global_version_id = $1::bigint
  UNION
  SELECT ed.child_id
  FROM cut c
  INNER JOIN edges ed ON ed.parent_id = c.person_id
)
SELECT c.person_id::text AS person_id
FROM cut c
WHERE NOT EXISTS (SELECT 1 FROM reach r WHERE r.person_id = c.person_id)
ORDER BY c.person_id`;
  return { sql, overlayIds: cte.overlayIds };
}
