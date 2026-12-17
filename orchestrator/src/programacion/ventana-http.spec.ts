import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { repartirOBadRequest, ventanaDeCampos } from './ventana-http';

const config = { get: jest.fn(() => undefined) } as unknown as ConfigService;

describe('ventanaDeCampos', () => {
  it('sin campos no hay programación', () => {
    expect(ventanaDeCampos(undefined, undefined)).toBeUndefined();
  });

  it('con un solo campo es un 400', () => {
    expect(() => ventanaDeCampos('2026-09-23T18:00:00-04:00', undefined)).toThrow(
      BadRequestException,
    );
  });

  it('con los dos devuelve las fechas', () => {
    expect(ventanaDeCampos('2026-09-23T18:00:00-04:00', '2026-09-23T21:00:00-04:00')).toEqual({
      inicio: new Date('2026-09-23T22:00:00Z'),
      fin: new Date('2026-09-24T01:00:00Z'),
    });
  });
});

describe('repartirOBadRequest', () => {
  it('traduce una ventana inválida a 400 con el mensaje del reparto', () => {
    const ahora = new Date('2026-09-23T12:00:00Z');
    expect(() =>
      repartirOBadRequest(
        [{ id: 'd1', paginaId: 'p1' }],
        { inicio: ahora, fin: ahora },
        config,
        ahora,
      ),
    ).toThrow(BadRequestException);
  });

  it('usa 20 s de espaciado si PUBLICACION_ESPACIADO_MS no está', () => {
    const ahora = new Date('2026-09-23T12:00:00Z');
    const inicio = new Date(ahora.getTime() + 10 * 60_000);
    // 3 destinos × 20 s = 60 s: una ventana de 59 s no alcanza.
    expect(() =>
      repartirOBadRequest(
        [
          { id: 'a', paginaId: 'p1' },
          { id: 'b', paginaId: 'p2' },
          { id: 'c', paginaId: 'p3' },
        ],
        { inicio, fin: new Date(inicio.getTime() + 59_000) },
        config,
        ahora,
      ),
    ).toThrow(/3 destinos/);
  });
});
