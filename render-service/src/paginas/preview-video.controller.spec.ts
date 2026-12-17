import { recorteDe } from './preview-video.controller';
import { Capa } from '../render/capas/capa.types';

const capaCon = (animacion: unknown): Capa =>
  ({
    id: 'x', nombre: 'X', tipo: 'imagen', visible: true, bloqueada: false,
    x: 0, y: 0, w: 10, h: 10, archivo: 'a.svg', ajuste: 'contener',
    animacion,
  }) as Capa;

describe('recorteDe', () => {
  it('sin animaciones no reporta recorte', () => {
    expect(recorteDe([capaCon(undefined)])).toBeUndefined();
  });

  it('una animación que entra holgada en los 4 s no reporta recorte', () => {
    const capa = capaCon({
      entrada: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 500 },
      salida: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 500 },
    });

    expect(recorteDe([capa])).toBeUndefined();
  });

  it('reporta cuando la salida se acorta', () => {
    const capa = capaCon({
      entrada: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 3000 },
      salida: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 3000 },
    });

    expect(recorteDe([capa])).toBe('salida-acortada');
  });

  it('reporta cuando la salida se omite entera', () => {
    const capa = capaCon({
      entrada: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 4000 },
      salida: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 1000 },
    });

    expect(recorteDe([capa])).toBe('salida-omitida');
  });

  // Se reporta lo MAS severo: que una capa haya perdido la salida entera
  // importa mas que otra que solo se acorto.
  it('la omisión gana sobre el acortamiento', () => {
    const acortada = capaCon({
      entrada: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 3000 },
      salida: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 3000 },
    });
    const omitida = capaCon({
      entrada: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 4000 },
      salida: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 1000 },
    });

    expect(recorteDe([acortada, omitida])).toBe('salida-omitida');
    expect(recorteDe([omitida, acortada])).toBe('salida-omitida');
  });
});
