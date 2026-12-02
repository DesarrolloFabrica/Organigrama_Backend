/**
 * QA del exportador PDF · Genera 10_organigrama_pdf.sql a partir de
 * organigrama-sintetico.cjs (misma fuente que las pruebas de integración).
 *
 * El SQL SOLO corre en una base QA desechable (organigrama.environment = qa y
 * personas 100 % sintéticas) y está pensado para la copia `organigrama_qa_pdf`:
 *   - crea el área oficial «DIRECCION GENERAL DE OPERACIONES» (9020), escuelas,
 *     cargos y ~200 personas sintéticas (ids 910001…);
 *   - convierte la raíz 1144 en el Director;
 *   - DESACTIVA las relaciones anteriores de las versiones 9201/9202 de ESTA
 *     copia y crea las nuevas en la versión 9201 (desactiva el overlay 9202);
 *   - fotos: rutas relativas /qa-fotos/… servidas por servidor-fotos-qa.cjs;
 *   - cuenta qa_sintetico_export_pdf@cun.edu.co (910998) con ORG_DIRECTORY_EXPORT_PDF.
 *
 * Uso:  node test/qa/pdf-export/generar-seed.cjs > test/qa/pdf-export/10_organigrama_pdf.sql
 */
'use strict';
const { organigramaSintetico } = require('./organigrama-sintetico.cjs');

const { personas, areas, escuelas, raizId } = organigramaSintetico();
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

const cargos = [...new Set(personas.map((p) => p.cargo))].sort();
const idCargo = new Map(cargos.map((c, i) => [c, 9601 + i]));
const porId = new Map(personas.map((p) => [p.id, p]));
const profundidad = (p, vistos = new Set()) =>
  !p.jefes.length || vistos.has(p.id) ? 1 : 1 + profundidad(porId.get(p.jefes[0]), new Set([...vistos, p.id]));

const URL_FOTO = {
  ok: (id) => `/qa-fotos/${id}.jpg`,
  lenta: (id) => `/qa-fotos/lenta-${id}.jpg`,
  danada: (id) => `/qa-fotos/danada-${id}.jpg`,
  inexistente: (id) => `/qa-fotos/inexistente-${id}.jpg`,
  grande: (id) => `/qa-fotos/grande-${id}.jpg`,
  'no-autorizada': (id) => `https://fotos.no-autorizado.example/${id}.jpg`,
};

const L = [];
L.push(`-- QA sintético — Organigrama del exportador PDF (GENERADO por generar-seed.cjs; no editar a mano).
-- ${personas.length} personas sintéticas; misma forma que el prototipo aprobado. Ver README.md.
BEGIN;

DO $$
BEGIN
  IF current_setting('organigrama.environment', true) IS DISTINCT FROM 'qa' THEN
    RAISE EXCEPTION 'La base no está marcada como QA (organigrama.environment=qa).';
  END IF;
  IF current_setting('cloudsql.iam_authentication', true) IS NOT NULL THEN
    RAISE EXCEPTION 'Esta base es Cloud SQL: el seed solo corre en QA local.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM core.person
     WHERE coalesce(edu_email, '') NOT LIKE 'qa_sintetico_%@cun.edu.co'
       AND NOT (id = 900199 AND edu_email = 'desarrollofabrica@cun.edu.co')
  ) THEN
    RAISE EXCEPTION 'core.person contiene datos no sintéticos: el seed solo corre en una base QA desechable.';
  END IF;
END $$;

INSERT INTO core.area (id, code, name, is_active, created_at, updated_at) VALUES
  (${areas.direccion.id}, 'QA_DGO', ${q(areas.direccion.nombre)}, true, now(), now())
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, is_active = true;
`);

L.push('INSERT INTO core.school (id, area_id, code, name, is_active, is_operative, created_at, updated_at) VALUES');
L.push(
  Object.entries(escuelas)
    .map(([k, e]) => `  (${e.id}, ${areas.oa.id}, ${q(`QA_PDF_${k.toUpperCase()}`)}, ${q(e.nombre)}, true, true, now(), now())`)
    .join(',\n') + '\nON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name;\n',
);

L.push('INSERT INTO core.role (id, code, name, is_active, sort_order, created_at, updated_at) VALUES');
L.push(cargos.map((c) => `  (${idCargo.get(c)}, ${q(`QA_PDF_R${idCargo.get(c)}`)}, ${q(c)}, true, ${idCargo.get(c) - 9500}, now(), now())`).join(',\n') + '\nON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name;\n');

const fila = (p) =>
  `  (${p.id}, ${areas[p.area].id}, ${idCargo.get(p.cargo)}, ${p.escuela ? escuelas[p.escuela].id : 'NULL'}, ${q(p.nombre)}, ${q(`qa_sintetico_pdf_${p.id}@cun.edu.co`)}, NULL, 'CC', ${q(`QA-PDF-${p.id}`)}, NULL, ${p.activo}, now(), now())`;
const nuevos = personas.filter((p) => p.id !== raizId);
L.push(`INSERT INTO core.person (id, area_id, role_id, school_id, full_name, edu_email, email, type_document, document, phone, is_active, created_at, updated_at) VALUES`);
L.push(nuevos.map(fila).join(',\n'));
L.push(`ON CONFLICT (id) DO UPDATE SET area_id = EXCLUDED.area_id, role_id = EXCLUDED.role_id, school_id = EXCLUDED.school_id,
  full_name = EXCLUDED.full_name, is_active = EXCLUDED.is_active, updated_at = now();\n`);

const raiz = porId.get(raizId);
L.push(`-- La raíz del mapa (1144) pasa a ser el Director sintético.
UPDATE core.person SET full_name = ${q(raiz.nombre)}, area_id = ${areas.direccion.id}, role_id = ${idCargo.get(raiz.cargo)}, school_id = NULL, is_active = true, updated_at = now()
 WHERE id = ${raizId};\n`);

L.push(`-- Cuenta de prueba con SOLO el permiso PDF (no aparece en el organigrama).
-- Cédula numérica, teléfono y contacto de emergencia ficticios: sin ellos la app la envía al onboarding.
INSERT INTO core.person (id, area_id, role_id, full_name, edu_email, type_document, document, phone,
  emergency_contact_name, emergency_contact_phone, emergency_contact_relationship, is_active, created_at, updated_at)
VALUES (910998, ${areas.direccion.id}, ${idCargo.get('ANALISTA OPERATIVO')}, 'EXPORTADOR PDF QA SINTÉTICO', 'qa_sintetico_export_pdf@cun.edu.co', 'CC', '0000910998', '3000000998',
  'CONTACTO SINTÉTICO QA', '3000000999', 'OTRO', true, now(), now())
ON CONFLICT (id) DO UPDATE SET document = EXCLUDED.document, phone = EXCLUDED.phone, emergency_contact_name = EXCLUDED.emergency_contact_name,
  emergency_contact_phone = EXCLUDED.emergency_contact_phone, emergency_contact_relationship = EXCLUDED.emergency_contact_relationship;
INSERT INTO organigrama.person_profile_state (person_id, profile_completed_at, profile_updated_by_user_at, created_at, updated_at)
VALUES (910998, now(), now(), now(), now()) ON CONFLICT (person_id) DO NOTHING;
INSERT INTO core.person_permission (person_id, permission_code) VALUES (910998, 'ORG_DIRECTORY_EXPORT_PDF')
ON CONFLICT DO NOTHING;\n`);

L.push('-- Estado de perfil y fotografías (rutas relativas → PUBLIC_ASSET_BASE_URL del backend QA).');
L.push('INSERT INTO organigrama.person_profile_state (person_id, profile_completed_at, profile_updated_by_user_at, profile_photo_source, profile_photo_url, created_at, updated_at) VALUES');
L.push(
  personas
    .map((p) => {
      const url = URL_FOTO[p.foto] ? URL_FOTO[p.foto](p.id) : null;
      return `  (${p.id}, now(), now(), ${url ? "'upload'" : 'NULL'}, ${url ? q(url) : 'NULL'}, now(), now())`;
    })
    .join(',\n'),
);
L.push(`ON CONFLICT (person_id) DO UPDATE SET profile_photo_source = EXCLUDED.profile_photo_source,
  profile_photo_url = EXCLUDED.profile_photo_url, updated_at = now();\n`);

L.push(`-- Relaciones: se desactivan las anteriores de ESTA copia y se crean las del PDF.
UPDATE organigrama.org_visual_relation SET is_active = false, updated_at = now() WHERE version_id IN (9201, 9202) AND is_active;
UPDATE organigrama.org_chart_version SET is_active = false WHERE id = 9202;`);
L.push('INSERT INTO organigrama.org_visual_relation (parent_person_id, child_person_id, visual_level, is_active, created_at, updated_at, version_id) VALUES');
const relaciones = [];
for (const p of personas) for (const j of p.jefes) relaciones.push(`  (${j}, ${p.id}, ${profundidad(p)}, true, now(), now(), 9201)`);
// Idempotente: la restricción única incluye las relaciones desactivadas, así que se reactivan.
L.push(relaciones.join(',\n') + `\nON CONFLICT (version_id, parent_person_id, child_person_id) DO UPDATE SET is_active = true, visual_level = EXCLUDED.visual_level, updated_at = now();\n`);
L.push('COMMIT;');

process.stdout.write(L.join('\n') + '\n');
process.stderr.write(`personas=${personas.length} cargos=${cargos.length} relaciones=${relaciones.length}\n`);
