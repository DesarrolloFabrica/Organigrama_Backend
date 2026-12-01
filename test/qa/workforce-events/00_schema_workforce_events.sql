-- Réplica de la estructura de producción (solo QA local, sin datos reales)
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA IF NOT EXISTS workforce_events;
CREATE TABLE workforce_events.event_type (
  id bigserial PRIMARY KEY,
  name varchar NOT NULL UNIQUE,
  description text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE workforce_events.event (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type_id bigint NOT NULL REFERENCES workforce_events.event_type(id),
  observation text,
  created_by_person_id bigint NOT NULL REFERENCES core.person(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  person_id bigint NOT NULL REFERENCES core.person(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  status varchar NOT NULL DEFAULT 'NOT_TAKEN'
    CHECK (status IN ('PENDING','APPROVED','REJECTED','TAKEN','NOT_TAKEN','CANCELLED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  start_date date,
  end_date date,
  start_time time,
  end_time time,
  CONSTRAINT event_date_range_check CHECK (start_date IS NULL OR end_date IS NULL OR end_date >= start_date)
);
CREATE TABLE workforce_events.event_status_log (
  id bigserial PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES workforce_events.event(id) ON DELETE CASCADE,
  previous_status varchar,
  new_status varchar NOT NULL,
  changed_by_person_id bigint NOT NULL REFERENCES core.person(id),
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION workforce_events.touch_event_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END; $$;
CREATE TRIGGER trg_event_touch_updated BEFORE UPDATE ON workforce_events.event
  FOR EACH ROW EXECUTE FUNCTION workforce_events.touch_event_updated_at();
INSERT INTO workforce_events.event_type (id, name) VALUES
 (6,'PERMISO REMUNERADO'),(23,'LICENCIA'),(24,'PERMISO'),(26,'INCAPACIDAD'),(27,'OTRO');
