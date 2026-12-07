-- QA — equivalente sintético de la migración 043: lote DRAFT que retira
-- las coordinaciones de Prácticas (900175) y Proyección Social (900181),
-- que cuelgan de la Directora QA (900100). Mismo lote que en producción
-- para ejercitar los mismos scripts de activación y retirada.
--
-- Solo en una base marcada como QA (organigrama.environment = 'qa').
-- Requiere la 039 aplicada. Idempotente.

BEGIN;

DO $$
DECLARE
  v_batch    CONSTANT TEXT := 'retiro-proyeccion-social-desarrollo-profesional-2026-12';
  v_parent   CONSTANT BIGINT := 900100;
  v_version  BIGINT;
  v_overlays BIGINT[];
  v_relation BIGINT;
  r          RECORD;
BEGIN
  IF current_setting('organigrama.environment', true) IS DISTINCT FROM 'qa' THEN
    RAISE EXCEPTION 'QA: esta base no está marcada como QA; no se ejecuta.';
  END IF;

  SELECT id INTO v_version FROM organigrama.org_chart_version
  WHERE is_active AND scope_type = 'GLOBAL' ORDER BY id LIMIT 1;
  SELECT COALESCE(ARRAY_AGG(id ORDER BY id), ARRAY[]::BIGINT[]) INTO v_overlays
  FROM organigrama.org_chart_version WHERE is_active AND scope_type = 'COORDINATION';

  FOR r IN SELECT * FROM (VALUES (900175::BIGINT), (900181::BIGINT)) AS t(person_id) LOOP
    SELECT p.id INTO v_relation
    FROM organigrama.org_chart_effective_relations_published(v_version, v_overlays) p
    INNER JOIN organigrama.org_visual_relation vr ON vr.id = p.id
    WHERE p.parent_person_id = v_parent AND p.child_person_id = r.person_id AND p.id > 0;
    IF v_relation IS NULL THEN
      RAISE EXCEPTION 'QA: no se publica una arista real % → %.', v_parent, r.person_id;
    END IF;

    INSERT INTO organigrama.org_chart_relation_suppression (
      global_version_id, relation_id, parent_person_id, child_person_id,
      status, batch_code, reason, created_by_person_id
    )
    SELECT v_version, v_relation, v_parent, r.person_id, 'DRAFT', v_batch,
           'QA sintético: retiro de coordinación.', 900199
    WHERE NOT EXISTS (
      SELECT 1 FROM organigrama.org_chart_relation_suppression s
      WHERE s.global_version_id = v_version AND s.relation_id = v_relation
        AND s.status IN ('DRAFT', 'ACTIVE')
    );
  END LOOP;
END $$;

COMMIT;
