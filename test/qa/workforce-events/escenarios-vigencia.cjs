// QA de novedades vigentes. Solo base QA local `organigrama_qa_novedades` (sintética).
// Uso (desde la raíz del backend): QA_PG_PASSWORD=... node test/qa/workforce-events/escenarios-vigencia.cjs
// Requiere: 3013 = esta rama y 3014 = 76e6a95, ambos con DB_NAME=organigrama_qa_novedades.
const { Client } = require('pg');

const DB = { host: '127.0.0.1', port: 5436, user: 'qa', password: process.env.QA_PG_PASSWORD, database: 'organigrama_qa_novedades' };
const PORTS = { fix: 3013, desplegado: 3014 };
const TAG = 'QA-NOVEDADES';

const bogotaToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const d = (offset) => {
  const t = new Date(`${bogotaToday}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + offset);
  return t.toISOString().slice(0, 10);
};

async function api(port, path, token, body) {
  const res = await fetch(`http://localhost:${port}/api${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${port} ${path} → ${res.status}`);
  return res.json();
}

function flatten(node, out = new Map()) {
  if (!node) return out;
  out.set(String(node.id), node);
  for (const c of node.children ?? []) flatten(c, out);
  return out;
}

async function snapshot(port, token, leaderId) {
  const team = await api(port, `/org-chart/team/${leaderId}`, token);
  return flatten(team.root ?? team.node ?? team);
}

function badge(node) {
  const e = node?.current_workforce_event;
  if (!e) return '—';
  const extra = (node.current_workforce_event_count ?? 1) > 1 ? ` +${node.current_workforce_event_count - 1}` : '';
  return `${e.eventTypeName}${extra} (${e.status} ${e.startDate}…${e.endDate ?? 'null'})`;
}

(async () => {
  const db = new Client(DB);
  await db.connect();
  await db.query(`DELETE FROM workforce_events.event WHERE observation LIKE $1`, [`${TAG}%`]);

  const tokens = {};
  for (const [k, port] of Object.entries(PORTS)) {
    tokens[k] = (await api(port, '/auth/dev-login', null, { email: 'qa_sintetico_directora@cun.edu.co' })).accessToken;
  }

  // Líder con al menos 10 reportes directos reales en QA
  const { rows: [leader] } = await db.query(`
    SELECT r.parent_person_id::text AS id, count(*) n
    FROM core.org_chart_relation r JOIN core.person p ON p.id = r.person_id
    WHERE r.parent_person_id IS NOT NULL
    GROUP BY 1 HAVING count(*) >= 10 ORDER BY count(*) DESC LIMIT 1`).catch(() => ({ rows: [] }));
  let leaderId = leader?.id;
  let members;
  if (!leaderId) {
    // respaldo: tomar el árbol del líder 900100 y sus nodos visibles
    leaderId = '900100';
  }
  const base = await snapshot(PORTS.fix, tokens.fix, leaderId);
  members = [...base.values()].filter((n) => n.nodeKind !== 'vacancy' && String(n.id) !== String(leaderId)).slice(0, 18).map((n) => String(n.id));
  if (members.length < 18) throw new Error(`solo ${members.length} personas bajo ${leaderId}`);

  const [A, B, C, D, E, F, G, H, I, J, K, L, M, N, O, P, Q, R] = members;
  const T = { INCAP: 26, LIC: 23, PERM: 24, PREM: 6, OTRO: 27 };
  const ins = async (person, type, status, start, end, label) => {
    const { rows: [r] } = await db.query(
      `INSERT INTO workforce_events.event (event_type_id, observation, created_by_person_id, person_id, status, start_date, end_date, start_time, end_time)
       VALUES ($1, $2, $3, $4, $5, $6, $7, '08:00', '17:00') RETURNING id`,
      [type, `${TAG} ${label}`, person, person, status, start, end]);
    return r.id;
  };

  const ids = {};
  ids.A = await ins(A, T.INCAP, 'APPROVED', d(-3), d(3), 'incapacidad vigente');
  await ins(B, T.INCAP, 'TAKEN', d(-5), d(-1), 'incapacidad terminó ayer');
  await ins(C, T.INCAP, 'APPROVED', d(-2), d(0), 'incapacidad termina hoy');
  await ins(D, T.OTRO, 'APPROVED', d(5), d(15), 'vacaciones futuras');
  ids.E = await ins(E, T.OTRO, 'APPROVED', d(-1), d(10), 'vacaciones vigentes');
  await ins(F, T.PERM, 'CANCELLED', d(0), d(0), 'permiso cancelado');
  // G: sin ausencias
  await ins(H, T.INCAP, 'TAKEN', d(-10), d(-1), 'varias: incapacidad terminada');
  await ins(H, T.PREM, 'APPROVED', d(0), d(0), 'varias: permiso hoy');
  await ins(H, T.LIC, 'PENDING', d(-1), d(2), 'varias: licencia pendiente');
  await ins(H, T.PERM, 'CANCELLED', d(0), d(0), 'varias: permiso cancelado');
  ids.I = await ins(I, T.INCAP, 'TAKEN', d(-82), null, 'caso real: inicio sin fin');
  await ins(I, T.INCAP, 'TAKEN', d(-78), d(-77), 'caso real: incapacidad posterior');
  await ins(I, T.PERM, 'TAKEN', d(-14), d(-8), 'caso real: permiso no remunerado');
  await ins(J, T.PERM, 'APPROVED', d(0), null, 'inicio hoy sin fin');
  ids.K = await ins(K, T.INCAP, 'TAKEN', d(-20), null, 'incapacidad indeterminada sin posterior');
  await ins(L, T.INCAP, 'APPROVED', d(-15), null, 'incapacidad indeterminada + cita de otro tipo');
  await ins(L, T.PERM, 'TAKEN', d(-3), d(-3), 'permiso de otro tipo posterior');
  // Cierre inferido (regla provisional): solo una posterior APPROVED/TAKEN ya iniciada cierra la abierta.
  ids.M = await ins(M, T.INCAP, 'TAKEN', d(-10), null, 'abierta + posterior pendiente');
  await ins(M, T.INCAP, 'PENDING', d(-2), d(3), 'posterior pendiente ya iniciada');
  ids.N = await ins(N, T.INCAP, 'TAKEN', d(-10), null, 'abierta + posterior futura');
  await ins(N, T.INCAP, 'APPROVED', d(5), d(8), 'posterior aprobada futura');
  ids.O = await ins(O, T.INCAP, 'TAKEN', d(-10), null, 'abierta + posteriores cancelada y rechazada');
  await ins(O, T.INCAP, 'CANCELLED', d(-3), d(-1), 'posterior cancelada');
  await ins(O, T.INCAP, 'REJECTED', d(-2), d(-2), 'posterior rechazada');
  ids.P = await ins(P, T.INCAP, 'TAKEN', d(-10), null, 'abierta + posterior aprobada ya iniciada');
  await ins(P, T.INCAP, 'APPROVED', d(-3), d(-1), 'posterior aprobada iniciada');
  ids.Q = await ins(Q, T.INCAP, 'TAKEN', d(-10), null, 'abierta + posterior tomada vigente');
  await ins(Q, T.INCAP, 'TAKEN', d(-1), d(2), 'posterior tomada vigente');
  ids.R = await ins(R, T.INCAP, 'TAKEN', d(-10), null, 'abierta + posterior no tomada');
  await ins(R, T.INCAP, 'NOT_TAKEN', d(-2), d(-1), 'posterior no tomada');

  const expected1 = { A: true, B: false, C: true, D: false, E: true, F: false, G: false, H: true, I: false, J: true, K: true, L: true };
  const people = { A, B, C, D, E, F, G, H, I, J, K, L };
  const labels = {
    A: 'Incapacidad vigente', B: 'Incapacidad terminó ayer', C: 'Incapacidad termina hoy', D: 'Vacaciones futuras',
    E: 'Vacaciones vigentes', F: 'Permiso cancelado', G: 'Sin ausencias', H: 'Varias novedades (1 terminada, 1 hoy, 1 pendiente, 1 cancelada)',
    I: 'Caso real reproducido (inicio sin fin)', J: 'Inicio hoy sin fin', K: 'Incapacidad sin fin y sin posterior (no se oculta)', L: 'Incapacidad sin fin + novedad posterior de otro tipo',
  };

  let fails = 0;
  const report = async (titulo, expected, extraCheck) => {
    const snaps = {};
    for (const [k, port] of Object.entries(PORTS)) snaps[k] = await snapshot(port, tokens[k], leaderId);
    console.log(`\n=== ${titulo} (hoy Bogotá ${bogotaToday})`);
    for (const key of Object.keys(people)) {
      const nf = snaps.fix.get(people[key]);
      const nd = snaps.desplegado.get(people[key]);
      const shown = !!nf?.current_workforce_event;
      const ok = shown === expected[key];
      if (!ok) fails++;
      console.log(`${ok ? 'OK ' : 'FALLA'} ${key} ${labels[key].padEnd(70)} esperado=${expected[key] ? 'visible' : 'oculto '} | corrección: ${badge(nf)} | desplegado: ${badge(nd)}`);
    }
    if (extraCheck) await extraCheck(snaps);
  };

  await report('Fase A — datos iniciales', expected1, async (snaps) => {
    const h = snaps.fix.get(H);
    const okCount = h?.current_workforce_event_count === 2;
    if (!okCount) fails++;
    console.log(`${okCount ? 'OK ' : 'FALLA'} H cuenta vigentes = ${h?.current_workforce_event_count} (esperado 2: permiso hoy + licencia pendiente)`);
    const hist = await api(PORTS.fix, `/org-chart/person/${I}/workforce-events`, tokens.fix);
    const cur = hist.items.filter((x) => x.isCurrent).length;
    if (cur !== 0) fails++;
    console.log(`${cur === 0 ? 'OK ' : 'FALLA'} I ficha: ${hist.items.length} novedades, ${cur} marcadas «vigente» (esperado 0)`);

    // La incapacidad ABIERTA de cada persona: ¿sigue vigente? (árbol: id del evento entre vigentes; ficha: isCurrent)
    const abiertas = [
      ['M', M, ids.M, true, 'posterior PENDIENTE ya iniciada no cierra'],
      ['N', N, ids.N, true, 'posterior APROBADA FUTURA no cierra antes de tiempo'],
      ['O', O, ids.O, true, 'posteriores CANCELADA y RECHAZADA no cierran'],
      ['P', P, ids.P, false, 'posterior APROBADA ya iniciada sí cierra'],
      ['Q', Q, ids.Q, false, 'posterior TOMADA ya iniciada sí cierra (se ve la nueva)'],
      ['R', R, ids.R, true, 'posterior NO TOMADA no cierra'],
    ];
    for (const [key, person, eventId, expectedOpen, desc] of abiertas) {
      const h = await api(PORTS.fix, `/org-chart/person/${person}/workforce-events`, tokens.fix);
      const item = h.items.find((x) => x.id === eventId);
      const node = snaps.fix.get(person);
      const okItem = item?.isCurrent === expectedOpen;
      if (!okItem) fails++;
      console.log(`${okItem ? 'OK ' : 'FALLA'} ${key} ${desc.padEnd(58)} abierta vigente=${item?.isCurrent} (esperado ${expectedOpen}) | tarjeta: ${badge(node)} | desplegado: ${badge(snaps.desplegado.get(person))}`);
    }
    // N: la futura no debe aparecer todavía; la abierta sí. En el árbol, N muestra solo 1 vigente.
    const nNode = snaps.fix.get(N);
    const okN = nNode?.current_workforce_event_count === 1 && nNode?.current_workforce_event?.id === ids.N;
    if (!okN) fails++;
    console.log(`${okN ? 'OK ' : 'FALLA'} N tarjeta muestra la abierta (count=${nNode?.current_workforce_event_count})`);
    // P: la abierta cerrada y la posterior ya terminó → sin tarjeta
    const okP = !snaps.fix.get(P)?.current_workforce_event;
    if (!okP) fails++;
    console.log(`${okP ? 'OK ' : 'FALLA'} P sin indicador (abierta cerrada por posterior aprobada ya terminada)`);
  });

  // Fase B — cambios hechos "en Orbit" (escrituras directas en la base QA)
  await db.query(`UPDATE workforce_events.event SET end_date = $1, status = 'TAKEN' WHERE id = $2`, [d(-1), ids.A]); // Orbit acorta la incapacidad
  await db.query(`UPDATE workforce_events.event SET status = 'CANCELLED' WHERE id = $1`, [ids.E]); // Orbit cancela las vacaciones
  await ins(G, T.INCAP, 'APPROVED', d(0), d(1), 'nueva incapacidad registrada en Orbit');
  await db.query(`UPDATE workforce_events.event SET end_date = $1 WHERE id = $2`, [d(-82), ids.I]); // Orbit completa la fecha fin
  await db.query(`UPDATE workforce_events.event SET end_date = $1 WHERE id = $2`, [d(-1), ids.K]); // Orbit cierra la indeterminada
  const expected2 = { ...expected1, A: false, E: false, G: true, K: false };
  await report('Fase B — tras actualizar en Orbit (sin reiniciar backend)', expected2);

  await db.query(`DELETE FROM workforce_events.event WHERE observation LIKE $1`, [`${TAG}%`]);
  await db.end();
  console.log(`\nResultado: ${fails === 0 ? 'TODO OK' : `${fails} FALLAS`}`);
  process.exit(fails === 0 ? 0 : 1);
})().catch((e) => { console.error('ERR', e); process.exit(2); });
