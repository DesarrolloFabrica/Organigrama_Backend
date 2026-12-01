import {
  isWorkforceEventCurrent,
  toDateOnly,
  todayDateOnly,
} from './workforce-event.current';

describe('toDateOnly', () => {
  it('conserva YYYY-MM-DD en strings', () => {
    expect(toDateOnly('2026-08-18')).toBe('2026-08-18');
    expect(toDateOnly('2026-08-18T12:00:00.000Z')).toBe('2026-08-18');
  });

  it('usa UTC para Date (columnas DATE a medianoche UTC)', () => {
    expect(toDateOnly(new Date('2026-08-18T00:00:00.000Z'))).toBe('2026-08-18');
  });

  it('devuelve null si no hay valor útil', () => {
    expect(toDateOnly(null)).toBeNull();
    expect(toDateOnly('')).toBeNull();
    expect(toDateOnly('no-date')).toBeNull();
  });
});

describe('isWorkforceEventCurrent', () => {
  const today = '2026-08-19';

  it('rechaza REJECTED y CANCELLED aunque las fechas cubran hoy', () => {
    expect(
      isWorkforceEventCurrent(
        { status: 'REJECTED', startDate: '2026-08-18', endDate: '2026-08-20' },
        today,
      ),
    ).toBe(false);
    expect(
      isWorkforceEventCurrent(
        { status: 'CANCELLED', startDate: null, endDate: null },
        today,
      ),
    ).toBe(false);
  });

  it('trata novedades sin fechas como vigentes', () => {
    expect(
      isWorkforceEventCurrent(
        { status: 'PENDING', startDate: null, endDate: null },
        today,
      ),
    ).toBe(true);
  });

  it('incluye el rango inclusive (hoy = inicio o fin)', () => {
    expect(
      isWorkforceEventCurrent(
        { status: 'TAKEN', startDate: '2026-08-19', endDate: '2026-08-22' },
        today,
      ),
    ).toBe(true);
    expect(
      isWorkforceEventCurrent(
        { status: 'APPROVED', startDate: '2026-08-10', endDate: '2026-08-19' },
        today,
      ),
    ).toBe(true);
  });

  it('excluye futuro y pasado', () => {
    expect(
      isWorkforceEventCurrent(
        { status: 'APPROVED', startDate: '2026-08-20', endDate: '2026-08-22' },
        today,
      ),
    ).toBe(false);
    expect(
      isWorkforceEventCurrent(
        { status: 'TAKEN', startDate: '2026-08-01', endDate: '2026-08-18' },
        today,
      ),
    ).toBe(false);
  });

  it('sin inicio queda abierta hacia atrás', () => {
    expect(
      isWorkforceEventCurrent(
        { status: 'NOT_TAKEN', startDate: null, endDate: '2026-08-30' },
        today,
      ),
    ).toBe(true);
  });

  describe('con inicio y sin fin (Orbit: "Desde …", duración indeterminada)', () => {
    it('sigue vigente si no hay una novedad posterior del mismo tipo', () => {
      expect(
        isWorkforceEventCurrent(
          { status: 'TAKEN', startDate: '2026-08-01', endDate: null },
          today,
        ),
      ).toBe(true);
      expect(
        isWorkforceEventCurrent(
          {
            status: 'APPROVED',
            startDate: '2026-08-01',
            endDate: null,
            nextSameTypeStartDate: null,
          },
          today,
        ),
      ).toBe(true);
    });

    it('termina el día anterior a la siguiente novedad del mismo tipo', () => {
      // Caso real: INCAPACIDAD TAKEN desde 2026-09-10 sin fin, seguida de otra
      // INCAPACIDAD desde 2026-09-14.
      const real = {
        status: 'TAKEN',
        startDate: '2026-09-10',
        endDate: null,
        nextSameTypeStartDate: '2026-09-14',
      };
      expect(isWorkforceEventCurrent(real, '2026-09-13')).toBe(true);
      expect(isWorkforceEventCurrent(real, '2026-09-14')).toBe(false);
      expect(isWorkforceEventCurrent(real, '2026-12-01')).toBe(false);
    });

    it('una siguiente futura no la cierra antes de tiempo', () => {
      expect(
        isWorkforceEventCurrent(
          {
            status: 'APPROVED',
            startDate: '2026-08-01',
            endDate: null,
            nextSameTypeStartDate: '2026-08-25',
          },
          today,
        ),
      ).toBe(true);
    });

    it('no aplica a futuras ni a las que tienen fin', () => {
      expect(
        isWorkforceEventCurrent(
          { status: 'APPROVED', startDate: '2026-08-20', endDate: null },
          today,
        ),
      ).toBe(false);
      expect(
        isWorkforceEventCurrent(
          {
            status: 'APPROVED',
            startDate: '2026-08-10',
            endDate: '2026-08-25',
            nextSameTypeStartDate: '2026-08-12',
          },
          today,
        ),
      ).toBe(true);
    });
  });

  describe('escenarios de presencia', () => {
    const at = (
      status: string,
      startDate: string | null,
      endDate: string | null,
    ) => isWorkforceEventCurrent({ status, startDate, endDate }, today);

    it('incapacidad vigente', () => {
      expect(at('APPROVED', '2026-08-10', '2026-08-25')).toBe(true);
    });
    it('incapacidad que terminó ayer', () => {
      expect(at('TAKEN', '2026-08-10', '2026-08-18')).toBe(false);
    });
    it('incapacidad que termina hoy', () => {
      expect(at('APPROVED', '2026-08-10', '2026-08-19')).toBe(true);
    });
    it('vacaciones futuras', () => {
      expect(at('APPROVED', '2026-09-01', '2026-09-15')).toBe(false);
    });
    it('vacaciones vigentes', () => {
      expect(at('APPROVED', '2026-08-15', '2026-08-29')).toBe(true);
    });
    it('permiso cancelado', () => {
      expect(at('CANCELLED', '2026-08-19', '2026-08-19')).toBe(false);
    });
  });
});

describe('todayDateOnly', () => {
  it('usa la fecha de America/Bogota (UTC-5), no la del proceso', () => {
    // 2026-08-20 03:15 UTC = 2026-08-19 22:15 en Bogotá
    expect(todayDateOnly(new Date('2026-08-20T03:15:00.000Z'))).toBe(
      '2026-08-19',
    );
    // 2026-08-20 05:00 UTC = 2026-08-20 00:00 en Bogotá
    expect(todayDateOnly(new Date('2026-08-20T05:00:00.000Z'))).toBe(
      '2026-08-20',
    );
  });

  it('una novedad que termina hoy sigue vigente a las 21:00 de Colombia', () => {
    const lateEvening = new Date('2026-08-20T02:00:00.000Z'); // 19-ago 21:00 COT
    expect(
      isWorkforceEventCurrent(
        { status: 'APPROVED', startDate: '2026-08-10', endDate: '2026-08-19' },
        todayDateOnly(lateEvening),
      ),
    ).toBe(true);
  });
});
