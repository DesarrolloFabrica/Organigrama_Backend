-- 041: El formato «pdf» en la auditoría de exportaciones del organigrama
--      (GET /api/org-chart/export/pdf) y documentación del permiso
--      ORG_DIRECTORY_EXPORT_PDF.
--
-- PROPUESTA — NO EJECUTADA EN PRODUCCIÓN. Probada solo en QA aislado
-- (organigrama_qa_pdf, Docker). En producción: únicamente con aprobación
-- explícita y ANTES de conceder ORG_DIRECTORY_EXPORT_PDF.
--
-- Sin esta migración, una descarga PDF autorizada falla con 503: el backend
-- no entrega el archivo si no pudo registrar el evento SUCCESS (fail-closed),
-- y el CHECK de la 040 rechaza export_format = 'pdf'.
--
-- Qué cambia:
--   - ck_org_chart_directory_export_audit_format admite 'html', 'xls' y 'pdf'
--     (export_format ya es VARCHAR(4): 'pdf' cabe sin alterar la columna).
--   - Comentarios de documentación de la tabla y de core.person_permission.
-- Qué NO cambia: ninguna fila, ningún otro CHECK, índice ni permiso.
--
-- Idempotente (se puede ejecutar varias veces). Requiere la 040.
--
-- Reversión (solo si no hay filas 'pdf'; si las hay, conservarlas y no revertir):
--   ALTER TABLE organigrama.org_chart_directory_export_audit
--     DROP CONSTRAINT ck_org_chart_directory_export_audit_format,
--     ADD CONSTRAINT ck_org_chart_directory_export_audit_format
--       CHECK (export_format IN ('html', 'xls'));

BEGIN;

DO $$
BEGIN
  IF to_regclass('organigrama.org_chart_directory_export_audit') IS NULL THEN
    RAISE EXCEPTION 'Falta la tabla de auditoría: aplicar primero la migración 040.';
  END IF;
END $$;

ALTER TABLE organigrama.org_chart_directory_export_audit
  DROP CONSTRAINT IF EXISTS ck_org_chart_directory_export_audit_format;

ALTER TABLE organigrama.org_chart_directory_export_audit
  ADD CONSTRAINT ck_org_chart_directory_export_audit_format
    CHECK (export_format IN ('html', 'xls', 'pdf'));

COMMENT ON TABLE organigrama.org_chart_directory_export_audit IS
  'Traza de descargas de los exportadores HTML/Excel/PDF del organigrama. Solo metadatos: nunca contenido del informe ni datos personales exportados.';

COMMENT ON TABLE core.person_permission IS
  'Permisos técnicos de aplicación por persona. No relacionados con la jerarquía visual del organigrama. Códigos: ORG_READ_ALL, ORG_ADMIN, ORG_CONTACT_READ_ALL, ORG_DIRECTORY_EXPORT_HTML, ORG_DIRECTORY_EXPORT_XLS, ORG_DIRECTORY_EXPORT_PDF.';

COMMENT ON COLUMN core.person_permission.permission_code IS
  'Código del permiso. ORG_READ_ALL: visibilidad total del organigrama. ORG_ADMIN: administración técnica. ORG_CONTACT_READ_ALL: teléfono de cualquier persona visible. ORG_DIRECTORY_EXPORT_HTML / ORG_DIRECTORY_EXPORT_XLS / ORG_DIRECTORY_EXPORT_PDF: descarga del informe HTML / Excel / PDF del organigrama activo (independientes de ORG_ADMIN; conceder con npm run org:grant-directory-export).';

COMMIT;
