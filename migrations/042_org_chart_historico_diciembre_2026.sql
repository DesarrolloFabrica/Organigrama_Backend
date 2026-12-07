-- Versión histórica «tal como se ve hoy» del organigrama vigente, antes de
-- retirar las coordinaciones de Proyección Social y Desarrollo Profesional
-- (migración 043).
--
-- Qué hace:
--   Crea la versión GLOBAL `historico-diciembre-2026`, INACTIVA y BLOQUEADA,
--   y MATERIALIZA en ella el grafo PUBLICADO de la versión vigente:
--     versión global + overlays de coordinación activos + Planta (Orbit)
--     + excepciones jerárquicas ACTIVE − supresiones ACTIVE.
--   Es una foto congelada: las versiones no vigentes se leen sin Planta ni
--   excepciones, así que copiar las aristas crudas de la versión vigente NO
--   se vería igual al mapa de hoy. Aquí cada arista publicada (también las
--   sintéticas de Planta y de excepciones, id < 0) pasa a ser una arista real
--   de la nueva versión.
--   Copia además, mapeados a las aristas nuevas:
--     - overrides de cargo por persona de la vigente (y de sus overlays,
--       que ganan);
--     - overrides por arista ACTIVOS de las aristas publicadas reales;
--     - hijos por posición ACTIVOS de las aristas publicadas reales.
--   Los datos de cada persona (nombre, cargo base, activa/inactiva) siguen
--   saliendo de Core en vivo, como en cualquier versión.
--
-- Quién la ve: solo las cuentas con versionamiento (allowlist en código,
-- hoy `desarrollofabrica@cun.edu.co`), en el selector como «(histórico)».
-- Los demás usuarios y los exportadores leen siempre la versión vigente.
--
-- No modifica la versión vigente, Core, Planta ni ninguna otra versión.
-- Debe ejecutarse ANTES de activar el lote de la 043: si el retiro ya está
-- ACTIVE, se detiene (la foto ya no tendría las coordinaciones).
--
-- Idempotente: si la versión ya existe, no hace nada.
-- Requiere 037/039 (función org_chart_effective_relations_published).
--
-- Recomendado:
--   psql ... -v ON_ERROR_STOP=1 -f migrations/042_org_chart_historico_diciembre_2026.sql

BEGIN;

DO $$
DECLARE
  v_code      CONSTANT TEXT   := 'historico-diciembre-2026';
  v_retiro    CONSTANT TEXT   := 'retiro-proyeccion-social-desarrollo-profesional-2026-12';
  v_actor     CONSTANT BIGINT := 1229;
  v_source    BIGINT;
  v_overlays  BIGINT[];
  v_new       BIGINT;
  v_edges     INT;
  v_pairs     INT;
  v_person_ov INT;
  v_rel_ov    INT;
  v_pos       INT;
  v_diff      INT;
BEGIN
  IF EXISTS (SELECT 1 FROM organigrama.org_chart_version WHERE code = v_code) THEN
    RAISE NOTICE '042: la versión % ya existe; no se repite.', v_code;
    RETURN;
  END IF;

  IF to_regprocedure('organigrama.org_chart_effective_relations_published(bigint,bigint[])') IS NULL THEN
    RAISE EXCEPTION '042: falta organigrama.org_chart_effective_relations_published (migraciones 037/039).';
  END IF;

  SELECT id INTO v_source
  FROM organigrama.org_chart_version
  WHERE is_active = true AND scope_type = 'GLOBAL'
  ORDER BY id
  LIMIT 1;
  IF v_source IS NULL THEN
    RAISE EXCEPTION '042: no hay versión global activa.';
  END IF;

  SELECT COALESCE(ARRAY_AGG(id ORDER BY id), ARRAY[]::BIGINT[]) INTO v_overlays
  FROM organigrama.org_chart_version
  WHERE is_active = true AND scope_type = 'COORDINATION';

  IF to_regclass('organigrama.org_chart_relation_suppression') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM organigrama.org_chart_relation_suppression
       WHERE batch_code = v_retiro AND status = 'ACTIVE'
     ) THEN
    RAISE EXCEPTION '042: el lote % ya está ACTIVE; la foto ya no tendría las coordinaciones. Retírelo antes o no ejecute esta migración.', v_retiro;
  END IF;

  -- ─── Grafo publicado de hoy ───────────────────────────────────────────────
  -- Un par padre-hijo por arista; si se repitiera, gana la arista real.
  CREATE TEMP TABLE _hist_src ON COMMIT DROP AS
  SELECT DISTINCT ON (p.parent_person_id, p.child_person_id)
    p.id AS source_relation_id,
    p.parent_person_id,
    p.child_person_id,
    p.relation_type,
    p.visual_level
  FROM organigrama.org_chart_effective_relations_published(v_source, v_overlays) p
  WHERE p.is_active = true
  ORDER BY p.parent_person_id, p.child_person_id, (p.id > 0) DESC, p.id;

  -- ─── Versión ──────────────────────────────────────────────────────────────
  INSERT INTO organigrama.org_chart_version (
    code, name, description, period_label,
    is_active, is_locked, created_by_person_id,
    scope_type, scope_code, scope_label, scope_root_person_id
  )
  VALUES (
    v_code,
    'Histórico diciembre 2026',
    'Foto congelada del organigrama vigente del 7-dic-2026, con Proyección Social y '
      || 'Desarrollo Profesional, antes de retirarlas de la versión oficial. Incluye '
      || 'Planta (Orbit), excepciones y supresiones de ese momento. No es la oficial: '
      || 'solo para consulta y comparación.',
    'Diciembre 2026',
    false,
    true,
    v_actor,
    'GLOBAL', NULL, NULL, NULL
  )
  RETURNING id INTO v_new;

  -- ─── Aristas ──────────────────────────────────────────────────────────────
  INSERT INTO organigrama.org_visual_relation (
    version_id, parent_person_id, child_person_id,
    relation_type, visual_level, is_active, created_at, updated_at
  )
  SELECT v_new, s.parent_person_id, s.child_person_id,
         COALESCE(s.relation_type, 'DIRECT_REPORT'), s.visual_level, true, NOW(), NOW()
  FROM _hist_src s;
  GET DIAGNOSTICS v_edges = ROW_COUNT;

  -- Arista publicada real → arista nueva.
  CREATE TEMP TABLE _hist_map ON COMMIT DROP AS
  SELECT s.source_relation_id, r.id AS new_relation_id
  FROM _hist_src s
  INNER JOIN organigrama.org_visual_relation r
    ON r.version_id = v_new
   AND r.parent_person_id = s.parent_person_id
   AND r.child_person_id = s.child_person_id
  WHERE s.source_relation_id > 0;

  -- ─── Overrides de cargo por persona (overlay > global) ────────────────────
  INSERT INTO organigrama.org_chart_person_override (
    version_id, person_id, role_id_override, created_by_person_id
  )
  SELECT DISTINCT ON (o.person_id)
    v_new, o.person_id, o.role_id_override, v_actor
  FROM organigrama.org_chart_person_override o
  WHERE o.version_id = v_source
     OR o.version_id = ANY(v_overlays)
  ORDER BY o.person_id, (o.version_id = v_source) ASC, o.id DESC;
  GET DIAGNOSTICS v_person_ov = ROW_COUNT;

  -- ─── Overrides por arista (solo activos, de aristas publicadas reales) ────
  INSERT INTO organigrama.org_visual_relation_override (
    version_id, relation_id, role_id_override,
    assignment_status, assignment_label, is_active
  )
  SELECT DISTINCT ON (m.new_relation_id)
    v_new, m.new_relation_id, o.role_id_override,
    o.assignment_status, o.assignment_label, true
  FROM organigrama.org_visual_relation_override o
  INNER JOIN _hist_map m ON m.source_relation_id = o.relation_id
  WHERE o.is_active = true
    AND (o.version_id = v_source OR o.version_id = ANY(v_overlays))
  ORDER BY m.new_relation_id, (o.version_id = v_source) ASC, o.id DESC;
  GET DIAGNOSTICS v_rel_ov = ROW_COUNT;

  -- ─── Hijos por posición (activos, de aristas publicadas reales) ──────────
  INSERT INTO organigrama.org_visual_relation_position_child (
    version_id, parent_relation_id, child_person_id,
    relation_type, visual_level, is_active, created_at, updated_at
  )
  SELECT DISTINCT ON (m.new_relation_id, pc.child_person_id)
    v_new, m.new_relation_id, pc.child_person_id,
    pc.relation_type, pc.visual_level, true, NOW(), NOW()
  FROM organigrama.org_visual_relation_position_child pc
  INNER JOIN _hist_map m ON m.source_relation_id = pc.parent_relation_id
  WHERE pc.is_active = true
  ORDER BY m.new_relation_id, pc.child_person_id, pc.id;
  GET DIAGNOSTICS v_pos = ROW_COUNT;

  -- ─── Verificación: mismas aristas que el mapa publicado ───────────────────
  SELECT COUNT(*) INTO v_pairs
  FROM (
    SELECT DISTINCT parent_person_id, child_person_id
    FROM organigrama.org_chart_effective_relations_published(v_source, v_overlays)
    WHERE is_active = true
  ) x;

  SELECT COUNT(*) INTO v_diff
  FROM (
    (SELECT parent_person_id, child_person_id
       FROM organigrama.org_chart_effective_relations_published(v_source, v_overlays)
      WHERE is_active = true
     EXCEPT
     SELECT parent_person_id, child_person_id
       FROM organigrama.org_visual_relation
      WHERE version_id = v_new AND is_active = true)
    UNION ALL
    (SELECT parent_person_id, child_person_id
       FROM organigrama.org_visual_relation
      WHERE version_id = v_new AND is_active = true
     EXCEPT
     SELECT parent_person_id, child_person_id
       FROM organigrama.org_chart_effective_relations_published(v_source, v_overlays)
      WHERE is_active = true)
  ) d;

  IF v_diff <> 0 OR v_pairs <> v_edges THEN
    RAISE EXCEPTION '042: la foto no coincide con el mapa publicado (diferencias=%, publicadas=%, copiadas=%). Se revierte.',
      v_diff, v_pairs, v_edges;
  END IF;

  RAISE NOTICE '042: versión % (id %) creada desde la vigente % (overlays %): % aristas, % overrides por persona, % por arista, % hijos por posición.',
    v_code, v_new, v_source, v_overlays, v_edges, v_person_ov, v_rel_ov, v_pos;
END $$;

COMMIT;

-- ─── Comprobación posterior ─────────────────────────────────────────────────
-- SELECT id, code, name, is_active, is_locked, scope_type
-- FROM organigrama.org_chart_version ORDER BY id;
-- Esperado: historico-diciembre-2026  is_active=f  is_locked=t  GLOBAL
