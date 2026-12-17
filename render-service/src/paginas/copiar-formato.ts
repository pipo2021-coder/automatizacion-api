import { Capa, Efectos, esCapaTexto } from '../render/capas/capa.types';

export interface LienzoCanonico {
  w: number;
  h: number;
}

// Campos de MEDIDA propios de una capa de texto (título/bajada/chip) que se
// escalan con el factor MENOR — igual criterio que `escalarCapaTexto`
// (escalar-capas.ts, fase 1): un tamaño de fuente o un radio con dos
// factores distintos deforma la tipografía / deja de ser un arco. `chip`
// además trae `pad_x`/`margen`/`max_width`, ausentes en título/bajada.
const CAMPOS_TEXTO_FACTOR_MENOR = [
  'tamano',
  'interlineado',
  'placa_pad',
  'placa_alto',
  'halo_radio',
  'pad_x',
  'radio',
  'margen',
  'max_width',
] as const;

// Redondeo entero POR CAMPO, nunca sumando valores ya escalados — mismo
// criterio que `escalarCapaTexto`/`computeScaledTextGeometry`: la fase 1
// perdió dos días a `round(a·s) + round(b·s) ≠ round((a+b)·s)`.
//
// I1 (revisión de Task 5): esta función tiene que tolerar `null`, no solo
// `undefined` — a diferencia de `guardar()` (que recién ESCRIBE), este
// endpoint LEE de Mongo, y un campo opcional que el cliente nunca mandó
// sobrevive el ValidationPipe global como key propia en `undefined` y
// Mongo lo persiste como `null` (Restricción #3, carried — la misma trampa
// que `limpiarUndefinedProfundo` resuelve del lado de la escritura).
// `Math.round(null * factor)` da `0` por la coerción numérica de JS
// (`null` → `0` en una multiplicación), y ese `0` no es inocuo:
// `construir-pasos.ts` resuelve `chip.max_width ?? <fallback del lienzo>`,
// y `??` trata `null`/`undefined` como "no declarado" pero NO trata `0`
// como ausente — un `max_width: 0` post-reescalado reemplaza el fallback
// por un techo de ancho real de cero píxeles. Por eso esta función NUNCA
// convierte: si no es un `number`, lo devuelve tal cual llegó (`null` sigue
// siendo `null`, `undefined` sigue siendo `undefined`).
function escalarValor(
  valor: number | null | undefined,
  factor: number,
): number | null | undefined {
  return typeof valor === 'number' ? Math.round(valor * factor) : valor;
}

// Arranca un formato desde otro ya compuesto, reescalando entre dos lienzos
// canónicos. Heurística de arranque, no una conversión exacta: la geometría
// usa el factor propio de CADA eje (x/w con el factor de ancho, y/h con el
// de alto — estira o comprime libremente), pero tipografía y radios usan el
// factor MENOR de los dos, porque una tipografía estirada por un solo eje se
// deforma y un radio de esquina con dos factores deja de ser un arco.
export function reescalarCapas(
  capas: Capa[],
  origen: LienzoCanonico,
  destino: LienzoCanonico,
): Capa[] {
  const factorX = destino.w / origen.w;
  const factorY = destino.h / origen.h;
  const factorMenor = Math.min(factorX, factorY);

  return capas.map((capaOriginal) => {
    // `base` arranca como un SPREAD SUPERFICIAL de la capa original — trae
    // cualquier key que tuviera tal cual (incluida una en `null` post-Mongo,
    // o del todo ausente). Ese spread NO es lo que evita que un campo
    // opcional AUSENTE en el original (p.ej. un título sin `interlineado`)
    // termine con esa key en `undefined` acá — eso lo hace el guard
    // `'campo' in base`/`in capaOriginal` de cada bloque de reescalado de
    // abajo: solo reescribe un campo si esa key YA estaba presente (con
    // cualquier valor, incluido `null`), nunca la agrega de cero.
    const base: Capa = {
      ...capaOriginal,
      x: Math.round(capaOriginal.x * factorX),
      y: Math.round(capaOriginal.y * factorY),
      w: Math.round(capaOriginal.w * factorX),
      h: Math.round(capaOriginal.h * factorY),
    };

    if (base.tipo === 'forma' && 'radio' in base) {
      base.radio = escalarValor(base.radio, factorMenor) as number | undefined;
    }

    // I2 (revisión de Task 5): `texto_fijo` es una CapaGrafica (ver
    // capa.types.ts — TIPOS_GRAFICOS incluye 'texto_fijo'), así que
    // `esCapaTexto` de abajo NO lo alcanza. Pero `CapaTextoFijo.tamano` es
    // un tamaño de fuente REQUERIDO (no opcional) — exactamente la clase de
    // medida canónica que la regla del brief manda escalar con el factor
    // menor, sin calificar por tipo de capa. Al ser requerido (como
    // `ZonaTextoComun.tamano`, tratado igual en `escalar-capas.ts`), no
    // hace falta el guard de presencia de los campos opcionales de abajo.
    if (base.tipo === 'texto_fijo') {
      base.tamano = Math.round(base.tamano * factorMenor);
    }

    if (esCapaTexto(base)) {
      for (const campo of CAMPOS_TEXTO_FACTOR_MENOR) {
        // `campo in base` cubre tanto los campos comunes a título/bajada/
        // chip (tamano, interlineado, placa_*, halo_radio) como los propios
        // del chip (pad_x, radio, margen, max_width) — un título nunca trae
        // `pad_x`, así que el bucle no le agrega esa key.
        if (campo in base) {
          const valorActual = (
            base as unknown as Record<string, number | null | undefined>
          )[campo];
          (base as unknown as Record<string, number | null | undefined>)[campo] = escalarValor(
            valorActual,
            factorMenor,
          );
        }
      }
    }

    // Ruling del reviewer (Task 5, Minor 3 subido a Important): los efectos
    // (sombra, desenfoque) son medidas CANÓNICAS igual que un radio —
    // `plancha-svg.ts` los emite tal cual al SVG de la plancha, que se arma
    // en espacio canónico y se rasteriza al ancho del lienzo. Omitirlos deja
    // una sombra con offset absoluto después de cambiar de lienzo.
    if (base.efectos) {
      base.efectos = escalarEfectos(base.efectos, factorX, factorY, factorMenor);
    }

    return base;
  });
}

// `dx` es un desplazamiento HORIZONTAL — factor de ANCHO puro, no el menor
// (es el único lugar de todo el archivo donde un factor por eje es lo
// correcto para algo que no es geometría x/y/w/h). `dy` es un
// desplazamiento VERTICAL — factor de ALTO. Los dos desenfoques (el de la
// sombra y el de la capa) usan el factor MENOR, mismo criterio que un radio
// de esquina: un blur con dos factores distintos deja de ser circular.
function escalarEfectos(
  efectos: Efectos,
  factorX: number,
  factorY: number,
  factorMenor: number,
): Efectos {
  // Objeto armado campo por campo, mismo criterio que el resto del
  // archivo: `desenfoque` (top-level) solo se reescribe si la key YA
  // estaba presente en el original, para no introducir una key nueva en
  // `undefined` cuando el original nunca la tuvo.
  const resultado: Efectos = {};

  if (efectos.sombra) {
    resultado.sombra = {
      ...efectos.sombra,
      dx: Math.round(efectos.sombra.dx * factorX),
      dy: Math.round(efectos.sombra.dy * factorY),
      desenfoque: Math.round(efectos.sombra.desenfoque * factorMenor),
    };
  }

  if ('desenfoque' in efectos) {
    resultado.desenfoque = escalarValor(efectos.desenfoque, factorMenor) as number | undefined;
  }

  return resultado;
}
