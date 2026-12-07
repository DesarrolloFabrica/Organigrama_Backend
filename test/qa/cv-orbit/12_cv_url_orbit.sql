-- QA — hoja de vida desde Planta Activa (core.person.cv_url de Orbit).
--
-- Reproduce en la base QA sintética lo que el parche de arranque de Orbit
-- (ensurePersonCvUrl) hace en producción, y deja un caso por cada rama de
-- OrgChartCvService.getPersonCv. Solo para bases marcadas como QA.
--
--   900105 Docente QA        → sin person_cv, cv_url válido     → source = 'orbit'
--   900102 Coordinadora Dos  → con person_cv y cv_url distinto  → source = 'organigrama'
--   900110 Usuario General   → sin person_cv, cv_url no http(s) → hasCv = false
--   900111 Exportador HTML   → sin person_cv ni cv_url          → hasCv = false
--
-- Visores para el control de acceso:
--   900106 qa_sintetico_admin (ORG_READ_ALL)  → ve las hojas de vida
--   900108 qa_sintetico_sinpermisos           → { hasCv: false } (control negativo)

DO $$
BEGIN
  IF coalesce(current_setting('organigrama.environment', true), '') <> 'qa' THEN
    RAISE EXCEPTION 'La base no está marcada como QA: no se aplica este seed.';
  END IF;
END $$;

ALTER TABLE core.person ADD COLUMN IF NOT EXISTS cv_url text;

UPDATE organigrama.person_cv
   SET is_active = false
 WHERE person_id IN (900105, 900110, 900111);

UPDATE core.person SET cv_url = NULL
 WHERE id IN (900105, 900102, 900110, 900111);

UPDATE core.person
   SET cv_url = 'https://drive.google.com/file/d/qa-sintetico-docente-orbit/view'
 WHERE id = 900105;

UPDATE core.person
   SET cv_url = 'https://drive.google.com/file/d/qa-sintetico-coord2-orbit/view'
 WHERE id = 900102;

UPDATE core.person SET cv_url = 'javascript:alert(1)' WHERE id = 900110;
