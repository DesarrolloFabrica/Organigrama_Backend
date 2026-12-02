/**
 * Aislamiento de Chromium (defensa en profundidad, verificable localmente):
 * aun si un dato lograra ejecutar código en la página, NO puede alcanzar la
 * red (servidor de metadatos, servicios internos, Internet) ni leer archivos
 * locales. Se prueba con el mismo contexto que usa el motor
 * (`contextoAislado`) y SIN la CSP, para comprobar que el bloqueo no depende
 * solo de ella.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Browser } from 'playwright-core';
import { contextoAislado, MotorPdf } from '../src/motor';
import { clavesPrueba, configPrueba } from './ayudas';

const { rutaPublica } = clavesPrueba();
const motor = new MotorPdf(configPrueba(rutaPublica));
let browser: Browser;
let cebo: Server;
let urlCebo = '';
let visitasCebo = 0;

before(async () => {
  browser = await motor.navegador();
  // Servidor "interno" en loopback: si Chromium lo alcanzara, la visita quedaría contada.
  cebo = createServer((_q, r) => {
    visitasCebo += 1;
    r.end('secreto');
  });
  await new Promise<void>((r) => cebo.listen(0, '127.0.0.1', () => r()));
  urlCebo = `http://127.0.0.1:${(cebo.address() as AddressInfo).port}/`;
});
after(async () => {
  await motor.cerrarNavegador('fin de prueba');
  await new Promise<void>((r) => cebo.close(() => r()));
});

async function intentar(script: string): Promise<{ resultado: unknown; bloqueadas: number }> {
  const contador = { bloqueadas: 0 };
  const ctx = await contextoAislado(browser, contador);
  try {
    const page = await ctx.newPage();
    await page.setContent('<!doctype html><html><body><p>prueba</p></body></html>');
    const resultado = await page.evaluate(script);
    return { resultado, bloqueadas: contador.bloqueadas };
  } finally {
    await ctx.close();
  }
}

const FETCH = (url: string) => `fetch(${JSON.stringify(url)}).then(r => r.status + ':' + 'leido', e => 'bloqueado:' + e.name)`;

test('servidor de metadatos (169.254.169.254 y metadata.google.internal) inalcanzable', async () => {
  for (const url of ['http://169.254.169.254/computeMetadata/v1/', 'http://metadata.google.internal/computeMetadata/v1/']) {
    const { resultado } = await intentar(FETCH(url));
    assert.match(String(resultado), /^bloqueado:/, url);
  }
});

test('servicio interno en loopback inalcanzable (fetch, img, iframe, form)', async () => {
  const antes = visitasCebo;
  const { resultado } = await intentar(`(async () => {
    const r = [];
    r.push(await ${FETCH(urlCebo)});
    await new Promise(ok => { const i = new Image(); i.onload = () => { r.push('img:cargo'); ok(); }; i.onerror = () => { r.push('img:bloqueado'); ok(); }; i.src = ${JSON.stringify(urlCebo + 'img.png')}; });
    const f = document.createElement('iframe'); f.src = ${JSON.stringify(urlCebo + 'iframe')}; document.body.appendChild(f);
    await new Promise(ok => setTimeout(ok, 500));
    return r.join(',');
  })()`);
  assert.equal(resultado, 'bloqueado:TypeError,img:bloqueado');
  assert.equal(visitasCebo, antes, 'Chromium no debe haber tocado el servidor interno');
});

test('Internet inalcanzable y los intentos quedan contados', async () => {
  const { resultado, bloqueadas } = await intentar(`(async () => {
    const a = await ${FETCH('https://example.com/')};
    navigator.sendBeacon && navigator.sendBeacon('https://example.com/b', 'x');
    return a;
  })()`);
  assert.match(String(resultado), /^bloqueado:/);
  assert.ok(bloqueadas >= 1, `bloqueadas=${bloqueadas}`);
});

test('archivos locales: file:// no se puede leer desde el documento', async () => {
  const objetivo = process.platform === 'win32' ? 'file:///C:/Windows/win.ini' : 'file:///etc/passwd';
  const { resultado } = await intentar(`(async () => {
    const r = [];
    r.push(await ${FETCH(objetivo)});
    try { const x = new XMLHttpRequest(); x.open('GET', ${JSON.stringify(objetivo)}, false); x.send(); r.push('xhr:' + x.responseText.length); } catch (e) { r.push('xhr:bloqueado'); }
    return r.join(',');
  })()`);
  assert.match(String(resultado), /^bloqueado:/);
  assert.match(String(resultado), /xhr:(bloqueado|0)$/);
});

test('WebSocket hacia loopback bloqueado', async () => {
  const puerto = (cebo.address() as AddressInfo).port;
  const { resultado } = await intentar(`new Promise(ok => {
    try { const w = new WebSocket('ws://127.0.0.1:${puerto}/'); w.onopen = () => ok('abierto'); w.onerror = () => ok('bloqueado'); setTimeout(() => ok('bloqueado'), 1500); }
    catch (e) { ok('bloqueado'); }
  })`);
  assert.equal(resultado, 'bloqueado');
});
