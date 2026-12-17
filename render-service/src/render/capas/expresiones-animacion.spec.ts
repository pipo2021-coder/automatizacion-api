import { AnimacionResuelta } from './recortar-animacion';
import {
  expresionAlpha,
  expresionOffset,
  filtrosDeOpacidad,
} from './expresiones-animacion';

const CANVAS = { width: 1080, height: 1920 };

describe('filtrosDeOpacidad', () => {
  it('sin transiciones de aparecer no emite ningún fade', () => {
    const anim: AnimacionResuelta = {
      entrada: { tipo: 'deslizar', desde: 'abajo', inicioS: 0, duracionS: 0.5 },
    };

    expect(filtrosDeOpacidad(anim)).toEqual([]);
  });

  it('aparecer de entrada emite un fade in sobre el alfa', () => {
    const anim: AnimacionResuelta = {
      entrada: { tipo: 'aparecer', inicioS: 0.25, duracionS: 0.5 },
    };

    expect(filtrosDeOpacidad(anim)).toEqual([
      'fade=t=in:st=0.25:d=0.5:alpha=1',
    ]);
  });

  it('aparecer de salida emite un fade out', () => {
    const anim: AnimacionResuelta = {
      salida: { tipo: 'aparecer', inicioS: 3.5, duracionS: 0.5 },
    };

    expect(filtrosDeOpacidad(anim)).toEqual([
      'fade=t=out:st=3.5:d=0.5:alpha=1',
    ]);
  });

  // `alpha=1` es lo que hace que el fade toque el canal alfa en vez de
  // fundir contra negro. Sin eso, una capa que "aparece" arrancaría como un
  // rectángulo negro sobre el video.
  it('siempre pide alpha=1', () => {
    const anim: AnimacionResuelta = {
      entrada: { tipo: 'aparecer', inicioS: 0, duracionS: 1 },
      salida: { tipo: 'aparecer', inicioS: 3, duracionS: 1 },
    };

    for (const filtro of filtrosDeOpacidad(anim)) {
      expect(filtro).toContain('alpha=1');
    }
  });
});

describe('expresionOffset', () => {
  it('sin deslizamiento devuelve 0 constante', () => {
    const anim: AnimacionResuelta = {
      entrada: { tipo: 'aparecer', inicioS: 0, duracionS: 0.5 },
    };

    expect(expresionOffset(anim, 'x', CANVAS)).toBe('0');
    expect(expresionOffset(anim, 'y', CANVAS)).toBe('0');
  });

  it('un deslizamiento horizontal no mueve el eje y', () => {
    const anim: AnimacionResuelta = {
      entrada: { tipo: 'deslizar', desde: 'izquierda', inicioS: 0, duracionS: 0.5 },
    };

    expect(expresionOffset(anim, 'y', CANVAS)).toBe('0');
    expect(expresionOffset(anim, 'x', CANVAS)).not.toBe('0');
  });

  it('desde la izquierda arranca fuera del lienzo y termina en su lugar', () => {
    const anim: AnimacionResuelta = {
      entrada: { tipo: 'deslizar', desde: 'izquierda', inicioS: 0, duracionS: 0.5 },
    };

    const expr = expresionOffset(anim, 'x', CANVAS);

    expect(evaluar(expr, 0)).toBeCloseTo(-1080, 0);
    expect(evaluar(expr, 0.25)).toBeCloseTo(-540, 0);
    expect(evaluar(expr, 0.5)).toBeCloseTo(0, 0);
    expect(evaluar(expr, 3)).toBeCloseTo(0, 0);
  });

  it('respeta el retardo: antes de empezar sigue fuera', () => {
    const anim: AnimacionResuelta = {
      entrada: { tipo: 'deslizar', desde: 'derecha', inicioS: 1, duracionS: 0.5 },
    };

    const expr = expresionOffset(anim, 'x', CANVAS);

    expect(evaluar(expr, 0)).toBeCloseTo(1080, 0);
    expect(evaluar(expr, 0.9)).toBeCloseTo(1080, 0);
    expect(evaluar(expr, 1.5)).toBeCloseTo(0, 0);
  });

  it('desde arriba usa el alto del lienzo, no el ancho', () => {
    const anim: AnimacionResuelta = {
      entrada: { tipo: 'deslizar', desde: 'arriba', inicioS: 0, duracionS: 0.5 },
    };

    expect(evaluar(expresionOffset(anim, 'y', CANVAS), 0)).toBeCloseTo(-1920, 0);
  });

  it('la salida deslizante se va del lienzo al final', () => {
    const anim: AnimacionResuelta = {
      salida: { tipo: 'deslizar', desde: 'abajo', inicioS: 3.5, duracionS: 0.5 },
    };

    const expr = expresionOffset(anim, 'y', CANVAS);

    expect(evaluar(expr, 0)).toBeCloseTo(0, 0);
    expect(evaluar(expr, 3.75)).toBeCloseTo(960, 0);
    expect(evaluar(expr, 4)).toBeCloseTo(1920, 0);
  });

  // Entrada y salida se COMPONEN: las dos son desplazamientos respecto de la
  // posición final, así que se suman. Si se resolvieran con un `if` anidado,
  // el orden de las ramas decidiría cuál gana y la composición dejaría de ser
  // conmutativa.
  it('compone entrada y salida en el mismo eje', () => {
    const anim: AnimacionResuelta = {
      entrada: { tipo: 'deslizar', desde: 'izquierda', inicioS: 0, duracionS: 0.5 },
      salida: { tipo: 'deslizar', desde: 'derecha', inicioS: 3.5, duracionS: 0.5 },
    };

    const expr = expresionOffset(anim, 'x', CANVAS);

    expect(evaluar(expr, 0)).toBeCloseTo(-1080, 0);
    expect(evaluar(expr, 2)).toBeCloseTo(0, 0);
    expect(evaluar(expr, 4)).toBeCloseTo(1080, 0);
  });
});


describe('expresionAlpha', () => {
  it('sin aparecer no emite expresión', () => {
    expect(
      expresionAlpha({ entrada: { tipo: 'deslizar', desde: 'abajo', inicioS: 0, duracionS: 0.5 } }),
    ).toBeUndefined();
  });

  it('la entrada va de 0 a 1 durante la transición', () => {
    const expr = expresionAlpha({ entrada: { tipo: 'aparecer', inicioS: 0, duracionS: 0.5 } })!;

    expect(evaluar(expr, 0)).toBeCloseTo(0, 3);
    expect(evaluar(expr, 0.25)).toBeCloseTo(0.5, 3);
    expect(evaluar(expr, 0.5)).toBeCloseTo(1, 3);
    expect(evaluar(expr, 3)).toBeCloseTo(1, 3);
  });

  it('respeta el retardo', () => {
    const expr = expresionAlpha({ entrada: { tipo: 'aparecer', inicioS: 1, duracionS: 1 } })!;

    expect(evaluar(expr, 0.5)).toBeCloseTo(0, 3);
    expect(evaluar(expr, 1.5)).toBeCloseTo(0.5, 3);
  });

  it('la salida va de 1 a 0', () => {
    const expr = expresionAlpha({ salida: { tipo: 'aparecer', inicioS: 3.5, duracionS: 0.5 } })!;

    expect(evaluar(expr, 0)).toBeCloseTo(1, 3);
    expect(evaluar(expr, 3.75)).toBeCloseTo(0.5, 3);
    expect(evaluar(expr, 4)).toBeCloseTo(0, 3);
  });

  // Se multiplican, no se encadenan con ramas: una capa que aparece y despues
  // desaparece tiene que valer 1 en el medio y 0 en los dos extremos.
  it('compone entrada y salida', () => {
    const expr = expresionAlpha({
      entrada: { tipo: 'aparecer', inicioS: 0, duracionS: 0.5 },
      salida: { tipo: 'aparecer', inicioS: 3.5, duracionS: 0.5 },
    })!;

    expect(evaluar(expr, 0)).toBeCloseTo(0, 3);
    expect(evaluar(expr, 2)).toBeCloseTo(1, 3);
    expect(evaluar(expr, 4)).toBeCloseTo(0, 3);
  });
});

// Evalúa la expresión de FFmpeg en JS para un `t` dado. Solo soporta el
// subconjunto que estas funciones emiten (min, max y aritmética), y existe
// para poder verificar el VALOR de la expresión en instantes concretos en vez
// de comparar strings: un test de string pasa igual con la fórmula al revés.
function evaluar(expresion: string, t: number): number {
  const js = expresion
    .replace(/\bmin\(/g, 'Math.min(')
    .replace(/\bmax\(/g, 'Math.max(')
    .replace(/\bt\b/g, String(t));
  // eslint-disable-next-line no-new-func
  return Function(`"use strict"; return (${js});`)() as number;
}
