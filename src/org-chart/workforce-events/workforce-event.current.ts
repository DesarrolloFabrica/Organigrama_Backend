import {
  isWorkforceEventInactiveStatus,
  type WorkforceEventSchedule,
} from './workforce-event.types';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Normaliza DATE de PostgreSQL / ISO a `YYYY-MM-DD` (sin desplazamiento TZ). */
export function toDateOnly(value: string | Date | null | undefined): string | null {
  if (value == null) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const prefix = trimmed.slice(0, 10);
    return DATE_ONLY.test(prefix) ? prefix : null;
  }
  if (Number.isNaN(value.getTime())) return null;
  const year = value.getUTCFullYear();
  const month = String(value.getUTCMonth() + 1).padStart(2, '0');
  const day = String(value.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Zona horaria de negocio: el "hoy" de las novedades es el de Colombia. */
export const WORKFORCE_EVENT_TIME_ZONE = 'America/Bogota';

const BOGOTA_DATE_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: WORKFORCE_EVENT_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Fecha de hoy (`YYYY-MM-DD`) en America/Bogota, sin depender de la zona del
 * proceso (Cloud Run corre en UTC: de 19:00 a 23:59 en Colombia ya sería mañana).
 */
export function todayDateOnly(now: Date = new Date()): string {
  return BOGOTA_DATE_FORMAT.format(now);
}

/**
 * Una novedad está vigente para el organigrama cuando:
 * - el estado no es REJECTED / CANCELLED
 * - y `today` cae entre inicio y fin, ambos inclusive.
 *
 * Fechas faltantes (Orbit deja la fecha fin opcional y la muestra como
 * "Desde <inicio>", es decir, duración indeterminada):
 * - sin inicio ni fin → vigente (regla original; hoy no hay filas así);
 * - sin inicio → abierta hacia atrás;
 * - con inicio y sin fin → abierta, salvo que Orbit registre después otra
 *   novedad del mismo tipo para la persona, APPROVED o TAKEN: entonces termina
 *   el día anterior al inicio de esa siguiente (p. ej. una incapacidad que se
 *   reemplaza por la siguiente incapacidad con fechas). Este cierre inferido
 *   es una REGLA PROVISIONAL de Organigrama, no una regla oficial de Orbit.
 */
export function isWorkforceEventCurrent(
  event: WorkforceEventSchedule,
  today: string = todayDateOnly(),
): boolean {
  if (isWorkforceEventInactiveStatus(event.status)) {
    return false;
  }

  const start = event.startDate;
  const end = event.endDate;

  if (!start && !end) {
    return true;
  }
  if (start && today < start) {
    return false;
  }
  if (end && today > end) {
    return false;
  }
  if (
    !end &&
    start &&
    event.nextSameTypeStartDate &&
    today >= event.nextSameTypeStartDate
  ) {
    return false;
  }
  return true;
}
