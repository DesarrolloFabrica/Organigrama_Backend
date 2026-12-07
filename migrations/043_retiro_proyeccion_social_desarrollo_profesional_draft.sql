-- Retiro de dos coordinaciones de la versión vigente del organigrama:
--   - Proyección Social      (Liliana Villamizar Pérez, person_id 1193)
--   - Desarrollo Profesional (Alberto Mario Valencia Zableh, person_id 1352)
-- Ambas cuelgan de la Coordinación General (Raúl Valencia Cifuentes, 1082).
--
-- Mecanismo: supresiones de arista (migración 039) sobre la versión global
-- vigente, una por cada arista 1082 → coordinador. Con el lote ACTIVE, la
-- rama completa de cada coordinación deja de colgar de la raíz y no se pinta;
-- el backend (OrgChartHiddenBranchService) la excluye además del directorio
-- de los exportadores, del buscador de personas y de los perfiles MC1.
--
-- Esta migración SOLO crea el lote en DRAFT: no cambia nada visible.
-- Publicar exige, con aprobación explícita y DESPUÉS de la 042 (foto
-- histórica con las coordinaciones):
--   scripts/sql/org-chart-relation-suppression/activate-retiro-rama.sql
-- Revertir: scripts/sql/org-chart-relation-suppression/retire.sql (mismo lote).
--
-- No borra ni modifica org_visual_relation, Core ni Planta. Idempotente.
-- Requiere 039.
--
-- Recomendado:
--   psql ... -v ON_ERROR_STOP=1 -f migrations/043_retiro_proyeccion_social_desarrollo_profesional_draft.sql

BEGIN;

DO $$
DECLARE
  v_batch    CONSTANT TEXT   := 'retiro-proyeccion-social-desarrollo-profesional-2026-12';
  v_actor    CONSTANT BIGINT := 1229;
  v_parent   CONSTANT BIGINT := 1082;
  v_version  BIGINT;
  v_overlays BIGINT[];
  v_relation BIGINT;
  v_created  INT := 0;
  v_n        INT;
  r          RECORD;
BEGIN
  IF to_regclass('organigrama.org_chart_relation_suppression') IS NULL THEN
    RAISE EXCEPTION '043: falta organigrama.org_chart_relation_suppression (migración 039).';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM core.person WHERE id = v_parent
                  AND full_name ILIKE '%RAUL%VALENCIA%') THEN
    RAISE EXCEPTION '043: person_id % no es RAUL VALENCIA CIFUENTES.', v_parent;
  END IF;

  SELECT id INTO v_version
  FROM organigrama.org_chart_version
  WHERE is_active = true AND scope_type = 'GLOBAL'
  ORDER BY id
  LIMIT 1;
  IF v_version IS NULL THEN
    RAISE EXCEPTION '043: no hay versión global activa.';
  END IF;

  SELECT COALESCE(ARRAY_AGG(id ORDER BY id), ARRAY[]::BIGINT[]) INTO v_overlays
  FROM organigrama.org_chart_version
  WHERE is_active = true AND scope_type = 'COORDINATION';

  FOR r IN
    SELECT * FROM (VALUES
      (1193::BIGINT, '%LILIANA%VILLAMIZAR%'::TEXT, 'Proyección Social'::TEXT),
      (1352::BIGINT, '%ALBERTO%VALENCIA%ZABLEH%'::TEXT, 'Desarrollo Profesional'::TEXT)
    ) AS t(person_id, name_pattern, label)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM core.person WHERE id = r.person_id
                    AND full_name ILIKE r.name_pattern) THEN
      RAISE EXCEPTION '043: person_id % no corresponde a la cabeza de %.', r.person_id, r.label;
    END IF;

    -- La arista debe ser real (de la versión vigente) y publicarse hoy: una
    -- arista sintética de Planta o de una excepción no se puede suprimir.
    SELECT p.id INTO v_relation
    FROM organigrama.org_chart_effective_relations_published(v_version, v_overlays) p
    INNER JOIN organigrama.org_visual_relation vr ON vr.id = p.id
    WHERE p.parent_person_id = v_parent
      AND p.child_person_id = r.person_id
      AND p.id > 0;

    IF v_relation IS NULL THEN
      RAISE EXCEPTION '043: no se publica una arista real % → % (%) en la versión %.',
        v_parent, r.person_id, r.label, v_version;
    END IF;

    -- Si Orbit le diera otro jefe a la cabeza, su arista sintética no se
    -- suprimiría: se detiene para decidir antes de publicar.
    IF EXISTS (SELECT 1 FROM core.planta_org_override o
                WHERE o.person_id = r.person_id) THEN
      RAISE EXCEPTION '043: % (%) tiene override de Planta; la supresión no bastaría.',
        r.label, r.person_id;
    END IF;

    INSERT INTO organigrama.org_chart_relation_suppression (
      global_version_id, relation_id, parent_person_id, child_person_id,
      status, batch_code, reason, created_by_person_id
    )
    SELECT v_version, v_relation, v_parent, r.person_id,
           'DRAFT', v_batch,
           'Se retira la coordinación de ' || r.label
             || ' de la versión oficial del organigrama. Queda consultable en la versión '
             || 'histórica historico-diciembre-2026 (solo versionamiento).',
           v_actor
    WHERE NOT EXISTS (
      SELECT 1 FROM organigrama.org_chart_relation_suppression s
      WHERE s.global_version_id = v_version
        AND s.relation_id = v_relation
        AND s.status IN ('DRAFT', 'ACTIVE')
    );
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_created := v_created + v_n;
  END LOOP;

  RAISE NOTICE '043: versión global % — % supresión(es) DRAFT creadas en el lote %.',
    v_version, v_created, v_batch;
END $$;

COMMIT;
