/**
 * Admisión del backend (antes de leer datos o descargar fotos): un turno,
 * cola corta, 503 PDF_BUSY inmediato y 503 PDF_RENDER_NOT_CONFIGURED sin
 * renderizador. El turno se transfiere al que espera: nadie se cuela.
 */
import { ServiceUnavailableException } from '@nestjs/common';
import { OrgChartPdfExportService } from './org-chart-pdf-export.service';
import type { PdfPhotosService } from './pdf-photos.service';

const ENV = { ...process.env };
afterEach(() => {
  process.env = { ...ENV };
});

function servicio() {
  return new OrgChartPdfExportService({} as PdfPhotosService);
}

function diferido() {
  let resolver!: () => void;
  const promesa = new Promise<void>((r) => (resolver = r));
  return { promesa, resolver };
}

describe('OrgChartPdfExportService.conTurno', () => {
  beforeEach(() => {
    process.env.PDF_RENDER_URL = 'http://127.0.0.1:3040';
    process.env.PDF_MAX_CONCURRENT_RENDERS = '1';
    process.env.PDF_MAX_QUEUE = '1';
  });

  it('sin PDF_RENDER_URL → 503 PDF_RENDER_NOT_CONFIGURED antes de ejecutar el trabajo', async () => {
    delete process.env.PDF_RENDER_URL;
    const trabajo = jest.fn();
    const error = await servicio()
      .conTurno(trabajo)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as { codigoAuditoria: string }).codigoAuditoria).toBe(
      'PDF_RENDER_NOT_CONFIGURED',
    );
    expect(trabajo).not.toHaveBeenCalled();
  });

  it('un turno + uno en cola; el tercero → 503 PDF_BUSY sin ejecutar', async () => {
    const s = servicio();
    const a = diferido();
    const orden: string[] = [];
    const p1 = s.conTurno(async () => {
      orden.push('1');
      await a.promesa;
    });
    const p2 = s.conTurno(() => {
      orden.push('2');
      return Promise.resolve();
    });
    const tercero = jest.fn();
    const e3 = await s.conTurno(tercero).catch((e: unknown) => e);
    expect(e3).toBeInstanceOf(ServiceUnavailableException);
    expect((e3 as ServiceUnavailableException).getResponse()).toMatchObject({
      code: 'PDF_BUSY',
    });
    expect(tercero).not.toHaveBeenCalled();
    expect(s.estado()).toEqual({ activos: 1, enCola: 1 });

    a.resolver();
    await Promise.all([p1, p2]);
    expect(orden).toEqual(['1', '2']);
    expect(s.estado()).toEqual({ activos: 0, enCola: 0 });
  });

  it('al liberar, el turno pasa al que espera aunque llegue otro en ese instante', async () => {
    const s = servicio();
    const a = diferido();
    const b = diferido();
    let simultaneos = 0;
    let maximo = 0;
    const trabajo = (d: { promesa: Promise<void> }) => async () => {
      simultaneos += 1;
      maximo = Math.max(maximo, simultaneos);
      await d.promesa;
      simultaneos -= 1;
    };
    const p1 = s.conTurno(trabajo(a));
    const p2 = s.conTurno(trabajo(b));
    a.resolver();
    await p1;
    // p2 ya tiene el turno; un tercero debe ir a la cola (no entrar en paralelo).
    const p3 = s.conTurno(trabajo({ promesa: Promise.resolve() }));
    b.resolver();
    await Promise.all([p2, p3]);
    expect(maximo).toBe(1);
    expect(s.estado()).toEqual({ activos: 0, enCola: 0 });
  });

  it('un error del trabajo libera el turno', async () => {
    const s = servicio();
    await expect(s.conTurno(() => Promise.reject(new Error('x')))).rejects.toThrow('x');
    expect(s.estado()).toEqual({ activos: 0, enCola: 0 });
  });
});
