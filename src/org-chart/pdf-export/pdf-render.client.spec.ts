/**
 * Cliente del renderizador: formato de la solicitud, identidad, validación
 * de la respuesta y traducción de fallos a códigos cortos. SIN reintentos.
 * Se usa un `fetch` simulado: el servicio real se prueba en
 * servicios/renderizador-pdf y de punta a punta en QA.
 */
import { generateKeyPairSync } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PdfDocumentModel } from './pdf-document.model';
import type { PdfExportConfig } from './pdf-export.config';
import type { PdfDocentesModel } from './pdf-docentes.builder';
import {
  CONTRATO_RENDER,
  CONTRATO_RENDER_DOCENTES,
  PdfRenderClient,
  PdfRenderError,
} from './pdf-render.client';
import { ProveedorTokenRender } from './pdf-render-token';

const dir = mkdtempSync(join(tmpdir(), 'cliente-render-'));
const rutaPrivada = join(dir, 'privada.pem');
writeFileSync(
  rutaPrivada,
  generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    type: 'pkcs8',
    format: 'pem',
  }),
);

const CONFIG: PdfExportConfig = {
  renderUrl: 'http://127.0.0.1:3040',
  renderAuth: 'clave-local',
  renderAudiencia: 'http://renderizador.local',
  renderClavePrivada: rutaPrivada,
  renderInvocador: 'organigrama-backend@local.test',
  renderTimeoutMs: 5_000,
  renderMaxBytes: 2 * 1024 * 1024,
  renderMaxRespuestaBytes: 1024 * 1024,
  renderDiagnostico: false,
  maxConcurrentRenders: 1,
  maxQueue: 2,
  photoTimeoutMs: 4_000,
  photoTotalBudgetMs: 45_000,
  photoMaxBytes: 5 * 1024 * 1024,
  photoConcurrency: 4,
  photoAllowedHosts: [],
  photoGoogleVariants: false,
};

const MODELO = { total: 2, coordinaciones: [] } as unknown as PdfDocumentModel;
const PDF = Buffer.from('%PDF-1.7\n…\n%%EOF');

function respuestaPdf(cuerpo: Buffer = PDF, cabeceras: Record<string, string> = {}) {
  return new Response(new Uint8Array(cuerpo), {
    status: 200,
    headers: {
      'content-type': 'application/pdf',
      'x-pdf-contrato': CONTRATO_RENDER,
      'x-pdf-paginas': '16',
      'x-pdf-fotos': '1',
      'x-pdf-fotos-danadas': '0',
      'x-pdf-avisos': '0',
      'x-pdf-solicitudes-bloqueadas': '0',
      'x-pdf-ms-fotos': '10',
      'x-pdf-ms-render': '900',
      ...cabeceras,
    },
  });
}

function cliente(responder: (url: string, init: RequestInit) => Promise<Response>) {
  const llamadas: Array<{ url: string; init: RequestInit }> = [];
  const f = jest.fn((url: string, init: RequestInit) => {
    llamadas.push({ url, init });
    return responder(url, init);
  });
  return {
    c: new PdfRenderClient(new ProveedorTokenRender(), f as unknown as typeof fetch),
    f,
    llamadas,
  };
}

/** El cliente envía el multipart YA serializado: se vuelve a leer como FormData. */
function formulario(init: RequestInit): Promise<FormData> {
  const h = init.headers as Record<string, string>;
  expect(h['Content-Type']).toMatch(/^multipart\/form-data; boundary=/);
  expect(init.body).toBeInstanceOf(Uint8Array);
  return new Response(init.body as Uint8Array, {
    headers: { 'content-type': h['Content-Type'] },
  }).formData();
}

const foto = (n: number) => ({ bytes: Buffer.alloc(n, 1), contentType: 'image/jpeg' });

async function codigoDe(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(PdfRenderError);
    return (e as PdfRenderError).codigoAuditoria;
  }
  throw new Error('se esperaba un error');
}

describe('PdfRenderClient · docentes (organigrama-pdf-docentes/1)', () => {
  const DOCENTES = { tipo: 'docentes', totalDocentes: 0 } as unknown as PdfDocentesModel;

  it('envía el contrato de docentes sin fotos y acepta la respuesta de ese contrato', async () => {
    const { c, llamadas } = cliente(() =>
      Promise.resolve(
        respuestaPdf(PDF, { 'x-pdf-contrato': CONTRATO_RENDER_DOCENTES, 'x-pdf-fotos': '0' }),
      ),
    );
    const r = await c.generar(CONFIG, {
      modelo: DOCENTES,
      contrato: CONTRATO_RENDER_DOCENTES,
      fotos: new Map(),
      grandes: new Set(),
    });
    expect(r.pdf.equals(PDF)).toBe(true);
    const fd = await formulario(llamadas[0].init);
    const sol = JSON.parse(fd.get('solicitud') as string) as Record<string, unknown>;
    expect(sol.contrato).toBe(CONTRATO_RENDER_DOCENTES);
    expect(sol.fotos).toEqual({});
    expect(fd.getAll('foto')).toHaveLength(0);
  });

  it('rechaza fotos antes de llamar al renderizador', async () => {
    const { c, f } = cliente(() => Promise.resolve(respuestaPdf()));
    expect(
      await codigoDe(
        c.generar(CONFIG, {
          modelo: DOCENTES,
          contrato: CONTRATO_RENDER_DOCENTES,
          fotos: new Map([['7', foto(100)]]),
          grandes: new Set(),
        }),
      ),
    ).toBe('PDF_RENDER_CONTRACT_REJECTED');
    expect(f).not.toHaveBeenCalled();
  });

  it('una respuesta con el contrato del organigrama no se acepta como PDF de docentes', async () => {
    const { c } = cliente(() => Promise.resolve(respuestaPdf()));
    expect(
      await codigoDe(
        c.generar(CONFIG, {
          modelo: DOCENTES,
          contrato: CONTRATO_RENDER_DOCENTES,
          fotos: new Map(),
          grandes: new Set(),
        }),
      ),
    ).toBe('PDF_RENDER_INVALID_RESPONSE');
  });
});

describe('PdfRenderClient', () => {
  it('envía multipart con el contrato, el token de servicio y el id de solicitud; devuelve el PDF', async () => {
    const { c, llamadas } = cliente(() => Promise.resolve(respuestaPdf()));
    const r = await c.generar(CONFIG, {
      modelo: MODELO,
      fotos: new Map([['7', foto(100)]]),
      grandes: new Set(['7']),
      idSolicitud: 'prueba-cliente-0001',
    });
    expect(r.pdf.equals(PDF)).toBe(true);
    expect(r.paginas).toBe(16);
    expect(llamadas).toHaveLength(1);
    const { url, init } = llamadas[0];
    expect(url).toBe('http://127.0.0.1:3040/v1/render');
    const h = init.headers as Record<string, string>;
    expect(h.Authorization).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    expect(h['X-Request-Id']).toBe('prueba-cliente-0001');
    expect(init.redirect).toBe('error');
    const fd = await formulario(init);
    const sol = JSON.parse(fd.get('solicitud') as string) as Record<string, unknown>;
    expect(sol.contrato).toBe(CONTRATO_RENDER);
    expect(sol.fotos).toEqual({ '7': { grande: true } });
    const partes = fd.getAll('foto') as File[];
    expect(partes.map((p) => p.name)).toEqual(['7']);
    // Token: emisor local, audiencia del renderizador, vida corta.
    const carga = JSON.parse(
      Buffer.from(h.Authorization.split('.')[1], 'base64url').toString(),
    ) as Record<string, number | string>;
    expect(carga.aud).toBe(CONFIG.renderAudiencia);
    expect(carga.email).toBe(CONFIG.renderInvocador);
    expect(Number(carga.exp) - Number(carga.iat)).toBeLessThanOrEqual(300);
  });

  it('desglose de tiempos (fase 7.3): cliente medido y etapas que informa el renderizador', async () => {
    const { c } = cliente(() =>
      Promise.resolve(
        respuestaPdf(PDF, {
          'x-pdf-ms-lectura': '12',
          'x-pdf-ms-maquetacion': '600',
          'x-pdf-ms-impresion': '300',
        }),
      ),
    );
    const r = await c.generar(CONFIG, {
      modelo: MODELO,
      fotos: new Map([['7', foto(100)]]),
      grandes: new Set(),
    });
    expect(r.msDesglose).toEqual({
      preparacion: expect.any(Number) as number,
      espera: expect.any(Number) as number,
      descarga: expect.any(Number) as number,
      lecturaRender: 12,
      maquetacion: 600,
      impresion: 300,
    });
    const d = r.msDesglose!;
    expect(d.preparacion + d.espera + d.descarga).toBeLessThanOrEqual(
      r.msLlamada + 2,
    );
  });

  it('las fotos que no caben en el tamaño máximo no se envían (retratos grandes primero)', async () => {
    const { c, llamadas } = cliente(() => Promise.resolve(respuestaPdf()));
    const r = await c.generar(
      { ...CONFIG, renderMaxBytes: 1_200_000 },
      {
        modelo: MODELO,
        fotos: new Map([
          ['1', foto(600_000)],
          ['2', foto(600_000)],
          ['3', foto(400_000)],
        ]),
        grandes: new Set(['2']),
      },
    );
    const fd = await formulario(llamadas[0].init);
    expect((fd.getAll('foto') as File[]).map((p) => p.name)).toEqual(['2', '3']);
    expect(r.fotosNoEnviadas).toBe(1);
  });

  it('sin PDF_RENDER_URL → PDF_RENDER_NOT_CONFIGURED sin llamar', async () => {
    const { c, f } = cliente(() => Promise.resolve(respuestaPdf()));
    expect(
      await codigoDe(c.generar({ ...CONFIG, renderUrl: null }, { modelo: MODELO, fotos: new Map(), grandes: new Set() })),
    ).toBe('PDF_RENDER_NOT_CONFIGURED');
    expect(f).not.toHaveBeenCalled();
  });

  it('renderizador caído → PDF_RENDER_UNAVAILABLE, UNA sola llamada (sin reintentos)', async () => {
    const { c, f } = cliente(() =>
      Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })),
    );
    expect(await codigoDe(c.generar(CONFIG, { modelo: MODELO, fotos: new Map(), grandes: new Set() }))).toBe(
      'PDF_RENDER_UNAVAILABLE',
    );
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('tiempo agotado → PDF_TIMEOUT (la conexión se corta)', async () => {
    const { c } = cliente(
      (_u, init) =>
        new Promise((_ok, falla) =>
          (init.signal as AbortSignal).addEventListener('abort', () => falla(new DOMException('abort', 'AbortError'))),
        ),
    );
    expect(
      await codigoDe(c.generar({ ...CONFIG, renderTimeoutMs: 50 }, { modelo: MODELO, fotos: new Map(), grandes: new Set() })),
    ).toBe('PDF_TIMEOUT');
  });

  it.each([
    [401, { codigo: 'PDF_NO_AUTENTICADO' }, 'PDF_RENDER_AUTH_FAILED'],
    [403, { codigo: 'PDF_NO_AUTORIZADO' }, 'PDF_RENDER_AUTH_FAILED'],
    [429, { codigo: 'PDF_OCUPADO' }, 'PDF_BUSY'],
    [400, { codigo: 'PDF_SOLICITUD_INVALIDA' }, 'PDF_RENDER_CONTRACT_REJECTED'],
    [413, { codigo: 'PDF_SOLICITUD_DEMASIADO_GRANDE' }, 'PDF_RENDER_CONTRACT_REJECTED'],
    [422, { codigo: 'PDF_LAYOUT_FAILED' }, 'PDF_LAYOUT_FAILED'],
    [422, { codigo: 'PDF_DEMASIADAS_PAGINAS' }, 'PDF_DEMASIADAS_PAGINAS'],
    [503, { codigo: 'PDF_BROWSER_UNAVAILABLE' }, 'PDF_BROWSER_UNAVAILABLE'],
    [503, null, 'PDF_RENDER_UNAVAILABLE'],
    [504, { codigo: 'PDF_TIMEOUT' }, 'PDF_TIMEOUT'],
    [500, { codigo: 'CODIGO_INVENTADO_<script>' }, 'PDF_RENDER_FAILED'],
  ])('HTTP %i %j → %s', async (estado, cuerpo, esperado) => {
    const { c, f } = cliente(() =>
      Promise.resolve(
        new Response(cuerpo ? JSON.stringify(cuerpo) : 'Service Unavailable', {
          status: estado,
          headers: { 'content-type': cuerpo ? 'application/json' : 'text/plain' },
        }),
      ),
    );
    expect(await codigoDe(c.generar(CONFIG, { modelo: MODELO, fotos: new Map(), grandes: new Set() }))).toBe(esperado);
    expect(f).toHaveBeenCalledTimes(1);
  });

  // Fase 8D.2: el frente de Cloud Run (no el renderizador) responde sin el JSON
  // del contrato cuando no hay instancia disponible (máximo de instancias).
  it.each([
    [
      500,
      'The request was aborted after waiting too long for an available instance. Additional troubleshooting documentation can be found at: https://cloud.google.com/run/docs/troubleshooting#abort-request',
      'PDF_BUSY',
    ],
    [429, 'Rate exceeded.', 'PDF_BUSY'],
    [
      500,
      'The request was aborted because there was no available instance.',
      'PDF_BUSY',
    ],
    [
      503,
      '<html>The request was aborted because there was no available instance.</html>',
      'PDF_BUSY',
    ],
    [
      500,
      '<html><title>500 Internal Server Error</title></html>',
      'PDF_RENDER_FAILED',
    ],
    [503, 'Service Unavailable', 'PDF_RENDER_UNAVAILABLE'],
  ])(
    'frente de Cloud Run: HTTP %i «%s» → %s (sin reintentos)',
    async (estado, texto, esperado) => {
      const { c, f } = cliente(() =>
        Promise.resolve(
          new Response(texto, {
            status: estado,
            headers: { 'content-type': 'text/html; charset=UTF-8' },
          }),
        ),
      );
      expect(
        await codigoDe(
          c.generar(CONFIG, {
            modelo: MODELO,
            fotos: new Map(),
            grandes: new Set(),
          }),
        ),
      ).toBe(esperado);
      expect(f).toHaveBeenCalledTimes(1);
    },
  );

  it('un 500 del renderizador con su JSON sigue siendo fallo del motor aunque el mensaje mencione instancias', async () => {
    const { c } = cliente(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            codigo: 'PDF_RENDER_FAILED',
            mensaje: 'no available instance',
          }),
          {
            status: 500,
            headers: { 'content-type': 'application/json' },
          },
        ),
      ),
    );
    expect(
      await codigoDe(
        c.generar(CONFIG, {
          modelo: MODELO,
          fotos: new Map(),
          grandes: new Set(),
        }),
      ),
    ).toBe('PDF_RENDER_FAILED');
  });

  it.each([
    ['tipo distinto', respuestaPdf(PDF, { 'content-type': 'text/html' })],
    ['sin la firma %PDF', respuestaPdf(Buffer.from('<html>no</html>'))],
    ['otra versión del contrato', respuestaPdf(PDF, { 'x-pdf-contrato': 'organigrama-pdf/0' })],
    ['más grande que el máximo', respuestaPdf(Buffer.concat([PDF, Buffer.alloc(2 * 1024 * 1024)]))],
  ])('respuesta inválida (%s) → PDF_RENDER_INVALID_RESPONSE', async (_n, resp) => {
    const { c } = cliente(() => Promise.resolve(resp));
    expect(await codigoDe(c.generar(CONFIG, { modelo: MODELO, fotos: new Map(), grandes: new Set() }))).toBe(
      'PDF_RENDER_INVALID_RESPONSE',
    );
  });

  it('modo metadata: pide el token al servidor de metadatos con la audiencia y lo reutiliza', async () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const tokenGoogle = `e30.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.firma`;
    const pedidos: string[] = [];
    const proveedor = new ProveedorTokenRender(((url: string, init: RequestInit) => {
      pedidos.push(url);
      expect((init.headers as Record<string, string>)['Metadata-Flavor']).toBe('Google');
      return Promise.resolve(new Response(tokenGoogle));
    }) as unknown as typeof fetch);
    const cfg = { ...CONFIG, renderAuth: 'metadata' as const, renderAudiencia: 'https://renderizador-xyz.a.run.app' };
    expect(await proveedor.token(cfg)).toBe(tokenGoogle);
    expect(await proveedor.token(cfg)).toBe(tokenGoogle);
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]).toBe(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=https%3A%2F%2Frenderizador-xyz.a.run.app&format=full',
    );
  });

  it('sin identidad (metadatos caídos) → PDF_RENDER_AUTH_FAILED sin llamar al renderizador', async () => {
    const f = jest.fn();
    const c = new PdfRenderClient(
      new ProveedorTokenRender((() => Promise.reject(new Error('sin red'))) as unknown as typeof fetch),
      f as unknown as typeof fetch,
    );
    expect(
      await codigoDe(c.generar({ ...CONFIG, renderAuth: 'metadata' }, { modelo: MODELO, fotos: new Map(), grandes: new Set() })),
    ).toBe('PDF_RENDER_AUTH_FAILED');
    expect(f).not.toHaveBeenCalled();
  });

  describe('contra un servidor HTTP real (fetch de Node)', () => {
    let srv: Server;
    let url = '';
    let modo: 'rechazo-temprano' | 'cierre-abrupto' | 'salud' = 'rechazo-temprano';
    let llamadas = 0;
    beforeAll(async () => {
      srv = createServer((req, res) => {
        llamadas += 1;
        if (modo === 'salud') return void res.writeHead(200).end('{"estado":"ok"}');
        // Responde 403 ANTES de leer el cuerpo (como el renderizador ante una
        // identidad no autorizada) y luego descarta lo que siga llegando;
        // o corta la conexión de golpe (caída a mitad de la subida).
        res.writeHead(403, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ codigo: 'PDF_NO_AUTORIZADO' }));
        if (modo === 'cierre-abrupto') req.socket.destroy();
        else req.resume();
      });
      await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
      url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    });
    afterAll(() => new Promise<void>((ok) => srv.close(() => ok())));

    it('rechazo antes de leer un cuerpo grande (o corte abrupto) → error controlado, sin excepción no capturada', async () => {
      const noCapturadas: unknown[] = [];
      const registrar = (e: unknown) => noCapturadas.push(e);
      process.on('uncaughtException', registrar);
      try {
        modo = 'rechazo-temprano';
        const c = new PdfRenderClient();
        const fotos = new Map(Array.from({ length: 12 }, (_, i) => [String(i + 1), foto(400_000)] as const));
        // Límites amplios: sube ~30 MB en total; con la suite completa en paralelo el equipo va cargado.
        const cfg = { ...CONFIG, renderUrl: url, renderMaxBytes: 32 * 1024 * 1024, renderTimeoutMs: 30_000 };
        for (let i = 0; i < 3; i += 1) {
          expect(await codigoDe(c.generar(cfg, { modelo: MODELO, fotos, grandes: new Set() }))).toBe('PDF_RENDER_AUTH_FAILED');
        }
        modo = 'cierre-abrupto';
        for (let i = 0; i < 3; i += 1) {
          expect(['PDF_RENDER_AUTH_FAILED', 'PDF_RENDER_UNAVAILABLE']).toContain(
            await codigoDe(c.generar(cfg, { modelo: MODELO, fotos, grandes: new Set() })),
          );
        }
        await new Promise((r) => setTimeout(r, 300));
        expect(noCapturadas).toEqual([]);
      } finally {
        process.off('uncaughtException', registrar);
      }
    }, 60_000);

    it('comprobar(): renderizador disponible → ok; puerto sin servicio → PDF_RENDER_UNAVAILABLE rápido', async () => {
      modo = 'salud';
      const c = new PdfRenderClient();
      const antes = llamadas;
      await expect(c.comprobar({ ...CONFIG, renderUrl: url })).resolves.toBeUndefined();
      expect(llamadas).toBe(antes + 1);
      const t0 = Date.now();
      expect(await codigoDe(c.comprobar({ ...CONFIG, renderUrl: 'http://127.0.0.1:9' }))).toBe('PDF_RENDER_UNAVAILABLE');
      expect(Date.now() - t0).toBeLessThan(3000);
    });
  });
});
