import {
  Capa,
  CapaContenido,
  CapaImagen,
  CapaTextoFijo,
  CapaTitulo,
} from '../render/capas/capa.types';
import { reescalarCapas } from './copiar-formato';

// Helpers mínimos por tipo — mismo criterio que capas.service.spec.ts: solo
// los campos que cada tipo exige, para que un test que solo le importa `x`
// no tenga que enumerar los otros 10.
function capa(overrides: Partial<CapaContenido> = {}): CapaContenido {
  return {
    id: 'c1', nombre: 'Video', visible: true, bloqueada: false,
    x: 0, y: 0, w: 1080, h: 1920, tipo: 'contenido', ajuste: 'contener',
    ...overrides,
  };
}

function titulo(overrides: Partial<CapaTitulo> = {}): CapaTitulo {
  return {
    id: 't1', nombre: 'Título', visible: true, bloqueada: false,
    x: 60, y: 1400, w: 960, h: 130, tipo: 'titulo',
    fuente: './assets/default/DejaVuSans-Bold.ttf',
    tamano: 52, color: 'white', anchor: 'abajo', align: 'izquierda',
    ...overrides,
  };
}

function imagen(overrides: Partial<CapaImagen> = {}): CapaImagen {
  return {
    id: 'i1', nombre: 'Logo', visible: true, bloqueada: false,
    x: 0, y: 0, w: 200, h: 200, tipo: 'imagen',
    archivo: './logo.svg', ajuste: 'contener',
    ...overrides,
  };
}

function textoFijo(overrides: Partial<CapaTextoFijo> = {}): CapaTextoFijo {
  return {
    id: 'tf1', nombre: 'Crédito', visible: true, bloqueada: false,
    x: 10, y: 10, w: 300, h: 40, tipo: 'texto_fijo',
    texto: 'PARTE DE LA RED', fuente: './f.ttf', tamano: 24,
    color: 'white', align: 'izquierda',
    ...overrides,
  };
}

describe('reescalarCapas', () => {
  const origen = { w: 1080, h: 1920 };

  it('escala geometría con el factor de cada eje', () => {
    const [c] = reescalarCapas(
      [capa({ x: 108, y: 192, w: 540, h: 960 })],
      origen,
      { w: 2160, h: 1920 },
    );
    expect(c).toMatchObject({ x: 216, y: 192, w: 1080, h: 960 });
  });

  it('escala la tipografía con el factor MENOR, para no deformarla', () => {
    // factorX = 2160/1080 = 2, factorY = 1920/1920 = 1 → min = 1
    const [c] = reescalarCapas([titulo({ tamano: 100 })], origen, { w: 2160, h: 1920 });
    expect((c as CapaTitulo).tamano).toBe(100);
  });

  it('no toca lo que no es una medida', () => {
    const [c] = reescalarCapas(
      [titulo({ color: 'white', anchor: 'abajo' })],
      origen,
      { w: 540, h: 960 },
    );
    expect(c).toMatchObject({ color: 'white', anchor: 'abajo' });
  });

  it('conserva el archivo de una capa de imagen', () => {
    const [c] = reescalarCapas([imagen({ archivo: './a.svg' })], origen, { w: 540, h: 960 });
    expect((c as CapaImagen).archivo).toBe('./a.svg');
  });

  it('redondea, igual que el resto del pipeline', () => {
    const [c] = reescalarCapas([capa({ x: 101 })], origen, { w: 540, h: 960 });
    expect(c.x).toBe(51);
  });

  // No cubierto por el bloque literal del brief pero exigido por la
  // Restricción #3 (carried): reescalar no puede introducir keys en
  // `undefined` — una capa de título sin `interlineado` no debe terminar
  // con `interlineado: undefined` como key propia, porque eso reproduce el
  // bug de Mongo→null que limpiarUndefinedProfundo ya resuelve del lado de
  // `guardar()`.
  it('no introduce keys en undefined para campos opcionales ausentes', () => {
    const [c] = reescalarCapas([titulo()], origen, { w: 540, h: 960 });
    expect(Object.prototype.hasOwnProperty.call(c, 'interlineado')).toBe(false);
  });

  it('escala los campos propios del chip con el factor menor', () => {
    const chip: Capa = {
      id: 'ch1', nombre: 'Chip', visible: true, bloqueada: false,
      x: 40, y: 40, w: 300, h: 60, tipo: 'chip',
      fuente: './f.ttf', tamano: 30, color: 'white',
      anchor: 'arriba', align: 'izquierda',
      pad_x: 20, radio: 10, margen: 8, max_width: 400,
    };
    // factorX = 2160/1080 = 2, factorY = 1920/1920 = 1 → min = 1
    const [c] = reescalarCapas([chip], origen, { w: 2160, h: 1920 });
    expect(c).toMatchObject({ pad_x: 20, radio: 10, margen: 8, max_width: 400 });
  });

  it('escala una capa de forma (radio) con el factor menor', () => {
    const forma: Capa = {
      id: 'f1', nombre: 'Rect', visible: true, bloqueada: false,
      x: 0, y: 0, w: 100, h: 100, tipo: 'forma',
      relleno: { modo: 'solido', color: '#fff' },
      radio: 20,
    };
    const [c] = reescalarCapas([forma], origen, { w: 2160, h: 1920 });
    expect(c).toMatchObject({ radio: 20 });
  });

  // Minor de la revisión de Task 5: los tres tests de "factor menor" de
  // arriba (tipografía, chip, forma) van todos de 1080×1920 a 2160×1920 —
  // ahí factorY=1 y factorMenor=min(2,1)=1=factorY, así que un bug que
  // hardcodeara "siempre factorY" (en vez de Math.min) pasaría los tres
  // igual. Este caso invierte cuál de los dos ejes es el menor
  // (factorX=1080/1080=1, factorY=3840/1920=2, factorMenor=1=factorX) —
  // solo Math.min real pasa AMBOS escenarios.
  it('usa el factor menor incluso cuando es el del ANCHO, no el del alto', () => {
    const [c] = reescalarCapas(
      [titulo({ tamano: 100 })],
      origen,
      { w: 1080, h: 3840 },
    );
    expect((c as CapaTitulo).tamano).toBe(100);
  });

  // I1 de la revisión de Task 5: la entrada de este endpoint sale DE MONGO
  // (a diferencia de `guardar()`, que recién escribe) — un campo opcional
  // que el cliente nunca mandó sobrevive el ValidationPipe global como key
  // `undefined` y Mongo lo persiste como `null` (Restricción #3, carried).
  // `Math.round(null * factor)` da `0` por la coerción numérica de JS
  // (`null` → `0`), y un `0` NO es lo mismo que "ausente": no debe
  // aparecer donde el dato real era "nunca configurado".
  describe('I1 — null (post-Mongo) no se convierte en 0', () => {
    it('preserva null en vez de convertirlo en 0 (interlineado)', () => {
      const conNullDeMongo = { ...titulo(), interlineado: null } as unknown as CapaTitulo;
      const [c] = reescalarCapas([conNullDeMongo], origen, { w: 2160, h: 1920 });
      expect((c as CapaTitulo).interlineado).toBeNull();
      expect((c as CapaTitulo).interlineado).not.toBe(0);
    });

    // El caso que de verdad importa: `construir-pasos.ts` usa
    // `chip.max_width ?? <fallback derivado del lienzo>` — `??` trata
    // `null`/`undefined` como "no declarado" pero NO trata `0` como
    // ausente. Un `max_width: 0` post-reescalado reemplazaría el
    // fallback por un techo de ancho real de cero píxeles.
    it('preserva null en max_width de un chip (el que rompe el fallback ?? si se vuelve 0)', () => {
      const chipConNull = {
        id: 'ch1', nombre: 'Chip', visible: true, bloqueada: false,
        x: 40, y: 40, w: 300, h: 60, tipo: 'chip',
        fuente: './f.ttf', tamano: 30, color: 'white',
        anchor: 'arriba', align: 'izquierda',
        max_width: null,
      } as unknown as Capa;
      const [c] = reescalarCapas([chipConNull], origen, { w: 2160, h: 1920 });
      expect((c as { max_width?: number | null }).max_width).toBeNull();
    });
  });

  // I2 de la revisión de Task 5: `texto_fijo` es una CapaGrafica (no una
  // CapaTexto), así que el bucle gateado por `esCapaTexto` no lo alcanza —
  // pero `CapaTextoFijo.tamano` es exactamente la clase de medida
  // (tamaño de fuente) que la regla del brief manda escalar con el factor
  // menor, sin calificar por tipo de capa.
  it('escala CapaTextoFijo.tamano con el factor menor (I2)', () => {
    // factorX = factorY = 540/1080 = 0.5 acá a propósito (no 1 como el
    // resto de los ejemplos de esta suite) — con factor 1 esta prueba no
    // discrimina "se escaló" de "se dejó pasar intacto": 24*1 === 24. Con
    // 0.5 el resultado ES DISTINTO del original si y solo si el código de
    // verdad multiplica por el factor.
    const [c] = reescalarCapas([textoFijo({ tamano: 24 })], origen, { w: 540, h: 960 });
    expect((c as CapaTextoFijo).tamano).toBe(12);
  });

  // Ruling del reviewer (Minor 3 subido a Important, Task 5): los efectos
  // (sombra, desenfoque) son medidas CANÓNICAS igual que un radio —
  // `plancha-svg.ts` los emite tal cual al SVG de la plancha, armado en
  // espacio canónico. `dx` es un desplazamiento horizontal (factor de
  // ANCHO), `dy` es un desplazamiento vertical (factor de ALTO) — es el
  // único lugar donde los factores por eje son correctos para algo que no
  // es geometría x/y/w/h — y los dos desenfoques (el de la sombra y el de
  // la capa) van con el factor MENOR, mismo criterio que un radio.
  describe('Ruling — efectos (sombra y desenfoque) se escalan', () => {
    it('escala sombra.dx por el factor X, sombra.dy por el factor Y, y los desenfoques por el menor', () => {
      const conSombra: Capa = {
        ...capa({}),
        efectos: {
          sombra: { dx: 10, dy: 10, desenfoque: 8, color: '#000', alfa: 0.5 },
          desenfoque: 6,
        },
      };
      // factorX = 2160/1080 = 2, factorY = 1920/1920 = 1 → min = 1
      const [c] = reescalarCapas([conSombra], origen, { w: 2160, h: 1920 });
      expect(c.efectos?.sombra).toMatchObject({
        dx: 20, dy: 10, desenfoque: 8, color: '#000', alfa: 0.5,
      });
      expect(c.efectos?.desenfoque).toBe(6);
    });

    it('no introduce claves en undefined en efectos cuando solo viene la sombra', () => {
      const conSombra: Capa = {
        ...capa({}),
        efectos: { sombra: { dx: 10, dy: 10, desenfoque: 8, color: '#000', alfa: 0.5 } },
      };
      const [c] = reescalarCapas([conSombra], origen, { w: 2160, h: 1920 });
      expect(Object.prototype.hasOwnProperty.call(c.efectos, 'desenfoque')).toBe(false);
    });
  });
});
