/**
 * DTO de respuesta para la consulta de hoja de vida (CV) de una persona.
 *
 * Se devuelve al frontend en:
 *   GET /api/org-chart/person/:personId/cv
 *
 * Los campos opcionales solo vienen cuando la persona SÍ tiene hoja de vida.
 */
export interface PersonCvResponseDto {
  /**
   * true si la persona tiene hoja de vida: un registro activo en
   * organigrama.person_cv o, en su defecto, un enlace válido en
   * core.person.cv_url (el que se administra desde Planta Activa de Orbit).
   */
  hasCv: boolean;

  /**
   * De dónde salió el enlace. Solo si hasCv = true.
   *  - 'organigrama': archivo sincronizado desde la carpeta oficial de Drive
   *    (organigrama.person_cv). Es el que procesa MC1.
   *  - 'orbit': enlace registrado en Planta Activa (core.person.cv_url).
   */
  source?: PersonCvSource;

  /** Nombre del archivo en Drive (drive_file_name). Solo con source = 'organigrama'. */
  fileName?: string;

  /** URL para abrir la hoja de vida. Solo si hasCv = true. */
  viewUrl?: string;

  /** Fecha de última sincronización (synced_at) en ISO 8601. Solo con source = 'organigrama'. */
  lastSync?: string;
}

export type PersonCvSource = 'organigrama' | 'orbit';
