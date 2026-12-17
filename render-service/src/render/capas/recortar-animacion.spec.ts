import { Animacion } from './capa.types';
import { recortarAnimacion } from './recortar-animacion';

const aparecer = (retardo_ms: number, duracion_ms: number) =>
  ({ tipo: 'aparecer', retardo_ms, duracion_ms }) as const;

describe('recortarAnimacion', () => {
  it('deja la animación intacta cuando entra holgada en el clip', () => {
    const anim: Animacion = { entrada: aparecer(0, 500), salida: aparecer(0, 500) };

    const r = recortarAnimacion(anim, 4);

    expect(r.entrada).toMatchObject({ inicioS: 0, duracionS: 0.5 });
    expect(r.recorte).toBeUndefined();
  });

  // `salida` se ancla al FINAL del clip, no al retardo: es la regla que hace
  // falta la duración real del archivo.
  it('ancla la salida al final del clip', () => {
    const r = recortarAnimacion({ salida: aparecer(0, 500) }, 4);

    expect(r.salida).toMatchObject({ inicioS: 3.5, duracionS: 0.5 });
  });

  it('la entrada tiene prioridad: la salida se acorta contra lo que queda', () => {
    const anim: Animacion = { entrada: aparecer(0, 3000), salida: aparecer(0, 3000) };

    const r = recortarAnimacion(anim, 4);

    expect(r.entrada!.duracionS).toBe(3);
    expect(r.salida!.duracionS).toBe(1);
    expect(r.salida!.inicioS).toBe(3);
    expect(r.recorte).toBe('salida-acortada');
  });

  it('si no queda lugar, la salida se omite entera', () => {
    const anim: Animacion = { entrada: aparecer(0, 4000), salida: aparecer(0, 1000) };

    const r = recortarAnimacion(anim, 4);

    expect(r.salida).toBeUndefined();
    expect(r.recorte).toBe('salida-omitida');
  });

  it('acota la entrada al clip cuando el retardo la empuja fuera', () => {
    const r = recortarAnimacion({ entrada: aparecer(3500, 2000) }, 4);

    expect(r.entrada!.inicioS + r.entrada!.duracionS).toBeLessThanOrEqual(4);
  });

  it('un retardo mayor que el clip no produce tiempos negativos', () => {
    const r = recortarAnimacion({ entrada: aparecer(9000, 500) }, 4);

    expect(r.entrada!.inicioS).toBeLessThanOrEqual(4);
    expect(r.entrada!.duracionS).toBeGreaterThanOrEqual(0);
  });

  it('conserva el tipo y la dirección del deslizamiento', () => {
    const anim: Animacion = {
      entrada: { tipo: 'deslizar', desde: 'izquierda', retardo_ms: 0, duracion_ms: 500 },
    };

    expect(recortarAnimacion(anim, 4).entrada).toMatchObject({
      tipo: 'deslizar',
      desde: 'izquierda',
    });
  });

  it('sin entrada ni salida devuelve un resultado vacío', () => {
    expect(recortarAnimacion({}, 4)).toEqual({});
  });

  // DISCRIMINANTE: con `duracionClipS` de 4 y una salida de 500ms, un
  // implementador podría anclar la salida al RETARDO (0.5) en vez de al final
  // (3.5) y los tests de "no recorta" seguirían pasando. Este fija el ancla.
  it('la salida NO se ancla al retardo', () => {
    const r = recortarAnimacion({ salida: aparecer(1000, 500) }, 10);

    expect(r.salida!.inicioS).toBe(9.5);
  });
});
