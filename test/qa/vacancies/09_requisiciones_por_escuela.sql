-- QA — requisiciones de Orbit ubicadas en el nodo de su escuela.
--
-- Requiere 00, 01, 07 (kit `test/qa/directory-export`) y 08. Se niega a correr
-- si la base no está marcada como QA o si core.person tiene personas no
-- sintéticas. Idempotente (escuelas 9521–9525, programas 9531–9533,
-- personas 900174 y 900177, requisiciones 9911–9914).
--
-- Forma (dentro de OPERACION ACADEMICA, cabeza 900165, área 9010):
--   900166 Escuela Ingenierías QA (escuela 9521) ─ 900167, 900168 (9521), 900169
--   900170 Escuela Bellas Artes QA (escuela 9522) ─ 900171 (9522),
--          900172 (escuela 9521: más abajo que 900166, no compite)
--   900174 Escuela Transversales QA (escuela 9523), SIN equipo
--   900177 Escuela Transformación Empresarial QA (escuela 9524), SIN equipo ni
--          requisiciones
--   Escuela 9525 (Negocios QA) sin ningún nodo.
--
-- Requisiciones (requisition_sent):
--   9911 APRENDIZ QA, solo programa 9531 (Ingeniería de Sistemas QA → 9521) → 900166
--   9912 ANALISTA ACADEMICA BE QA, escuela 9523, programa Idiomas QA     → 900174
--   9913 DOCENTE QA DISEÑO, escuela 9522, 3 plazas                       → 900170
--   9914 COORDINADOR QA NEGOCIOS, escuela 9525 sin nodo                  → sin ubicar
--   9904, 9909, 9910 (del seed 08, solo área)                           → 900165
--
-- Resultado esperado (X requisiciones · Y plazas):
--   OPERACION ACADEMICA 900165: rama 7 · 9 (directas 3 · 3, sin ubicar 1 · 1)
--   900166: 1 · 1   900170: 1 · 3   900174: 1 · 1   900177: 0 · 0 (bloque visible)
--   900167 (docente bajo 900166): bloque omitido
--   Raíz 1144: 13 · 21   Directora 900100: 11 · 16

BEGIN;

DO $$
BEGIN
  IF current_setting('organigrama.environment', true) IS DISTINCT FROM 'qa' THEN
    RAISE EXCEPTION 'La base no está marcada como QA (organigrama.environment=qa).';
  END IF;
  IF EXISTS (
    SELECT 1 FROM core.person
     WHERE coalesce(edu_email, '') NOT LIKE 'qa_sintetico_%@cun.edu.co'
       AND NOT (id = 900199 AND edu_email = 'desarrollofabrica@cun.edu.co')
  ) THEN
    RAISE EXCEPTION 'core.person contiene datos no sintéticos: este seed solo corre en una base QA desechable.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vacancies.vacancy WHERE id = 9904) THEN
    RAISE EXCEPTION 'Falta el seed 08 (requisiciones sintéticas).';
  END IF;
END $$;

INSERT INTO core.school (id, area_id, code, name, is_active, created_at, updated_at) VALUES
  (9521, 9010, 'QA_ESC_ING', 'Escuela QA Ingenierías', true, now(), now()),
  (9522, 9010, 'QA_ESC_BA', 'Escuela QA Bellas Artes', true, now(), now()),
  (9523, 9010, 'QA_ESC_TRV', 'Escuela QA Transversales', true, now(), now()),
  (9524, 9010, 'QA_ESC_TE', 'Escuela QA Transformación Empresarial', true, now(), now()),
  (9525, 9010, 'QA_ESC_NEG', 'Escuela QA Negocios', true, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO core.program (id, school_id, code, name, level, is_active, created_at, updated_at) VALUES
  (9531, 9521, 'QA_PRG_SIS', 'Ingeniería de Sistemas QA', 'PROFESIONAL', true, now(), now()),
  (9532, 9523, 'QA_PRG_IDI', 'Idiomas QA', 'PROFESIONAL', true, now(), now()),
  (9533, 9522, 'QA_PRG_DIS', 'Diseño QA', 'PROFESIONAL', true, now(), now())
ON CONFLICT (id) DO NOTHING;

-- Escuelas de las personas sintéticas de Operación Académica.
UPDATE core.person SET school_id = 9521, updated_at = now() WHERE id IN (900166, 900167, 900168, 900172);
UPDATE core.person SET school_id = 9522, updated_at = now() WHERE id IN (900170, 900171);

INSERT INTO core.person (id, area_id, role_id, school_id, full_name, edu_email, email, type_document, document, phone, is_active, created_at, updated_at) VALUES
  (900174, 9010, 9116, 9523, 'Coordinadora Escuela Transversales QA', 'qa_sintetico_oa_trv@cun.edu.co', 'oa.trv@example.test', 'CC', '9000000174', '3000000174', true, now(), now()),
  (900177, 9010, 9117, 9524, 'Coordinador Escuela Transformación Empresarial QA', 'qa_sintetico_oa_te@cun.edu.co', 'oa.te@example.test', 'CC', '9000000177', '3000000177', true, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO organigrama.person_profile_state (person_id, profile_completed_at, profile_updated_by_user_at, created_at, updated_at)
SELECT id, now(), now(), now(), now() FROM core.person WHERE id IN (900174, 900177)
ON CONFLICT (person_id) DO NOTHING;

INSERT INTO organigrama.org_visual_relation (parent_person_id, child_person_id, relation_type, visual_level, is_active, created_at, updated_at, version_id)
SELECT 900165, c.child_id, 'DIRECT', 2, true, now(), now(), v.id
  FROM organigrama.org_chart_version v
 CROSS JOIN (VALUES (900174), (900177)) AS c(child_id)
 WHERE v.is_active AND v.scope_type = 'GLOBAL'
ON CONFLICT (version_id, parent_person_id, child_person_id) DO NOTHING;

DELETE FROM vacancies.vacancy WHERE id BETWEEN 9911 AND 9914;
INSERT INTO vacancies.vacancy
  (id, area_id, school_id, program_id, position_name, curricular_line, quantity, operation_status, created_at, updated_at)
VALUES
  (9911, 9010, NULL, 9531, 'APRENDIZ QA', NULL, 1, 'requisition_sent', now() - interval '11 minutes', now()),
  (9912, 9010, 9523, 9532, 'ANALISTA ACADEMICA BE QA', NULL, 1, 'requisition_sent', now() - interval '12 minutes', now()),
  (9913, 9010, 9522, 9533, 'DOCENTE QA DISEÑO', NULL, 3, 'requisition_sent', now() - interval '13 minutes', now()),
  (9914, 9010, 9525, NULL, 'COORDINADOR QA NEGOCIOS', NULL, 1, 'requisition_sent', now() - interval '14 minutes', now());

COMMIT;
