/**
 * Capa de fotografías del PDF sobre el sistema de fotos existente (doble).
 * Comprueba: destinos autorizados (SSRF), respaldo local, tiempo por foto y
 * total, tamaño, firma real de imagen, concurrencia y que nunca lanza.
 */
import { NotFoundException } from '@nestjs/common';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OrgChartPhotoService } from '../photos/org-chart-photo.service';
import type { LocalProfilePhotosIndex } from '../photos/local-profile-photos.index';
import { getPdfExportConfig } from './pdf-export.config';
import {
  hostPermitido,
  hostsAdmitidos,
  PdfPhotosService,
  tipoImagen,
  urlEfectiva,
  varianteGoogle,
} from './pdf-photos.service';

const JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46,
]);
const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
]);
const WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.alloc(4),
  Buffer.from('WEBP'),
]);
const HTML = Buffer.from('<html>no soy una foto</html>');

const ENV = {
  PUBLIC_ASSET_BASE_URL: 'https://activos.example.test',
  API_PUBLIC_BASE_URL: 'https://api.example.test',
  PDF_PHOTO_ALLOWED_HOSTS: '*.googleusercontent.com,storage.googleapis.com',
  // Margen amplio: con la suite completa en paralelo, 150 ms resultó inestable.
  PDF_PHOTO_TIMEOUT_MS: '1000',
  PDF_PHOTO_TOTAL_BUDGET_MS: '5000',
  PDF_PHOTO_MAX_BYTES: '2048',
  PDF_PHOTO_CONCURRENCY: '3',
};

describe('utilidades de fotos', () => {
  it('tipoImagen reconoce por firma, no por extensión ni cabecera', () => {
    expect(tipoImagen(JPEG)).toBe('image/jpeg');
    expect(tipoImagen(PNG)).toBe('image/png');
    expect(tipoImagen(WEBP)).toBe('image/webp');
    expect(tipoImagen(Buffer.from('GIF89a......'))).toBe('image/gif');
    expect(tipoImagen(HTML)).toBeNull();
    expect(tipoImagen(Buffer.alloc(0))).toBeNull();
  });

  it.each([
    ['lh3.googleusercontent.com', true],
    ['googleusercontent.com', true],
    ['storage.googleapis.com', true],
    ['evil-googleusercontent.com', false],
    ['googleusercontent.com.evil.test', false],
    ['bucket.storage.googleapis.com', false],
    ['169.254.169.254', false],
    ['localhost', false],
  ])('hostPermitido(%s) = %s', (host, esperado) => {
    expect(
      hostPermitido(host, [
        '*.googleusercontent.com',
        'storage.googleapis.com',
      ]),
    ).toBe(esperado);
  });

  it('urlEfectiva: absoluta tal cual, relativa contra la base pública, el resto null', () => {
    expect(
      urlEfectiva('https://lh3.googleusercontent.com/a', 'https://x.test')
        ?.hostname,
    ).toBe('lh3.googleusercontent.com');
    expect(
      urlEfectiva('/fotos/1.jpg', 'https://activos.example.test/')?.href,
    ).toBe('https://activos.example.test/fotos/1.jpg');
    expect(urlEfectiva('file:///etc/passwd', 'https://x.test')).toBeNull();
    expect(urlEfectiva('javascript:alert(1)', 'https://x.test')).toBeNull();
    expect(urlEfectiva('   ', 'https://x.test')).toBeNull();
    expect(urlEfectiva(null, 'https://x.test')).toBeNull();
  });

  it('hostsAdmitidos = configurados + hosts públicos ya usados por el sistema de fotos', () => {
    const anterior = { ...process.env };
    Object.assign(process.env, ENV);
    try {
      expect(hostsAdmitidos(getPdfExportConfig()).sort()).toEqual(
        [
          '*.googleusercontent.com',
          'activos.example.test',
          'api.example.test',
          'storage.googleapis.com',
        ].sort(),
      );
    } finally {
      process.env = anterior;
    }
  });
});

describe('PdfPhotosService', () => {
  let anterior: NodeJS.ProcessEnv;
  let carpeta: string;
  let payloads: Map<
    string,
    () => Promise<{ bytes: Buffer; contentType: string }>
  >;
  let locales: Map<string, { absolutePath: string; contentType: string }>;
  let enVuelo: number;
  let maxEnVuelo: number;
  let servicio: PdfPhotosService;
  let getPhotoPayload: jest.Mock;

  beforeEach(() => {
    anterior = { ...process.env };
    Object.assign(process.env, ENV);
    carpeta = mkdtempSync(join(tmpdir(), 'pdf-fotos-'));
    payloads = new Map();
    locales = new Map();
    enVuelo = 0;
    maxEnVuelo = 0;
    getPhotoPayload = jest.fn(async (id: string) => {
      enVuelo += 1;
      maxEnVuelo = Math.max(maxEnVuelo, enVuelo);
      try {
        const f = payloads.get(id);
        if (!f) throw new NotFoundException();
        return await f();
      } finally {
        enVuelo -= 1;
      }
    });
    servicio = new PdfPhotosService(
      { getPhotoPayload } as unknown as OrgChartPhotoService,
      {
        get: (id: string) => locales.get(id),
      } as unknown as LocalProfilePhotosIndex,
    );
  });

  afterEach(() => {
    process.env = anterior;
    rmSync(carpeta, { recursive: true, force: true });
  });

  const ok =
    (bytes: Buffer, ms = 0) =>
    () =>
      new Promise<{ bytes: Buffer; contentType: string }>((r) =>
        setTimeout(() => r({ bytes, contentType: 'image/jpeg' }), ms),
      );

  it('incrusta fotos válidas y cuenta cada omisión por motivo (nunca lanza)', async () => {
    payloads.set('1', ok(JPEG));
    payloads.set('2', ok(PNG));
    payloads.set('3', ok(HTML)); // dice ser imagen, no lo es
    payloads.set('4', ok(Buffer.alloc(4096, 0xff))); // > 2048 bytes
    payloads.set('5', ok(JPEG, 3000)); // > 1000 ms
    payloads.set('6', () => Promise.reject(new Error('ECONNRESET')));
    payloads.set('7', ok(Buffer.alloc(0)));
    const r = await servicio.obtener(
      ['1', '2', '3', '4', '5', '6', '7', '8'].map((id) => ({
        id,
        photoUrl: null,
      })),
    );
    expect([...r.fotos.keys()].sort()).toEqual(['1', '2']);
    expect(r.fotos.get('2')?.contentType).toBe('image/png');
    expect(r.omitidas).toEqual({
      'formato-no-imagen': 1,
      'demasiado-grande': 1,
      'tiempo-agotado': 1,
      error: 1,
      'sin-foto': 2, // 7 vacía, 8 sin foto en ningún proveedor
    });
  });

  it('URL guardada fuera de la lista → NO se llama al servicio (sin SSRF); usa la foto manual si existe', async () => {
    const archivo = join(carpeta, '20.jpg');
    writeFileSync(archivo, JPEG);
    locales.set('20', { absolutePath: archivo, contentType: 'image/jpeg' });
    payloads.set('20', ok(PNG));
    payloads.set('21', ok(PNG));
    const r = await servicio.obtener([
      { id: '20', photoUrl: 'http://169.254.169.254/latest/meta-data' },
      { id: '21', photoUrl: 'https://fotos.no-autorizado.example/21.jpg' },
    ]);
    expect(getPhotoPayload).not.toHaveBeenCalled();
    expect(r.fotos.get('20')?.contentType).toBe('image/jpeg');
    expect(r.fotos.has('21')).toBe(false);
    expect(r.omitidas).toEqual({ 'destino-no-autorizado': 1 });
  });

  it('URL autorizada (Google, base pública o relativa) → usa el sistema de fotos existente', async () => {
    for (const id of ['30', '31', '32']) payloads.set(id, ok(JPEG));
    const r = await servicio.obtener([
      { id: '30', photoUrl: 'https://lh3.googleusercontent.com/a/x' },
      { id: '31', photoUrl: 'https://activos.example.test/fotos/31.jpg' },
      { id: '32', photoUrl: '/fotos/32.jpg' },
    ]);
    expect(getPhotoPayload).toHaveBeenCalledTimes(3);
    expect(r.fotos.size).toBe(3);
  });

  it('esquemas no http(s) nunca se descargan', async () => {
    payloads.set('40', ok(JPEG));
    const r = await servicio.obtener([
      { id: '40', photoUrl: 'ftp://storage.googleapis.com/x.jpg' },
    ]);
    // ftp:// no es interpretable → sin URL efectiva → se pide por id al sistema
    // de fotos, cuyo resolvePublicPhotoUrl también descarta esa URL y solo
    // consulta sus otros proveedores (foto manual, Workspace).
    expect(getPhotoPayload).toHaveBeenCalledWith('40');
    expect(r.fotos.size).toBe(1);
  });

  it('respeta PDF_PHOTO_CONCURRENCY', async () => {
    const ids = Array.from({ length: 12 }, (_, i) => String(100 + i));
    ids.forEach((id) => payloads.set(id, ok(JPEG, 30)));
    const r = await servicio.obtener(ids.map((id) => ({ id, photoUrl: null })));
    expect(r.fotos.size).toBe(12);
    expect(maxEnVuelo).toBeLessThanOrEqual(3);
    expect(maxEnVuelo).toBeGreaterThan(1);
  });

  it('presupuesto total agotado → las restantes se omiten sin esperar', async () => {
    process.env.PDF_PHOTO_TOTAL_BUDGET_MS = '1000';
    process.env.PDF_PHOTO_TIMEOUT_MS = '5000';
    process.env.PDF_PHOTO_CONCURRENCY = '1';
    const ids = ['200', '201', '202', '203'];
    ids.forEach((id) => payloads.set(id, ok(JPEG, 600)));
    const t0 = Date.now();
    const r = await servicio.obtener(ids.map((id) => ({ id, photoUrl: null })));
    expect(Date.now() - t0).toBeLessThan(2500);
    expect(r.fotos.size).toBe(1);
    expect(r.omitidas['tiempo-agotado']).toBe(3);
  });

  it('sin personas → resultado vacío', async () => {
    await expect(servicio.obtener([])).resolves.toEqual({
      fotos: new Map(),
      omitidas: {},
      variantesGoogle: { usadas: 0, fallidas: 0 },
    });
  });
});

describe('variantes de mayor resolución de Google (PDF_PHOTO_GOOGLE_VARIANTES)', () => {
  const G = 'https://lh3.googleusercontent.com/a/ACg8ocSintetico123=s96-c';

  it('varianteGoogle: mismo recurso y host; tarjeta s256-c, retrato grande s0', () => {
    expect(varianteGoogle(new URL(G), false)?.href).toBe(
      'https://lh3.googleusercontent.com/a/ACg8ocSintetico123=s256-c',
    );
    expect(varianteGoogle(new URL(G), true)?.href).toBe(
      'https://lh3.googleusercontent.com/a/ACg8ocSintetico123=s0',
    );
  });

  it.each([
    'https://otro.googleusercontent.com/a/x=s96-c',
    'http://lh3.googleusercontent.com/a/x=s96-c',
    'https://lh3.googleusercontent.com/a/x',
    'https://storage.googleapis.com/b/x=s96-c',
  ])('sin variante para %s', (u) => {
    expect(varianteGoogle(new URL(u), true)).toBeNull();
  });

  describe('PdfPhotosService con variantes', () => {
    let anterior: NodeJS.ProcessEnv;
    let fetchOriginal: typeof fetch;
    let getPhotoPayload: jest.Mock;
    let servicio: PdfPhotosService;

    beforeEach(() => {
      anterior = { ...process.env };
      Object.assign(process.env, ENV, { PDF_PHOTO_GOOGLE_VARIANTES: 'true' });
      fetchOriginal = global.fetch;
      getPhotoPayload = jest
        .fn()
        .mockResolvedValue({ bytes: PNG, contentType: 'image/png' });
      servicio = new PdfPhotosService(
        { getPhotoPayload } as unknown as OrgChartPhotoService,
        { get: () => undefined } as unknown as LocalProfilePhotosIndex,
      );
    });
    afterEach(() => {
      process.env = anterior;
      global.fetch = fetchOriginal;
    });

    it('usa la variante (JPEG) y no llama al sistema actual', async () => {
      const pedidas: string[] = [];
      global.fetch = jest.fn((u: URL) => {
        pedidas.push(String(u));
        return Promise.resolve(new Response(JPEG, { status: 200 }));
      });
      const r = await servicio.obtener([
        { id: '1', photoUrl: G, grande: true },
        { id: '2', photoUrl: G.replace('123', '456'), grande: false },
      ]);
      expect(pedidas.sort()).toEqual([
        'https://lh3.googleusercontent.com/a/ACg8ocSintetico123=s0',
        'https://lh3.googleusercontent.com/a/ACg8ocSintetico456=s256-c',
      ]);
      expect(r.fotos.get('1')?.contentType).toBe('image/jpeg');
      expect(r.variantesGoogle).toEqual({ usadas: 2, fallidas: 0 });
      expect(getPhotoPayload).not.toHaveBeenCalled();
    });

    it.each([
      ['HTTP 404', () => Promise.resolve(new Response('no', { status: 404 }))],
      [
        'no es imagen',
        () => Promise.resolve(new Response('<html>', { status: 200 })),
      ],
      [
        'demasiado grande',
        () =>
          Promise.resolve(
            new Response(Buffer.alloc(4096, 0xff), { status: 200 }),
          ),
      ],
      ['error de red', () => Promise.reject(new Error('ECONNRESET'))],
    ])(
      'si la variante falla (%s) se usa la foto del sistema actual',
      async (_caso, respuesta) => {
        global.fetch = jest.fn(respuesta);
        const r = await servicio.obtener([
          { id: '1', photoUrl: G, grande: false },
        ]);
        expect(r.fotos.get('1')?.contentType).toBe('image/png');
        expect(r.variantesGoogle).toEqual({ usadas: 0, fallidas: 1 });
        expect(getPhotoPayload).toHaveBeenCalledWith('1');
      },
    );

    it('desactivado (por defecto): ninguna descarga directa', async () => {
      process.env.PDF_PHOTO_GOOGLE_VARIANTES = 'false';
      global.fetch = jest.fn();
      const r = await servicio.obtener([
        { id: '1', photoUrl: G, grande: true },
      ]);
      expect(global.fetch).not.toHaveBeenCalled();
      expect(r.variantesGoogle).toEqual({ usadas: 0, fallidas: 0 });
      expect(r.fotos.get('1')?.contentType).toBe('image/png');
    });
  });
});
