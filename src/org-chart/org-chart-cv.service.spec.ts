import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { OrgChartCvService, normalizeOrbitCvUrl } from './org-chart-cv.service';
import { OrgChartVisibilityService } from './org-chart-visibility.service';
import type { OrgViewerContext } from './org-viewer-context';

describe('OrgChartCvService', () => {
  let service: OrgChartCvService;
  let visibility: { canViewFullProfile: jest.Mock };
  let dataSource: { query: jest.Mock };

  /** SQL y parámetros de la llamada i a dataSource.query. */
  const sqlCall = (i: number) =>
    dataSource.query.mock.calls[i] as [string, unknown[] | undefined];

  const viewer: OrgViewerContext = {
    personId: '1',
    eduEmail: 'boss@cun.edu.co',
    permissions: ['ORG_READ_ALL'],
  };

  beforeEach(async () => {
    visibility = { canViewFullProfile: jest.fn().mockResolvedValue(true) };
    dataSource = { query: jest.fn() };

    const moduleRef = await Test.createTestingModule({
      providers: [
        OrgChartCvService,
        { provide: OrgChartVisibilityService, useValue: visibility },
        { provide: getDataSourceToken(), useValue: dataSource },
        { provide: DataSource, useValue: dataSource },
      ],
    }).compile();

    service = moduleRef.get(OrgChartCvService);
  });

  it('person_cv activo → hasCv=true', async () => {
    dataSource.query.mockResolvedValue([
      {
        drive_file_name: '123.pdf',
        drive_web_url: 'https://drive/x',
        synced_at: new Date('2026-01-01T00:00:00.000Z'),
      },
    ]);

    const r = await service.getPersonCv(viewer, '10', 'v1');
    expect(r.hasCv).toBe(true);
    expect(r.fileName).toBe('123.pdf');
    expect(sqlCall(0)[0]).toMatch(/is_active = true/);
  });

  it('solo person_cv inactivo (query vacía) → hasCv=false', async () => {
    // El SELECT filtra is_active=true; filas inactivas no aparecen.
    dataSource.query.mockResolvedValue([]);
    const r = await service.getPersonCv(viewer, '10', 'v1');
    expect(r.hasCv).toBe(false);
    expect(r.fileName).toBeUndefined();
  });

  it('sin person_cv → hasCv=false', async () => {
    dataSource.query.mockResolvedValue([]);
    const r = await service.getPersonCv(viewer, '10', 'v1');
    expect(r.hasCv).toBe(false);
  });

  it('sin permiso → hasCv=false sin consultar BD', async () => {
    visibility.canViewFullProfile.mockResolvedValue(false);
    const r = await service.getPersonCv(viewer, '10', 'v1');
    expect(r.hasCv).toBe(false);
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('person_cv activo tiene prioridad sobre cv_url de Orbit', async () => {
    dataSource.query.mockResolvedValue([
      {
        drive_file_name: '123.pdf',
        drive_web_url: 'https://drive.google.com/file/d/oficial/view',
        synced_at: null,
        orbit_cv_url: 'https://drive.google.com/file/d/orbit/view',
      },
    ]);

    const r = await service.getPersonCv(viewer, '10', 'v1');
    expect(r).toEqual({
      hasCv: true,
      source: 'organigrama',
      fileName: '123.pdf',
      viewUrl: 'https://drive.google.com/file/d/oficial/view',
      lastSync: undefined,
    });
  });

  it('sin person_cv y con cv_url de Orbit → hasCv=true, source=orbit', async () => {
    dataSource.query.mockResolvedValue([
      {
        drive_file_name: null,
        drive_web_url: null,
        synced_at: null,
        orbit_cv_url: '  https://drive.google.com/file/d/abc/view  ',
      },
    ]);

    const r = await service.getPersonCv(viewer, '10', 'v1');
    expect(r).toEqual({
      hasCv: true,
      source: 'orbit',
      viewUrl: 'https://drive.google.com/file/d/abc/view',
    });
    expect(sqlCall(0)[0]).toMatch(/core\.person/);
    expect(sqlCall(0)[1]).toEqual(['10']);
  });

  it('cv_url de Orbit que no es http(s) → hasCv=false', async () => {
    dataSource.query.mockResolvedValue([
      {
        drive_file_name: null,
        drive_web_url: null,
        synced_at: null,
        orbit_cv_url: 'javascript:alert(1)',
      },
    ]);

    const r = await service.getPersonCv(viewer, '10', 'v1');
    expect(r).toEqual({ hasCv: false });
  });

  it('sin permiso y con cv_url de Orbit → hasCv=false sin consultar BD', async () => {
    visibility.canViewFullProfile.mockResolvedValue(false);
    dataSource.query.mockResolvedValue([
      { orbit_cv_url: 'https://drive.google.com/file/d/abc/view' },
    ]);
    const r = await service.getPersonCv(viewer, '10', 'v1');
    expect(r).toEqual({ hasCv: false });
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('base sin core.person.cv_url → usa solo person_cv y no reintenta', async () => {
    const missingColumn = Object.assign(
      new Error('column p.cv_url does not exist'),
      {
        code: '42703',
      },
    );
    dataSource.query
      .mockRejectedValueOnce(missingColumn)
      .mockResolvedValueOnce([
        {
          drive_file_name: '1.pdf',
          drive_web_url: 'https://drive/x',
          synced_at: null,
        },
      ])
      .mockResolvedValueOnce([]);

    const first = await service.getPersonCv(viewer, '10', 'v1');
    expect(first.source).toBe('organigrama');
    const second = await service.getPersonCv(viewer, '11', 'v1');
    expect(second).toEqual({ hasCv: false });

    expect(dataSource.query).toHaveBeenCalledTimes(3);
    expect(sqlCall(1)[0]).not.toMatch(/cv_url/);
    expect(sqlCall(2)[0]).not.toMatch(/cv_url/);
  });

  it('otros errores de BD se propagan', async () => {
    dataSource.query.mockRejectedValue(
      Object.assign(new Error('boom'), { code: '57P01' }),
    );
    await expect(service.getPersonCv(viewer, '10', 'v1')).rejects.toThrow(
      'boom',
    );
    expect(dataSource.query).toHaveBeenCalledTimes(1);
  });
});

describe('normalizeOrbitCvUrl', () => {
  it.each([
    [
      'https://drive.google.com/file/d/x/view',
      'https://drive.google.com/file/d/x/view',
    ],
    ['  http://example.com/cv.pdf ', 'http://example.com/cv.pdf'],
    ['HTTPS://EXAMPLE.COM/A', 'HTTPS://EXAMPLE.COM/A'],
  ])('acepta %s', (raw, expected) => {
    expect(normalizeOrbitCvUrl(raw)).toBe(expected);
  });

  it.each([
    [null],
    [undefined],
    [''],
    ['   '],
    ['drive.google.com/file/d/x'],
    ['javascript:alert(1)'],
    ['https://example.com/con espacio'],
    ['https://' + 'a'.repeat(2000)],
  ])('rechaza %p', (raw) => {
    expect(normalizeOrbitCvUrl(raw)).toBeNull();
  });
});
