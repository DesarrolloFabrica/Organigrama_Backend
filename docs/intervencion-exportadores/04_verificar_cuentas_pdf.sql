-- Exportador PDF — verificación de las cuentas autorizadas (SOLO LECTURA).
-- Úsese ANTES de conceder (PDF = 0) y DESPUÉS (PDF en las 7 cuentas, nadie más).
-- Lista aprobada por el responsable del proyecto (3-dic-2026). Permiso: ORG_DIRECTORY_EXPORT_PDF.

BEGIN READ ONLY;

-- 1. Las siete cuentas existen, son únicas, están activas; permisos actuales completos.
WITH aprobadas(correo) AS (
  VALUES ('iron_fuentes@cun.edu.co'),
         ('raul_valencia@cun.edu.co'),
         ('sara_murillofo@cun.edu.co'),
         ('cindy_russi@cun.edu.co'),
         ('lorena_gomez@cun.edu.co'),
         ('maria_ballen@cun.edu.co'),
         ('desarrollofabrica@cun.edu.co')
)
SELECT a.correo,
       count(p.id)                                   AS personas,       -- 1
       count(p.id) FILTER (WHERE p.is_active)        AS activas,        -- 1
       string_agg(p.id::text, ',')                   AS person_id,
       coalesce((SELECT string_agg(pp.permission_code, ',' ORDER BY pp.permission_code)
                   FROM core.person_permission pp
                  WHERE pp.person_id = min(p.id)), '(ninguno)') AS permisos_actuales,
       EXISTS (SELECT 1 FROM core.person_permission pp
                WHERE pp.person_id = min(p.id)
                  AND pp.permission_code = 'ORG_DIRECTORY_EXPORT_PDF') AS tiene_pdf
  FROM aprobadas a
  LEFT JOIN core.person p ON lower(trim(p.edu_email)) = a.correo
 GROUP BY a.correo
 ORDER BY a.correo;
-- Antes:   7 filas con personas=1, activas=1, tiene_pdf=false (guardar permisos_actuales).
-- Después: 7 filas con tiene_pdf=true y permisos_actuales = los de antes + ORG_DIRECTORY_EXPORT_PDF.

-- 2. Nadie fuera de la lista tiene el permiso PDF.
SELECT count(*) AS pdf_fuera_de_la_lista                                  -- 0
  FROM core.person_permission pp
  JOIN core.person p ON p.id = pp.person_id
 WHERE pp.permission_code = 'ORG_DIRECTORY_EXPORT_PDF'
   AND lower(trim(p.edu_email)) NOT IN (
     'iron_fuentes@cun.edu.co', 'raul_valencia@cun.edu.co', 'sara_murillofo@cun.edu.co',
     'cindy_russi@cun.edu.co', 'lorena_gomez@cun.edu.co', 'maria_ballen@cun.edu.co',
     'desarrollofabrica@cun.edu.co');

SELECT count(*) AS total_concesiones_pdf                                  -- antes 0, después 7
  FROM core.person_permission
 WHERE permission_code = 'ORG_DIRECTORY_EXPORT_PDF';

-- 3. Migración 041 aplicada: el CHECK de la auditoría admite 'pdf'.
SELECT pg_get_constraintdef(oid) LIKE '%pdf%' AS migracion_041_aplicada    -- true
  FROM pg_constraint
 WHERE conname = 'ck_org_chart_directory_export_audit_format';

-- 4. Auditoría de descargas PDF (solo metadatos; tras las pruebas funcionales).
SELECT a.person_id, a.result, a.error_code, a.version_id, a.row_count, a.created_at
  FROM organigrama.org_chart_directory_export_audit a
 WHERE a.export_format = 'pdf'
 ORDER BY a.id DESC
 LIMIT 20;
-- Esperado tras la validación: SUCCESS de las cuentas autorizadas (row_count = personas del
-- documento) y DENIED de la cuenta no autorizada usada en la prueba.

ROLLBACK;
