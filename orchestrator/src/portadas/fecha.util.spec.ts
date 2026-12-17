import {
  fechaDeHoy,
  fechaLarga,
  diaSemana,
  diaNumero,
  casillasCalendario,
  diaSiguiente,
  horaDeHoy,
} from './fecha.util';

// Fecha ancla: 2026-07-30 12:00 UTC = 2026-07-30 08:00 en La Paz (UTC-4,
// sin horario de verano) — jueves, cae el mismo día calendario en ambas
// zonas, así el test no depende de en qué zona corre la máquina de CI.
const ANCLA = new Date('2026-07-30T12:00:00Z');

describe('fecha.util', () => {
  describe('fechaDeHoy', () => {
    it('devuelve YYYY-MM-DD en America/La_Paz', () => {
      expect(fechaDeHoy(ANCLA)).toBe('2026-07-30');
    });

    it('usa Date.now() si no recibe argumento', () => {
      expect(() => fechaDeHoy()).not.toThrow();
      expect(fechaDeHoy()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('cruza medianoche UTC correctamente (America/La_Paz va 4h detrás)', () => {
      // 2026-07-31T02:00:00Z todavía es 2026-07-30 22:00 en La Paz.
      const casiMedianoche = new Date('2026-07-31T02:00:00Z');
      expect(fechaDeHoy(casiMedianoche)).toBe('2026-07-30');
    });
  });

  describe('diaSiguiente', () => {
    it('avanza un día sin cruzarse por el desfase de zona', () => {
      expect(diaSiguiente('2026-08-11')).toBe('2026-08-12');
    });

    it('cruza el cambio de mes', () => {
      expect(diaSiguiente('2026-07-31')).toBe('2026-08-01');
    });
  });

  // Se compara como string contra PORTADAS_CRON_HORA (EdicionService), así que
  // el ancho fijo de dos dígitos y el ciclo de 24h no son cosméticos.
  describe('horaDeHoy', () => {
    it("devuelve 'HH:MM' de 24h en America/La_Paz", () => {
      expect(horaDeHoy(new Date('2026-08-12T02:30:00Z'))).toBe('22:30');
    });

    it('a medianoche devuelve 00:00, no 24:00', () => {
      expect(horaDeHoy(new Date('2026-08-12T04:00:00Z'))).toBe('00:00');
    });

    it('ordena como string igual que el reloj', () => {
      expect(horaDeHoy(new Date('2026-08-12T09:05:00Z')) < '06:00').toBe(true); // 05:05
      expect(horaDeHoy(new Date('2026-08-12T11:05:00Z')) < '06:00').toBe(false); // 07:05
    });
  });

  describe('fechaLarga', () => {
    it("compone 'jueves 30 de julio de 2026' sin coma", () => {
      expect(fechaLarga(ANCLA)).toBe('jueves 30 de julio de 2026');
    });
  });

  describe('diaSemana', () => {
    it("devuelve 'jueves' en minúscula", () => {
      expect(diaSemana(ANCLA)).toBe('jueves');
    });
  });

  describe('diaNumero', () => {
    it("devuelve '30'", () => {
      expect(diaNumero(ANCLA)).toBe('30');
    });
  });

  describe('casillasCalendario', () => {
    it('devuelve 6 casillas por default: 3 días antes, hoy y 2 después', () => {
      const casillas = casillasCalendario(ANCLA);

      expect(casillas.map((c) => c.dia)).toEqual(['27', '28', '29', '30', '31', '1']);
    });

    it('marca como hoy exactamente una casilla, la del día de la edición', () => {
      const casillas = casillasCalendario(ANCLA);

      expect(casillas.filter((c) => c.hoy)).toHaveLength(1);
      expect(casillas.find((c) => c.hoy)?.dia).toBe('30');
    });

    it('cruza el cambio de mes sin saltar días (31 de julio → 1 de agosto)', () => {
      const casillas = casillasCalendario(ANCLA, 1, 3);

      expect(casillas.map((c) => c.dia)).toEqual(['29', '30', '31', '1', '2']);
    });

    // 2026-08-01 01:00 UTC todavía es 31 de julio en La Paz (UTC-4): si el
    // cálculo usara la zona del server en vez de America/La_Paz, marcaría
    // como 'hoy' la casilla del 1 de agosto.
    it('ancla el día de hoy a America/La_Paz, no a la zona del server', () => {
      const casillas = casillasCalendario(new Date('2026-08-01T01:00:00Z'));

      expect(casillas.find((c) => c.hoy)?.dia).toBe('31');
    });
  });
});