/**
 * Servidor HTTP del renderizador, de punta a punta (con Chromium real):
 * autenticación, admisión, formato, tamaño, contrato, fotos y PDF.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { arrancar, clavesPrueba, configPrueba, formulario, modeloConGrupos, modeloMinimo, PNG_1X1, token } from './ayudas';

const { privada, rutaPublica } = clavesPrueba();
let srv: Awaited<ReturnType<typeof arrancar>>;
const auth = () => ({ Authorization: `Bearer ${token(privada)}` });
const enviar = (cuerpo: BodyInit, cabeceras: Record<string, string> = auth()) => fetch(`${srv.url}/v1/render`, { method: 'POST', headers: cabeceras, body: cuerpo });

before(async () => {
  srv = await arrancar(configPrueba(rutaPublica, { maxBytes: 256 * 1024, maxFotoLado: 2000 }));
});
after(() => srv.cerrar());

test('salud sin autenticación y sin datos personales', async () => {
  const r = await fetch(`${srv.url}/salud`);
  assert.equal(r.status, 200);
  const j = (await r.json()) as Record<string, unknown>;
  assert.equal(j.estado, 'ok');
  assert.equal(r.headers.get('cache-control'), 'no-store');
});

test('sin token → 401 y no se lee el cuerpo', async () => {
  const r = await enviar(formulario(modeloMinimo()), {});
  assert.equal(r.status, 401);
  assert.equal(((await r.json()) as { codigo: string }).codigo, 'PDF_NO_AUTENTICADO');
});

test('identidad no autorizada → 403', async () => {
  const r = await enviar(formulario(modeloMinimo()), { Authorization: `Bearer ${token(privada, { email: 'intruso@local.test' })}` });
  assert.equal(r.status, 403);
});

test('ruta y método no previstos', async () => {
  assert.equal((await fetch(`${srv.url}/v1/render`, { headers: auth() })).status, 405);
  assert.equal((await fetch(`${srv.url}/../etc/passwd`)).status, 404);
});

test('JSON en lugar de multipart → 415', async () => {
  const r = await enviar(JSON.stringify({ a: 1 }), { ...auth(), 'Content-Type': 'application/json' });
  assert.equal(r.status, 415);
});

test('cuerpo mayor que el límite → 413', async () => {
  const fd = formulario(modeloMinimo(), {}, (f) => f.append('relleno', new Blob([new Uint8Array(400 * 1024)]), 'x'));
  const r = await enviar(fd).catch((e: unknown) => e);
  // Si el servidor corta la subida antes de responder, fetch puede fallar: también es rechazo.
  if (r instanceof Response) assert.equal(r.status, 413);
  else assert.ok(r instanceof Error);
});

test('multipart sin la parte «solicitud» o JSON roto → 400', async () => {
  const sin = new FormData();
  sin.append('otra', 'x');
  assert.equal((await enviar(sin)).status, 400);
  const roto = new FormData();
  roto.append('solicitud', '{no es json');
  assert.equal((await enviar(roto)).status, 400);
});

test('contrato incumplido → 400 con la ruta del campo, sin datos', async () => {
  const m = modeloMinimo();
  m.coordinaciones[0].seccion.icono = 'https://169.254.169.254/latest';
  const r = await enviar(formulario(m));
  assert.equal(r.status, 400);
  const j = (await r.json()) as { codigo: string; mensaje: string };
  assert.equal(j.codigo, 'PDF_SOLICITUD_INVALIDA');
  assert.match(j.mensaje, /seccion\.icono/);
  assert.ok(!j.mensaje.includes('169.254'));
});

test('PDF válido; foto PNG incrustada; foto inválida, foto gigante y foto no anunciada descartadas', async () => {
  const bomba = Buffer.from(PNG_1X1);
  bomba.writeUInt32BE(50000, 16);
  bomba.writeUInt32BE(50000, 20);
  const fd = formulario(modeloMinimo(), { '4': { bytes: PNG_1X1 }, '3': { bytes: Buffer.from('<svg onload=alert(1)>') }, '2': { bytes: bomba } }, (f) =>
    f.append('foto', new Blob([new Uint8Array(PNG_1X1)]), '1'),
  );
  const r = await enviar(fd, { ...auth(), 'X-Request-Id': 'prueba-servidor-0001' });
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.equal(r.headers.get('x-request-id'), 'prueba-servidor-0001');
  const pdf = Buffer.from(await r.arrayBuffer());
  assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-');
  assert.equal(r.headers.get('x-pdf-fotos'), '1');
  assert.equal(r.headers.get('x-pdf-fotos-danadas'), '3');
  assert.equal(r.headers.get('x-pdf-solicitudes-bloqueadas'), '0');
  assert.ok(Number(r.headers.get('x-pdf-paginas')) >= 1);
});

test('concurrencia: con 1 turno, una segunda solicitud simultánea → 429; misma X-Request-Id → 409', async () => {
  const lenta = await arrancar(configPrueba(rutaPublica, { maxActivos: 2 }));
  const unica = await arrancar(configPrueba(rutaPublica, { maxActivos: 1 }));
  try {
    const [a, b] = await Promise.all([
      fetch(`${unica.url}/v1/render`, { method: 'POST', headers: auth(), body: formulario(modeloMinimo()) }),
      new Promise((r) => setTimeout(r, 50)).then(() => fetch(`${unica.url}/v1/render`, { method: 'POST', headers: auth(), body: formulario(modeloMinimo()) })),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 429]);
    await Promise.all([a.arrayBuffer(), b.arrayBuffer()]);

    const id = { ...auth(), 'X-Request-Id': 'duplicada-000001' };
    const [c, d] = await Promise.all([
      fetch(`${lenta.url}/v1/render`, { method: 'POST', headers: id, body: formulario(modeloMinimo()) }),
      new Promise((r) => setTimeout(r, 50)).then(() => fetch(`${lenta.url}/v1/render`, { method: 'POST', headers: id, body: formulario(modeloMinimo()) })),
    ]);
    assert.deepEqual([c.status, d.status].sort(), [200, 409]);
    await Promise.all([c.arrayBuffer(), d.arrayBuffer()]);
  } finally {
    await lenta.cerrar();
    await unica.cerrar();
  }
});

test('tras errores y cancelaciones, el contador de activos vuelve a 0', async () => {
  const control = new AbortController();
  const p = fetch(`${srv.url}/v1/render`, { method: 'POST', headers: auth(), body: formulario(modeloMinimo()), signal: control.signal }).catch(() => null);
  setTimeout(() => control.abort(), 150);
  await p;
  // Se espera la CONDICIÓN (turno liberado), no un tiempo fijo: antes se
  // dormía 500 ms y con la CPU saturada el turno aún no se había liberado,
  // lo que además hacía fallar en cascada las dos pruebas siguientes (fase
  // 7.3). Esta prueba comprueba que el contador no se pierde; la rapidez de
  // la cancelación la comprueba, de forma determinista, cancelacion.test.ts.
  const limite = Date.now() + 10_000;
  let activos = -1;
  while (Date.now() < limite) {
    activos = ((await (await fetch(`${srv.url}/salud`)).json()) as { activos: number }).activos;
    if (activos === 0) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.equal(activos, 0);
  const r = await enviar(formulario(modeloMinimo()));
  assert.equal(r.status, 200);
  await r.arrayBuffer();
});

test('GET /v1/estado exige identidad: sin token 401, otra identidad 403, válida 200', async () => {
  assert.equal((await fetch(`${srv.url}/v1/estado`)).status, 401);
  assert.equal((await fetch(`${srv.url}/v1/estado`, { headers: { Authorization: `Bearer ${token(privada, { email: 'intruso@local.test' })}` } })).status, 403);
  const r = await fetch(`${srv.url}/v1/estado`, { headers: auth() });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { estado: 'ok', ocupado: false });
});

test('render con grupos funcionales: PDF sin avisos de maquetación (fase 7.1)', async () => {
  const r = await enviar(formulario(modeloConGrupos()));
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal(r.headers.get('x-pdf-avisos'), '0');
  assert.equal(r.headers.get('x-pdf-solicitudes-bloqueadas'), '0');
  assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0, 5).toString('latin1'), '%PDF-');
});
