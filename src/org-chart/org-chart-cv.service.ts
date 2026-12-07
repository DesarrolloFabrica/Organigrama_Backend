import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { PersonCvResponseDto } from './dto/person-cv.response.dto';
import { OrgChartVisibilityService } from './org-chart-visibility.service';
import type { OrgViewerContext } from './org-viewer-context';

/** Prefijo de logs (solo diagnóstico interno: nunca URLs ni tokens). */
const LOG_TAG = '[OrgChartCV]';

/** Postgres: columna inexistente (base sin el parche de Orbit que crea cv_url). */
const PG_UNDEFINED_COLUMN = '42703';

/** Mismo límite que aplica Orbit al guardar el enlace (parseCvUrl). */
const ORBIT_CV_URL_MAX_LENGTH = 2000;
/** Misma regla que Orbit: http(s) y sin espacios. */
const ORBIT_CV_URL_PATTERN = /^https?:\/\/\S+$/i;

/** Fila cruda de la consulta de hoja de vida. */
type PersonCvRow = {
  drive_file_name: string | null;
  drive_web_url: string | null;
  synced_at: Date | string | null;
  /** core.person.cv_url (Planta Activa de Orbit). Ausente en la consulta legada. */
  orbit_cv_url?: string | null;
};

/**
 * Registro activo de organigrama.person_cv y, en la misma fila, el enlace que
 * Orbit guarda en core.person.cv_url. Es el mismo dato que devuelve
 * GET /planta-activa de Orbit: ambos servicios comparten la base, así que se
 * lee directo, igual que el resto de la integración con Planta.
 */
const PERSON_CV_WITH_ORBIT_SQL = `
  SELECT pc.drive_file_name, pc.drive_web_url, pc.synced_at,
         p.cv_url AS orbit_cv_url
    FROM (SELECT $1::bigint AS id) target
    LEFT JOIN core.person p ON p.id = target.id
    LEFT JOIN LATERAL (
      SELECT drive_file_name, drive_web_url, synced_at
        FROM organigrama.person_cv
       WHERE person_id = target.id AND is_active = true
       LIMIT 1
    ) pc ON true`;

/** Consulta anterior, solo person_cv: para bases sin core.person.cv_url. */
const PERSON_CV_ONLY_SQL = `
  SELECT drive_file_name, drive_web_url, synced_at
    FROM organigrama.person_cv
   WHERE person_id = $1 AND is_active = true
   LIMIT 1`;

/**
 * Valida el enlace de Orbit con la misma regla que Orbit usa al guardarlo.
 * Un valor que no la cumpla (dato viejo o escrito por fuera de la API) se trata
 * como "sin hoja de vida": nunca se entrega al navegador algo que no sea http(s).
 */
export function normalizeOrbitCvUrl(
  raw: string | null | undefined,
): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value || value.length > ORBIT_CV_URL_MAX_LENGTH) return null;
  return ORBIT_CV_URL_PATTERN.test(value) ? value : null;
}

/**
 * Servicio de consulta de hojas de vida para el organigrama.
 *
 * La hoja de vida se trata como INFORMACIÓN SENSIBLE: usa exactamente la misma
 * política de visibilidad jerárquica que la ficha completa del organigrama
 * (OrgChartVisibilityService.canViewFullProfile). No se duplica lógica de
 * permisos: se reutiliza la política centralizada.
 *
 * Fuentes, en orden de prioridad (solo base de datos, nunca Drive en vivo):
 *  1. organigrama.person_cv: archivo sincronizado desde la carpeta oficial de
 *     Drive (npm run sync:drive-cv). Es el que procesa MC1.
 *  2. core.person.cv_url: enlace que Planta Activa de Orbit administra (carga
 *     de Operaciones para docentes o edición manual en la ficha).
 */
@Injectable()
export class OrgChartCvService {
  private readonly logger = new Logger(OrgChartCvService.name);

  /** Pasa a false si la base no tiene core.person.cv_url (se detecta una vez). */
  private orbitCvColumnAvailable = true;

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    /** Política central de visibilidad jerárquica (misma que la ficha completa). */
    private readonly visibilityService: OrgChartVisibilityService,
  ) {}

  /**
   * Devuelve el estado de hoja de vida de una persona, respetando la política
   * de visibilidad jerárquica.
   *
   * Permisos (delegados en canViewFullProfile):
   *  - La propia persona.
   *  - Jefes/líderes sobre esa persona según la jerarquía vigente (descendientes).
   *  - Usuarios con ORG_READ_ALL / ORG_ADMIN (acceso global).
   *
   * Si el viewer NO tiene permiso, devolvemos { hasCv: false } sin revelar si el
   * archivo existe (no se filtra fileName, viewUrl ni la existencia real del CV).
   * La regla es la misma para las dos fuentes: el enlace de Orbit no abre un
   * camino de acceso distinto al del archivo de Drive.
   *
   * @param viewer Contexto del usuario autenticado (JWT): personId, email, permisos.
   * @param targetPersonId ID de la persona cuyo CV se consulta (core.person.id).
   * @param versionId Versión vigente del organigrama para resolver la jerarquía.
   */
  async getPersonCv(
    viewer: OrgViewerContext,
    targetPersonId: string,
    versionId: string,
  ): Promise<PersonCvResponseDto> {
    try {
      // 1) Validación de permiso ANTES de consultar/exponer nada.
      //    Reutiliza la misma política que decide la ficha completa de la tarjeta.
      const canView = await this.visibilityService.canViewFullProfile(
        viewer,
        targetPersonId,
        versionId,
      );

      if (!canView) {
        // Negamos sin revelar existencia: se responde igual que "sin CV".
        // Log solo para diagnóstico interno (sin URLs ni tokens).
        this.logger.warn(
          `${LOG_TAG} denied cv access viewerPersonId=${viewer.personId} targetPersonId=${targetPersonId}`,
        );
        return { hasCv: false };
      }

      // 2) Con permiso: consulta parametrizada de las dos fuentes.
      const row = await this.findCvRow(targetPersonId);

      // 2a) Archivo oficial sincronizado (prioridad: es el que analiza MC1).
      if (row && (row.drive_web_url || row.drive_file_name)) {
        return {
          hasCv: true,
          source: 'organigrama',
          fileName: row.drive_file_name ?? undefined,
          viewUrl: row.drive_web_url ?? undefined,
          lastSync: this.toIsoString(row.synced_at),
        };
      }

      // 2b) Enlace de Planta Activa (Orbit).
      const orbitUrl = normalizeOrbitCvUrl(row?.orbit_cv_url);
      if (orbitUrl) {
        return { hasCv: true, source: 'orbit', viewUrl: orbitUrl };
      }

      return { hasCv: false };
    } catch (error) {
      // Solo registramos logs en caso de error, con el prefijo solicitado.
      this.logger.error(
        `${LOG_TAG} Error consultando hoja de vida para targetPersonId=${targetPersonId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      // Propagamos el error para que Nest devuelva un 500 controlado.
      throw error;
    }
  }

  /**
   * Lee person_cv y core.person.cv_url en una sola consulta. Si la base no tiene
   * la columna de Orbit (por ejemplo, QA sin el parche de arranque de Orbit),
   * vuelve a la consulta anterior y no lo intenta más.
   */
  private async findCvRow(targetPersonId: string): Promise<PersonCvRow | null> {
    if (this.orbitCvColumnAvailable) {
      try {
        const rows = await this.dataSource.query<PersonCvRow[]>(
          PERSON_CV_WITH_ORBIT_SQL,
          [targetPersonId],
        );
        return rows[0] ?? null;
      } catch (error) {
        if ((error as { code?: string } | null)?.code !== PG_UNDEFINED_COLUMN) {
          throw error;
        }
        this.orbitCvColumnAvailable = false;
        this.logger.warn(
          `${LOG_TAG} core.person.cv_url no existe en esta base; solo se usa organigrama.person_cv`,
        );
      }
    }

    const rows = await this.dataSource.query<PersonCvRow[]>(
      PERSON_CV_ONLY_SQL,
      [targetPersonId],
    );
    return rows[0] ?? null;
  }

  /**
   * Convierte el valor de synced_at a ISO 8601, tolerando Date o string.
   * Devuelve undefined si no hay valor.
   */
  private toIsoString(value: Date | string | null): string | undefined {
    if (!value) return undefined;
    if (value instanceof Date) return value.toISOString();
    // Si el driver lo devuelve como string, lo normalizamos vía Date.
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime())
      ? String(value)
      : parsed.toISOString();
  }
}
