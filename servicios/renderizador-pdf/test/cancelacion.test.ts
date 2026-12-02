/**
 * Regresión (fase 7.3): la cancelación del backend nunca se pierde.
 *
 * Defecto encontrado: si la solicitud se cancelaba MIENTRAS se creaba el
 * contexto aislado de Chromium, el aviso de cancelación no tenía contexto que
 * cerrar y el documento se generaba completo, reteniendo el turno (con 1
 * turno, el renderizador respondía 429 a las solicitudes siguientes). Con
 * carga de CPU esa ventana se alarga: era la causa de las pruebas
 * intermitentes de servidor.test.ts. Y una solicitud ya cancelada abría
 * Chromium antes de descartarse.
 *
 * Las pruebas son deterministas: la ventana se reproduce retrasando la
 * creación del contexto, sin depender de la carga de la máquina.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Browser } from 'playwright-core';
import { MotorPdf } from '../src/motor';
import { clavesPrueba, configPrueba, modeloMinimo } from './ayudas';

const { rutaPublica } = clavesPrueba();
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
const cancelado = (e: unknown) => (e as { codigo?: string }).codigo === 'PDF_CANCELADO';

test('solicitud ya cancelada: se descarta sin abrir Chromium ni generar el documento', async () => {
  const motor = new MotorPdf(configPrueba(rutaPublica));
  try {
    const control = new AbortController();
    control.abort();
    await assert.rejects(motor.generar({ modelo: modeloMinimo(), fotos: new Map(), senal: control.signal }), cancelado);
    assert.deepEqual(motor.estado(), { navegadorAbierto: false, documentos: 0 });
  } finally {
    await motor.cerrarNavegador('fin de prueba');
  }
});

test('cancelación mientras se crea el contexto aislado: se respeta (no se genera el documento)', async () => {
  const motor = new MotorPdf(configPrueba(rutaPublica));
  try {
    const browser: Browser = await motor.navegador();
    // Ventana del defecto, ampliada de forma determinista: el contexto tarda 400 ms en crearse.
    const original = browser.newContext.bind(browser);
    let contextos = 0;
    browser.newContext = (async (...args: Parameters<Browser['newContext']>) => {
      contextos += 1;
      await esperar(400);
      return original(...args);
    }) as Browser['newContext'];
    const control = new AbortController();
    const t0 = Date.now();
    const p = motor.generar({ modelo: modeloMinimo(), fotos: new Map(), senal: control.signal });
    await esperar(100); // dentro de la creación del contexto
    control.abort();
    await assert.rejects(p, cancelado);
    const ms = Date.now() - t0;
    assert.equal(contextos, 1);
    assert.equal(motor.estado().documentos, 0, 'no debe contarse un documento generado');
    // Se libera al terminar de crearse el contexto (400 ms), no tras un render completo.
    assert.ok(ms < 400 + 1500, `liberado en ${ms} ms`);
    // El contexto creado tras la cancelación se cierra: el navegador queda sin contextos.
    assert.equal(browser.contexts().length, 0);
  } finally {
    await motor.cerrarNavegador('fin de prueba');
  }
});
