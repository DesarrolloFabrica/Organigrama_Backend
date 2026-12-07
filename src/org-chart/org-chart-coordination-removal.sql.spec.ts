/**
 * Pruebas SQL aisladas del retiro de coordinaciones de la versión vigente:
 *   - 042: versión histórica congelada con el grafo PUBLICADO de hoy;
 *   - 043: lote DRAFT de supresiones 1082 → 1193 / 1082 → 1352;
 *   - activate-retiro-rama.sql: publicación controlada del lote;
 *   - hiddenBranchPersonIdsSql: personas que quedan fuera del mapa.
 * Sobre un PostgreSQL desechable con datos SINTÉTICOS.
 *
 * Se omite salvo que ORG_CHART_SQL_TEST_URL apunte a localhost, p. ej.:
 *   docker run --rm -d --name org-retiro-test -e POSTGRES_PASSWORD=test -p 127.0.0.1:5445:5432 postgres:18
 *   ORG_CHART_SQL_TEST_URL=postgres://postgres:test@localhost:5445/postgres \
 *     npx jest src/org-chart/org-chart-coordination-removal.sql.spec.ts
 */
/* El proyecto no incluye @types/pg (pg se usa vía TypeORM). */
/* eslint-disable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment */
import { readFileSync } from 'fs';
import { join } from 'path';
import { Client } from 'pg';
import { hiddenBranchPersonIdsSql } from './org-chart-hidden-branch.sql';
import { withOverlayQueryParams } from './org-chart-effective-relation.sql';
import { runWithOrgChartVersionReadPlan } from './org-chart-version-read-plan';

const URL = process.env.ORG_CHART_SQL_TEST_URL ?? '';
const IS_LOCAL = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(URL);
const ROOT = join(__dirname, '..', '..');
const BATCH = 'retiro-proyeccion-social-desarrollo-profesional-2026-12';

const IRON = 1144;
const RAUL = 1082;
const HAIDER = 49;
const PS = 1193; // Proyección Social
const DP = 1352; // Desarrollo Profesional
const OA = 1077; // otra coordinación que se queda
const PS_A = 2001;
const PS_B = 2002;
const PS_C = 2003; // nieto
const PS_ORBIT = 2004; // alta de Orbit (solo Planta) bajo PS
const PS_MOVED = 2005; // estaba bajo PS; Orbit lo pasó a OA
const PS_POS = 2006; // solo por posición bajo la arista PS → PS_A
const DP_A = 2101;
const DP_B = 2102;
const DP_INACTIVE = 2103;
const DUAL = 2104; // cuelga de DP y de OA
const OA_A = 2201;
const OA_EXC = 2202; // excepción jerárquica ACTIVE: bajo Haider
const ROLE_OVR = 77;

const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

function opsScript(name: string, vars: Record<string, string>): string {
  let sql = read(`scripts/sql/org-chart-relation-suppression/${name}.sql`);
  for (const [key, value] of Object.entries(vars)) {
    sql = sql.split(`:'${key}'`).join(`'${value.replace(/'/g, "''")}'`);
  }
  return sql;
}

const sortNum = (xs: number[]) => [...xs].sort((a, b) => a - b);

(IS_LOCAL ? describe : describe.skip)(
  'retiro de coordinaciones (SQL aislado)',
  () => {
    let db: Client;

    const rows = async <T = Record<string, unknown>>(
      sql: string,
      params: unknown[] = [],
    ) => (await db.query(sql, params)).rows as T[];

    const runScript = async (sql: string) => {
      try {
        await db.query(sql);
      } catch (error) {
        await db.query('ROLLBACK').catch(() => undefined);
        throw error;
      }
    };

    const childrenOf = async (parent: number, version = 4) =>
      (
        await rows<{ c: string }>(
          `SELECT child_person_id::text c FROM organigrama.org_chart_effective_relations_published($1, ARRAY[]::bigint[])
           WHERE parent_person_id = $2 ORDER BY child_person_id`,
          [version, parent],
        )
      ).map((r) => Number(r.c));

    const rawChildrenOf = async (parent: number, version: number) =>
      (
        await rows<{ c: string }>(
          `SELECT child_person_id::text c FROM organigrama.org_visual_relation
           WHERE version_id = $1 AND parent_person_id = $2 AND is_active ORDER BY child_person_id`,
          [version, parent],
        )
      ).map((r) => Number(r.c));

    /** Igual que OrgChartHiddenBranchService dentro del plan de la vigente. */
    const hidden = async () =>
      runWithOrgChartVersionReadPlan(
        {
          globalVersionId: '4',
          overlays: [],
          applyPlanta: true,
          applyExceptions: true,
          cacheKey: 'test',
        },
        async () => {
          const { sql, overlayIds } = hiddenBranchPersonIdsSql(String(IRON));
          return (
            await rows<{ person_id: string }>(
              sql,
              withOverlayQueryParams(['4'], overlayIds),
            )
          ).map((r) => Number(r.person_id));
        },
      );

    const suppressionStatus = async () =>
      (
        await rows<{ s: string }>(
          `SELECT DISTINCT status s FROM organigrama.org_chart_relation_suppression WHERE batch_code = $1`,
          [BATCH],
        )
      ).map((r) => r.s);

    const historicId = async () =>
      Number(
        (
          await rows<{ id: string }>(
            `SELECT id::text FROM organigrama.org_chart_version WHERE code = 'historico-diciembre-2026'`,
          )
        )[0]?.id ?? 0,
      );

    beforeAll(async () => {
      db = new Client({ connectionString: URL });
      await db.connect();
      await db.query(`
      DROP SCHEMA IF EXISTS organigrama CASCADE;
      DROP SCHEMA IF EXISTS core CASCADE;
      CREATE SCHEMA core; CREATE SCHEMA organigrama;
      CREATE TABLE core.person (
        id BIGINT PRIMARY KEY, full_name TEXT NOT NULL, is_active BOOLEAN NOT NULL DEFAULT true,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
      CREATE TABLE organigrama.org_chart_version (
        id BIGSERIAL PRIMARY KEY, code VARCHAR(100) NOT NULL UNIQUE, name VARCHAR(255) NOT NULL,
        description TEXT, period_label VARCHAR(255),
        is_active BOOLEAN NOT NULL DEFAULT false, is_locked BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        created_by_person_id BIGINT, updated_by_person_id BIGINT);
      CREATE TABLE organigrama.org_visual_relation (
        id BIGSERIAL PRIMARY KEY, parent_person_id BIGINT NOT NULL, child_person_id BIGINT NOT NULL,
        relation_type VARCHAR(50) NOT NULL DEFAULT 'DIRECT_REPORT', visual_level INTEGER,
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMP NOT NULL DEFAULT now(), updated_at TIMESTAMP NOT NULL DEFAULT now(),
        version_id BIGINT NOT NULL,
        UNIQUE (version_id, parent_person_id, child_person_id));
      CREATE TABLE organigrama.org_visual_relation_override (
        id BIGSERIAL PRIMARY KEY, version_id BIGINT NOT NULL, relation_id BIGINT NOT NULL,
        role_id_override BIGINT, assignment_status VARCHAR(32), assignment_label VARCHAR(150),
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (version_id, relation_id));
      CREATE TABLE organigrama.org_visual_relation_position_child (
        id BIGSERIAL PRIMARY KEY, version_id BIGINT NOT NULL, parent_relation_id BIGINT NOT NULL,
        child_person_id BIGINT NOT NULL, relation_type VARCHAR(50) NOT NULL DEFAULT 'DIRECT_REPORT',
        visual_level INTEGER, is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMP DEFAULT now(), updated_at TIMESTAMP DEFAULT now(),
        UNIQUE (version_id, parent_relation_id, child_person_id));
      CREATE TABLE organigrama.org_chart_person_override (
        id BIGSERIAL PRIMARY KEY, version_id BIGINT NOT NULL, person_id BIGINT NOT NULL,
        role_id_override BIGINT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), created_by_person_id BIGINT,
        UNIQUE (version_id, person_id));
    `);
      await db.query(read('migrations/029_org_chart_scoped_versions.sql'));
      await db.query(read('test/sql/planta-baseline.sql'));

      const people: [number, string, boolean?][] = [
        [IRON, 'IRON ALEXANDER FUENTES RODRIGUEZ'],
        [RAUL, 'RAUL VALENCIA CIFUENTES'],
        [HAIDER, 'HAIDER YESID BELLO MELO'],
        [PS, 'LILIANA VILLAMIZAR PEREZ'],
        [DP, 'ALBERTO MARIO VALENCIA ZABLEH'],
        [OA, 'LEIDY VIVIANA BERNAL LEON'],
        [PS_A, 'PS A'],
        [PS_B, 'PS B'],
        [PS_C, 'PS C'],
        [PS_ORBIT, 'PS ALTA ORBIT'],
        [PS_MOVED, 'PS MOVIDO A OA'],
        [PS_POS, 'PS POR POSICION'],
        [DP_A, 'DP A'],
        [DP_B, 'DP B'],
        [DP_INACTIVE, 'DP INACTIVO', false],
        [DUAL, 'DOS JEFES DP Y OA'],
        [OA_A, 'OA A'],
        [OA_EXC, 'OA EXCEPCION'],
        [1229, 'USUARIO TECNICO'],
      ];
      for (const [id, name, active] of people) {
        await db.query(
          'INSERT INTO core.person (id, full_name, is_active) VALUES ($1, $2, $3)',
          [id, name, active ?? true],
        );
      }

      await db.query(`
      INSERT INTO organigrama.org_chart_version (id, code, name, is_active, is_locked, scope_type, scope_code, scope_root_person_id) VALUES
        (3, 'historico-febrero-junio-2026', 'Histórico', false, true, 'GLOBAL', NULL, NULL),
        (4, 'periodo-agosto-2026', 'Versión actual', true, true, 'GLOBAL', NULL, NULL),
        (6, 'fabrica-contenidos-oficial', 'Fábrica 2.0', false, false, 'COORDINATION', 'fabrica-contenidos', ${HAIDER});
      SELECT setval('organigrama.org_chart_version_id_seq', 10);
      INSERT INTO organigrama.org_visual_relation (version_id, parent_person_id, child_person_id, visual_level) VALUES
        (3, ${IRON}, ${RAUL}, 2), (3, ${RAUL}, ${PS}, 3),
        (4, ${IRON}, ${RAUL}, 2),
        (4, ${RAUL}, ${PS}, 3), (4, ${RAUL}, ${DP}, 3), (4, ${RAUL}, ${OA}, 3), (4, ${RAUL}, ${HAIDER}, 3),
        (4, ${PS}, ${PS_A}, 4), (4, ${PS}, ${PS_B}, 4), (4, ${PS_B}, ${PS_C}, 5), (4, ${PS}, ${PS_MOVED}, 4),
        (4, ${DP}, ${DP_A}, 4), (4, ${DP_A}, ${DP_B}, 5), (4, ${DP_A}, ${DP_INACTIVE}, 5),
        (4, ${DP}, ${DUAL}, 4), (4, ${OA}, ${DUAL}, 4),
        (4, ${OA}, ${OA_A}, 4), (4, ${OA}, ${OA_EXC}, 4),
        (6, ${HAIDER}, ${HAIDER}, 3);
      -- Orbit: alta bajo PS y traslado de PS a OA.
      INSERT INTO core.planta_org_override (person_id, parent_person_id) VALUES
        (${PS_ORBIT}, ${PS}), (${PS_MOVED}, ${OA});
      -- Hijo por posición bajo la arista PS → PS_A.
      INSERT INTO organigrama.org_visual_relation_position_child (version_id, parent_relation_id, child_person_id, visual_level)
      SELECT 4, id, ${PS_POS}, 5 FROM organigrama.org_visual_relation
      WHERE version_id = 4 AND parent_person_id = ${PS} AND child_person_id = ${PS_A};
      -- Overrides de la vigente.
      INSERT INTO organigrama.org_chart_person_override (version_id, person_id, role_id_override)
      VALUES (4, ${PS_A}, ${ROLE_OVR}), (3, ${PS_B}, ${ROLE_OVR});
      INSERT INTO organigrama.org_visual_relation_override (version_id, relation_id, assignment_status, assignment_label)
      SELECT 4, id, 'TEMPORAL', 'Encargo' FROM organigrama.org_visual_relation
      WHERE version_id = 4 AND parent_person_id = ${RAUL} AND child_person_id = ${OA};
    `);
      await db.query(read('migrations/037_org_chart_hierarchy_exception.sql'));
      await db.query(read('migrations/039_org_chart_relation_suppression.sql'));
      // Excepción ACTIVE: OA_EXC bajo Haider (gana a la versión).
      await db.query(`
      INSERT INTO organigrama.org_chart_hierarchy_exception
        (global_version_id, person_id, parent_person_id, status, batch_code, reason, activated_at)
      VALUES (4, ${OA_EXC}, ${HAIDER}, 'ACTIVE', 'exc-prueba', 'prueba', now());
    `);
    });

    afterAll(async () => {
      await db?.end();
    });

    it('punto de partida: las dos coordinaciones cuelgan de Raúl y nadie está oculto', async () => {
      expect(await childrenOf(RAUL)).toEqual(sortNum([HAIDER, OA, PS, DP]));
      expect(await childrenOf(PS)).toEqual(sortNum([PS_A, PS_B, PS_ORBIT]));
      expect(await childrenOf(OA)).toEqual(sortNum([OA_A, DUAL, PS_MOVED]));
      expect(await hidden()).toEqual([]);
    });

    describe('042: versión histórica congelada', () => {
      let hid: number;

      beforeAll(async () => {
        await runScript(
          read('migrations/042_org_chart_historico_diciembre_2026.sql'),
        );
        hid = await historicId();
      });

      it('crea una versión GLOBAL inactiva y bloqueada; la vigente sigue siendo la 4', async () => {
        const [v] = await rows(
          `SELECT is_active, is_locked, scope_type, period_label FROM organigrama.org_chart_version WHERE id = $1`,
          [hid],
        );
        expect(v).toEqual({
          is_active: false,
          is_locked: true,
          scope_type: 'GLOBAL',
          period_label: 'Diciembre 2026',
        });
        const [active] = await rows<{ id: string }>(
          `SELECT id::text FROM organigrama.org_chart_version WHERE is_active AND scope_type = 'GLOBAL'`,
        );
        expect(active.id).toBe('4');
      });

      it('sus aristas crudas son exactamente el mapa publicado (Planta y excepciones incluidas)', async () => {
        const diff = await rows(
          `(SELECT parent_person_id, child_person_id FROM organigrama.org_chart_effective_relations_published(4, ARRAY[]::bigint[])
            EXCEPT SELECT parent_person_id, child_person_id FROM organigrama.org_visual_relation WHERE version_id = $1)
           UNION ALL
           (SELECT parent_person_id, child_person_id FROM organigrama.org_visual_relation WHERE version_id = $1
            EXCEPT SELECT parent_person_id, child_person_id FROM organigrama.org_chart_effective_relations_published(4, ARRAY[]::bigint[]))`,
          [hid],
        );
        expect(diff).toEqual([]);
        expect(await rawChildrenOf(PS, hid)).toEqual(
          sortNum([PS_A, PS_B, PS_ORBIT]),
        );
        expect(await rawChildrenOf(HAIDER, hid)).toEqual([OA_EXC]);
        expect(await rawChildrenOf(RAUL, hid)).toEqual(
          sortNum([HAIDER, OA, PS, DP]),
        );
      });

      it('copia overrides y equipo por posición mapeados a las aristas nuevas', async () => {
        const po = await rows(
          `SELECT person_id::int, role_id_override::int FROM organigrama.org_chart_person_override WHERE version_id = $1`,
          [hid],
        );
        expect(po).toEqual([{ person_id: PS_A, role_id_override: ROLE_OVR }]);

        const ro = await rows(
          `SELECT r.parent_person_id::int p, r.child_person_id::int c, o.assignment_label
           FROM organigrama.org_visual_relation_override o
           JOIN organigrama.org_visual_relation r ON r.id = o.relation_id AND r.version_id = $1
           WHERE o.version_id = $1`,
          [hid],
        );
        expect(ro).toEqual([{ p: RAUL, c: OA, assignment_label: 'Encargo' }]);

        const pc = await rows(
          `SELECT r.parent_person_id::int p, r.child_person_id::int c, pc.child_person_id::int k
           FROM organigrama.org_visual_relation_position_child pc
           JOIN organigrama.org_visual_relation r ON r.id = pc.parent_relation_id AND r.version_id = $1
           WHERE pc.version_id = $1`,
          [hid],
        );
        expect(pc).toEqual([{ p: PS, c: PS_A, k: PS_POS }]);
      });

      it('es idempotente', async () => {
        await runScript(
          read('migrations/042_org_chart_historico_diciembre_2026.sql'),
        );
        const [{ n }] = await rows<{ n: number }>(
          `SELECT COUNT(*)::int n FROM organigrama.org_chart_version WHERE code = 'historico-diciembre-2026'`,
        );
        expect(n).toBe(1);
      });
    });

    describe('043: lote DRAFT', () => {
      beforeAll(async () => {
        await runScript(
          read(
            'migrations/043_retiro_proyeccion_social_desarrollo_profesional_draft.sql',
          ),
        );
      });

      it('crea dos supresiones DRAFT sobre las aristas reales de la vigente, sin cambiar nada visible', async () => {
        const drafts = await rows(
          `SELECT s.parent_person_id::int p, s.child_person_id::int c, s.status, s.global_version_id::int v,
                  r.version_id::int rv
           FROM organigrama.org_chart_relation_suppression s
           JOIN organigrama.org_visual_relation r ON r.id = s.relation_id
           WHERE s.batch_code = $1 ORDER BY 2`,
          [BATCH],
        );
        expect(drafts).toEqual([
          { p: RAUL, c: PS, status: 'DRAFT', v: 4, rv: 4 },
          { p: RAUL, c: DP, status: 'DRAFT', v: 4, rv: 4 },
        ]);
        expect(await childrenOf(RAUL)).toEqual(sortNum([HAIDER, OA, PS, DP]));
        expect(await hidden()).toEqual([]);
      });

      it('es idempotente', async () => {
        await runScript(
          read(
            'migrations/043_retiro_proyeccion_social_desarrollo_profesional_draft.sql',
          ),
        );
        const [{ n }] = await rows<{ n: number }>(
          `SELECT COUNT(*)::int n FROM organigrama.org_chart_relation_suppression WHERE batch_code = $1`,
          [BATCH],
        );
        expect(n).toBe(2);
      });
    });

    describe('activate-retiro-rama.sql', () => {
      // Activas que salen: PS, PS_A, PS_B, PS_C, PS_ORBIT, PS_POS, DP, DP_A, DP_B.
      const EXPECTED_LOST = sortNum([
        PS,
        PS_A,
        PS_B,
        PS_C,
        PS_ORBIT,
        PS_POS,
        DP,
        DP_A,
        DP_B,
      ]);

      it('rechaza cabezas aceptadas distintas de las del lote', async () => {
        await expect(
          runScript(
            opsScript('activate-retiro-rama', {
              batch: BATCH,
              actor: '1229',
              accept_hidden_roots: `${PS}`,
              expected_hidden: String(EXPECTED_LOST.length),
            }),
          ),
        ).rejects.toThrow(/cabezas del lote/);
        expect(await suppressionStatus()).toEqual(['DRAFT']);
      });

      it('rechaza un número esperado distinto y no publica nada', async () => {
        await expect(
          runScript(
            opsScript('activate-retiro-rama', {
              batch: BATCH,
              actor: '1229',
              accept_hidden_roots: `${DP},${PS}`,
              expected_hidden: '3',
            }),
          ),
        ).rejects.toThrow(/se esperaban 3/);
        expect(await suppressionStatus()).toEqual(['DRAFT']);
        expect(await childrenOf(RAUL)).toEqual(sortNum([HAIDER, OA, PS, DP]));
      });

      describe('con el lote ACTIVE', () => {
        beforeAll(async () => {
          await runScript(
            opsScript('activate-retiro-rama', {
              batch: BATCH,
              actor: '1229',
              accept_hidden_roots: `${PS},${DP}`,
              expected_hidden: String(EXPECTED_LOST.length),
            }),
          );
        });

        it('las dos coordinaciones ya no cuelgan de Raúl; las demás siguen', async () => {
          expect(await suppressionStatus()).toEqual(['ACTIVE']);
          expect(await childrenOf(RAUL)).toEqual(sortNum([HAIDER, OA]));
          expect(await childrenOf(OA)).toEqual(sortNum([OA_A, DUAL, PS_MOVED]));
          expect(await childrenOf(HAIDER)).toEqual([OA_EXC]);
        });

        it('registra a las personas activas retiradas', async () => {
          const [{ ids }] = await rows<{ ids: string[] }>(
            `SELECT accepted_unplaced_person_ids::text[] ids
             FROM organigrama.org_chart_relation_suppression WHERE batch_code = $1 LIMIT 1`,
            [BATCH],
          );
          expect(ids.map(Number)).toEqual(EXPECTED_LOST);
        });

        it('el conjunto oculto es la rama retirada, sin quien sigue visible por otra vía', async () => {
          const ids = await hidden();
          expect(ids).toEqual(sortNum([...EXPECTED_LOST, DP_INACTIVE]));
          expect(ids).not.toContain(DUAL); // sigue bajo OA
          expect(ids).not.toContain(PS_MOVED); // Orbit lo pasó a OA
        });

        it('la versión histórica conserva las coordinaciones (lectura cruda)', async () => {
          const hid = await historicId();
          expect(await rawChildrenOf(RAUL, hid)).toEqual(
            sortNum([HAIDER, OA, PS, DP]),
          );
          expect(await rawChildrenOf(DP, hid)).toEqual(sortNum([DP_A, DUAL]));
        });

        it('la 042 no rehace la foto con el lote ACTIVE', async () => {
          await db.query(
            `UPDATE organigrama.org_chart_version SET code = 'historico-diciembre-2026-prueba' WHERE code = 'historico-diciembre-2026'`,
          );
          try {
            await expect(
              runScript(
                read('migrations/042_org_chart_historico_diciembre_2026.sql'),
              ),
            ).rejects.toThrow(/ya está ACTIVE/);
          } finally {
            await db.query(
              `UPDATE organigrama.org_chart_version SET code = 'historico-diciembre-2026' WHERE code = 'historico-diciembre-2026-prueba'`,
            );
          }
        });

        it('no toca relaciones, Core ni Planta', async () => {
          const [{ n }] = await rows<{ n: number }>(
            `SELECT COUNT(*)::int n FROM organigrama.org_visual_relation
             WHERE version_id = 4 AND parent_person_id = ${RAUL} AND child_person_id IN (${PS}, ${DP}) AND is_active`,
          );
          expect(n).toBe(2);
          const planta = await rows(
            `SELECT person_id::int, parent_person_id::int FROM core.planta_org_override ORDER BY 1`,
          );
          expect(planta).toEqual([
            { person_id: PS_ORBIT, parent_person_id: PS },
            { person_id: PS_MOVED, parent_person_id: OA },
          ]);
        });
      });

      describe('tras retirar el lote', () => {
        beforeAll(async () => {
          await runScript(
            opsScript('retire', {
              batch: BATCH,
              actor: '1229',
              reason: 'Prueba de reversión',
            }),
          );
        });

        it('las coordinaciones vuelven y nadie queda oculto', async () => {
          expect(await suppressionStatus()).toEqual(['RETIRED']);
          expect(await childrenOf(RAUL)).toEqual(sortNum([HAIDER, OA, PS, DP]));
          expect(await hidden()).toEqual([]);
        });
      });
    });
  },
);
