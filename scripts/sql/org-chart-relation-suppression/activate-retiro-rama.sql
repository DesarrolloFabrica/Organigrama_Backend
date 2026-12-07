-- PUBLICA (DRAFT → ACTIVE) un lote de supresiones cuyo propósito es RETIRAR
-- ramas completas del mapa vigente (p. ej. una coordinación entera).
-- Cambia lo que ven TODOS los usuarios: requiere aprobación explícita.
--
--   psql ... -v ON_ERROR_STOP=1 \
--     -v batch=retiro-proyeccion-social-desarrollo-profesional-2026-12 \
--     -v actor=1229 \
--     -v accept_hidden_roots=1193,1352 \
--     -v expected_hidden=<n> \
--     -f scripts/sql/org-chart-relation-suppression/activate-retiro-rama.sql
--
-- Diferencia con activate.sql: aquel exige que nadie salga del mapa; este
-- exige lo contrario de forma controlada:
--   - `accept_hidden_roots`: cabezas de rama que se acepta retirar. Debe
--     coincidir EXACTAMENTE con los hijos de las aristas del lote.
--   - `expected_hidden`: número de personas ACTIVAS que dejan de alcanzarse
--     desde la raíz (cabezas incluidas). Se obtiene antes con el ensayo en
--     modo lectura; si no coincide, no se publica nada.
-- Verifica además que:
--   - cada cabeza deja de alcanzarse desde la raíz;
--   - nadie fuera de esas ramas deja de alcanzarse;
--   - las aristas del lote ya no se publican.
-- Registra en `accepted_unplaced_person_ids` a todas las personas retiradas.
--
-- «Alcanzable» = desde la raíz 1144 por las aristas publicadas y los hijos por
-- posición (misma regla que OrgChartHiddenBranchService).
--
-- Atómico: si algo falla, no se publica nada. No toca core, Planta ni
-- org_visual_relation. Revertir con retire.sql (mismo lote).

BEGIN;

SELECT set_config('organigrama.suppression_batch', :'batch', true),
       set_config('organigrama.suppression_actor', :'actor', true),
       set_config('organigrama.suppression_accept_roots', :'accept_hidden_roots', true),
       set_config('organigrama.suppression_expected_hidden', :'expected_hidden', true);

DO $$
DECLARE
  v_root     CONSTANT BIGINT := 1144;
  v_batch    TEXT   := current_setting('organigrama.suppression_batch');
  v_actor    BIGINT := current_setting('organigrama.suppression_actor')::BIGINT;
  v_expected INT    := NULLIF(BTRIM(current_setting('organigrama.suppression_expected_hidden')), '')::INT;
  v_accepted BIGINT[] := COALESCE(
    (SELECT ARRAY_AGG(DISTINCT BTRIM(x)::BIGINT ORDER BY BTRIM(x)::BIGINT)
       FROM unnest(string_to_array(current_setting('organigrama.suppression_accept_roots'), ',')) AS x
      WHERE BTRIM(x) <> ''),
    ARRAY[]::BIGINT[]);
  v_version  BIGINT;
  v_overlays BIGINT[];
  v_roots    BIGINT[];
  v_bad      INT;
  v_done     INT;
  v_lost     BIGINT[];
  v_names    TEXT;
BEGIN
  IF v_expected IS NULL THEN
    RAISE EXCEPTION 'activate-retiro-rama: indique -v expected_hidden=<n> (ensayo previo).';
  END IF;

  SELECT id INTO v_version FROM organigrama.org_chart_version
  WHERE is_active AND scope_type = 'GLOBAL' ORDER BY id LIMIT 1;

  SELECT COALESCE(ARRAY_AGG(id ORDER BY id), ARRAY[]::BIGINT[]) INTO v_overlays
  FROM organigrama.org_chart_version
  WHERE is_active AND scope_type = 'COORDINATION';

  SELECT COALESCE(ARRAY_AGG(DISTINCT child_person_id ORDER BY child_person_id), ARRAY[]::BIGINT[])
  INTO v_roots
  FROM organigrama.org_chart_relation_suppression
  WHERE batch_code = v_batch AND status = 'DRAFT';

  IF cardinality(v_roots) = 0 THEN
    RAISE EXCEPTION 'activate-retiro-rama: el lote % no tiene supresiones DRAFT.', v_batch;
  END IF;

  IF v_roots <> v_accepted THEN
    RAISE EXCEPTION 'activate-retiro-rama: las cabezas del lote son [%] y se aceptaron [%].',
      array_to_string(v_roots, ','), array_to_string(v_accepted, ',');
  END IF;

  SELECT COUNT(*) INTO v_bad
  FROM organigrama.org_chart_relation_suppression
  WHERE batch_code = v_batch AND status = 'DRAFT' AND global_version_id <> v_version;
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'activate-retiro-rama: % supresión(es) del lote no pertenecen a la versión vigente %.', v_bad, v_version;
  END IF;

  -- Identidad: cada arista sigue siendo la registrada y hoy se publica.
  SELECT COUNT(*) INTO v_bad
  FROM organigrama.org_chart_relation_suppression s
  WHERE s.batch_code = v_batch AND s.status = 'DRAFT'
    AND NOT EXISTS (
      SELECT 1 FROM organigrama.org_chart_effective_relations_published(v_version, v_overlays) r
      WHERE r.id = s.relation_id
        AND r.parent_person_id = s.parent_person_id
        AND r.child_person_id = s.child_person_id
    );
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'activate-retiro-rama: % supresión(es) apuntan a una arista que no se publica o cambió.', v_bad;
  END IF;

  -- Alcance y subárbol ANTES de publicar.
  CREATE TEMP TABLE _reach_before ON COMMIT DROP AS
  WITH RECURSIVE e AS (
    SELECT * FROM organigrama.org_chart_effective_relations_published(v_version, v_overlays)
  ), edges AS (
    SELECT parent_person_id AS p, child_person_id AS c FROM e WHERE parent_person_id <> child_person_id
    UNION ALL
    SELECT e.child_person_id, pc.child_person_id
    FROM organigrama.org_visual_relation_position_child pc
    JOIN e ON e.id = pc.parent_relation_id
    WHERE pc.is_active AND pc.child_person_id <> e.child_person_id
  ), reach AS (
    SELECT v_root AS person_id
    UNION
    SELECT ed.c FROM reach r JOIN edges ed ON ed.p = r.person_id
  )
  SELECT person_id FROM reach;

  CREATE TEMP TABLE _subtree ON COMMIT DROP AS
  WITH RECURSIVE e AS (
    SELECT * FROM organigrama.org_chart_effective_relations_published(v_version, v_overlays)
  ), edges AS (
    SELECT parent_person_id AS p, child_person_id AS c FROM e WHERE parent_person_id <> child_person_id
    UNION ALL
    SELECT e.child_person_id, pc.child_person_id
    FROM organigrama.org_visual_relation_position_child pc
    JOIN e ON e.id = pc.parent_relation_id
    WHERE pc.is_active AND pc.child_person_id <> e.child_person_id
  ), sub AS (
    SELECT unnest(v_roots) AS person_id
    UNION
    SELECT ed.c FROM sub s JOIN edges ed ON ed.p = s.person_id
  )
  SELECT person_id FROM sub;

  UPDATE organigrama.org_chart_relation_suppression
  SET status = 'ACTIVE', activated_at = NOW(), activated_by_person_id = v_actor
  WHERE batch_code = v_batch AND status = 'DRAFT';
  GET DIAGNOSTICS v_done = ROW_COUNT;

  -- Verificación 1: las aristas del lote ya no se publican.
  SELECT COUNT(*) INTO v_bad
  FROM organigrama.org_chart_relation_suppression s
  WHERE s.batch_code = v_batch AND s.status = 'ACTIVE'
    AND EXISTS (
      SELECT 1 FROM organigrama.org_chart_effective_relations_published(v_version, v_overlays) r
      WHERE r.id = s.relation_id
    );
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'activate-retiro-rama: % arista(s) siguen publicadas. Se revierte.', v_bad;
  END IF;

  -- Alcance DESPUÉS de publicar.
  CREATE TEMP TABLE _reach_after ON COMMIT DROP AS
  WITH RECURSIVE e AS (
    SELECT * FROM organigrama.org_chart_effective_relations_published(v_version, v_overlays)
  ), edges AS (
    SELECT parent_person_id AS p, child_person_id AS c FROM e WHERE parent_person_id <> child_person_id
    UNION ALL
    SELECT e.child_person_id, pc.child_person_id
    FROM organigrama.org_visual_relation_position_child pc
    JOIN e ON e.id = pc.parent_relation_id
    WHERE pc.is_active AND pc.child_person_id <> e.child_person_id
  ), reach AS (
    SELECT v_root AS person_id
    UNION
    SELECT ed.c FROM reach r JOIN edges ed ON ed.p = r.person_id
  )
  SELECT person_id FROM reach;

  -- Verificación 2: cada cabeza deja de alcanzarse desde la raíz.
  SELECT string_agg(x::text, ',') INTO v_names
  FROM unnest(v_roots) AS x
  WHERE x IN (SELECT person_id FROM _reach_after);
  IF v_names IS NOT NULL THEN
    RAISE EXCEPTION 'activate-retiro-rama: [%] siguen en el mapa por otra arista (Planta, excepción u otra versión). Se revierte.', v_names;
  END IF;

  -- Verificación 3: nadie fuera de las ramas retiradas sale del mapa.
  SELECT string_agg(DISTINCT p.full_name || ' (' || b.person_id || ')', ', '), COUNT(*)
  INTO v_names, v_bad
  FROM _reach_before b
  INNER JOIN core.person p ON p.id = b.person_id AND p.is_active
  WHERE b.person_id NOT IN (SELECT person_id FROM _reach_after)
    AND b.person_id NOT IN (SELECT person_id FROM _subtree);
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'activate-retiro-rama: saldrían del mapa personas ajenas a las ramas retiradas: %. Se revierte.', v_names;
  END IF;

  -- Personas activas retiradas y comprobación del número esperado.
  SELECT COALESCE(ARRAY_AGG(b.person_id ORDER BY b.person_id), ARRAY[]::BIGINT[])
  INTO v_lost
  FROM _reach_before b
  INNER JOIN core.person p ON p.id = b.person_id AND p.is_active
  WHERE b.person_id NOT IN (SELECT person_id FROM _reach_after);

  IF cardinality(v_lost) <> v_expected THEN
    RAISE EXCEPTION 'activate-retiro-rama: saldrían % persona(s) activas y se esperaban %. Se revierte.',
      cardinality(v_lost), v_expected;
  END IF;

  UPDATE organigrama.org_chart_relation_suppression
  SET accepted_unplaced_person_ids = v_lost
  WHERE batch_code = v_batch AND status = 'ACTIVE';

  RAISE NOTICE 'activate-retiro-rama: lote % publicado en versión % (% supresión(es)); ramas [%] retiradas, % persona(s) activas fuera del mapa.',
    v_batch, v_version, v_done, array_to_string(v_roots, ','), cardinality(v_lost);
END $$;

COMMIT;
