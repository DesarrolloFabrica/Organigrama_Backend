-- QA de «localizar persona en el árbol» (buscador de skills, fase 1).
-- Datos 100 % SINTÉTICOS, solo para una base QA desechable.
--
-- Agrega un equipo de más de 15 personas bajo 900140 (Supervisor B2B QA) para
-- cubrir la página de lista virtualizada (/org/team/900140): 18 auxiliares
-- ficticios 900201–900218 más los 3 colaboradores que ya tenía.
--
-- Requisitos: base marcada QA (00) con el seed 01 aplicado.

BEGIN;

DO $$
BEGIN
  IF coalesce(current_setting('organigrama.environment', true), '') <> 'qa' THEN
    RAISE EXCEPTION 'La base no está marcada como QA: este seed no corre aquí.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM core.person
     WHERE coalesce(edu_email, '') NOT LIKE 'qa_sintetico_%@cun.edu.co'
       AND NOT (id = 900199 AND edu_email = 'desarrollofabrica@cun.edu.co')
  ) THEN
    RAISE EXCEPTION 'core.person contiene datos no sintéticos: este seed solo corre en una base QA desechable.';
  END IF;
END $$;

INSERT INTO core.person (
  id, area_id, role_id, full_name, edu_email, email, type_document, document,
  phone, is_active, created_at, updated_at
)
SELECT 900200 + n, 9003, 9113,
       'Auxiliar B2B QA Lista ' || lpad(n::text, 2, '0'),
       'qa_sintetico_lista' || n || '@cun.edu.co',
       'personal.qa' || (200 + n) || '@example.test',
       'CC', '90000002' || lpad(n::text, 2, '0'), '30000002' || lpad(n::text, 2, '0'),
       true, now(), now()
  FROM generate_series(1, 18) AS n
ON CONFLICT (id) DO NOTHING;

INSERT INTO organigrama.org_visual_relation (
  parent_person_id, child_person_id, relation_type, visual_level, is_active,
  created_at, updated_at, version_id
)
SELECT 900140, 900200 + n, 'DIRECT', 3, true, now(), now(), 9201
  FROM generate_series(1, 18) AS n
 WHERE NOT EXISTS (
   SELECT 1 FROM organigrama.org_visual_relation r
    WHERE r.parent_person_id = 900140 AND r.child_person_id = 900200 + n
 );

COMMIT;
