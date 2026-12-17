import * as opentype from 'opentype.js';
import { join } from 'node:path';
import { wrapTextToWidth, wrapTextToFit, shrinkTextToWidth } from './text-wrap';

const FONT_PATH = join(
  __dirname,
  '..',
  '..',
  'assets',
  'default',
  'DejaVuSans-Bold.ttf',
);
const FONT_SIZE_PX = 65;

describe('wrapTextToWidth', () => {
  it('returns a short headline as a single line, untouched, when it already fits', () => {
    const text = 'Titular corto';

    const wrapped = wrapTextToWidth(text, FONT_PATH, FONT_SIZE_PX, 2000);

    expect(wrapped).toBe('Titular corto');
    expect(wrapped).not.toContain('\n');
  });

  it('wraps a long headline into multiple lines, each within the available width', () => {
    const text =
      'Este es un titular de prueba bastante largo pensado para forzar el wrap en varias lineas distintas';
    const maxWidthPx = 400;

    const wrapped = wrapTextToWidth(text, FONT_PATH, FONT_SIZE_PX, maxWidthPx);
    const lines = wrapped.split('\n');
    const font = opentype.loadSync(FONT_PATH);

    expect(lines.length).toBeGreaterThan(1);
    // Every produced line must respect the safety-margined budget FFmpeg
    // will actually render at.
    lines.forEach((line) => {
      expect(font.getAdvanceWidth(line, FONT_SIZE_PX)).toBeLessThanOrEqual(
        maxWidthPx,
      );
    });
    // No word from the original text may be dropped or reordered.
    expect(lines.join(' ')).toBe(text);
  });

  it('never splits a single word even when it alone exceeds the available width', () => {
    const text = 'Supercalifragilisticexpialidocious palabra corta';

    const wrapped = wrapTextToWidth(text, FONT_PATH, FONT_SIZE_PX, 50);
    const lines = wrapped.split('\n');

    expect(lines[0]).toBe('Supercalifragilisticexpialidocious');
    // The overlong first word still gets its own line, not merged with the
    // next word, and the rest keeps wrapping normally.
    expect(lines.join(' ')).toBe(text);
  });

  it('collapses pre-existing manual line breaks and re-wraps from a single paragraph, since the caller-provided ones assume the wrong geometry', () => {
    const withManualBreaks = 'Primera línea\nSegunda línea\nTercera línea';
    const asParagraph = 'Primera línea Segunda línea Tercera línea';

    const wrappedFromBreaks = wrapTextToWidth(
      withManualBreaks,
      FONT_PATH,
      FONT_SIZE_PX,
      2000,
    );
    const wrappedFromParagraph = wrapTextToWidth(
      asParagraph,
      FONT_PATH,
      FONT_SIZE_PX,
      2000,
    );

    expect(wrappedFromBreaks).toBe(wrappedFromParagraph);
    expect(wrappedFromBreaks).not.toContain('\n');
  });

  it('caches the parsed font across calls instead of re-parsing the same .ttf every time', () => {
    // Load this module in isolation so its module-level fontCache starts
    // empty, regardless of what earlier tests in this file already warmed.
    jest.isolateModules(() => {
      const opentypeIsolated = jest.requireActual('opentype.js');
      const loadSyncSpy = jest.spyOn(opentypeIsolated, 'loadSync');
      const { wrapTextToWidth: wrapIsolated } = jest.requireActual(
        './text-wrap',
      ) as typeof import('./text-wrap');

      wrapIsolated('Primer render', FONT_PATH, FONT_SIZE_PX, 2000);
      wrapIsolated('Segundo render', FONT_PATH, FONT_SIZE_PX, 2000);

      expect(loadSyncSpy).toHaveBeenCalledTimes(1);
      loadSyncSpy.mockRestore();
    });
  });

  // `wrapTextToWidth` en sí no colgaba con un ancho negativo (siempre
  // termina en O(palabras) — cada palabra decide su línea con una sola
  // comparación, sin loop de achique) pero clampearlo acá también importa
  // por consistencia: `wrapTextToFit` lo llama en cada iteración con el
  // `maxWidthPx` crudo, así que si esta función no clampeara, un ancho
  // negativo seguiría produciendo un wrap degenerado (cada palabra en su
  // propia línea, sin importar cuán angostas sean juntas) aunque
  // `wrapTextToFit` sí clampee su propio `minFontSizePx` — dos partes del
  // mismo cálculo tratando el mismo input inválido de forma distinta.
  //
  // A un tamaño de fuente chico, "Un día" entra cómodo dentro del piso de
  // 200px (~108px de ancho a 30px de fuente) — sin el piso, el ancho
  // efectivo sería negativo y ninguna combinación de palabras pasaría nunca
  // el chequeo `candidateWidth <= effectiveMaxWidthPx`, así que quedaría
  // partido en dos líneas de una palabra cada una. Que junte las dos
  // palabras es la prueba de que el piso se está aplicando de verdad — un
  // texto de una sola palabra no discrimina esto (nunca se parte, con o sin
  // piso, porque no hay una segunda palabra que combinar).
  it('con maxWidthPx negativo, el piso permite combinar palabras cortas en una línea', () => {
    const wrapped = wrapTextToWidth('Un día', FONT_PATH, 30, -500);

    expect(wrapped).toBe('Un día');
    expect(wrapped).not.toContain('\n');
  });

  // El piso corrige lo DEGENERADO, no lo chico. Un chip anclado a la
  // derecha del lienzo tiene un techo real de 140px, y subirlo a 200 lo
  // haría desbordar su caja ~43% — en el render y en `/medir` por igual, o
  // sea consistentes entre sí y los dos mal, que es la peor forma de estar
  // mal porque el editor no lo puede ver.
  //
  // El texto de prueba tiene que entrar en 200 pero NO en 140, si no el test
  // pasa con el clamp viejo puesto y no prueba nada. Medido con opentype
  // contra la fuente real a 30px: "Un día" = 108px (entra en los dos, no
  // discrimina) y "Un día claro" = 202px (no entra en ninguno, tampoco
  // discrimina). "Sol claro" = 147px es el que separa los dos casos: con el
  // piso viejo el ancho efectivo sería 200 y quedaría en una línea sola.
  it('NO sube un ancho chico pero legítimo (140px se respeta, no se sube a 200)', () => {
    const wrapped = wrapTextToWidth('Sol claro', FONT_PATH, 30, 140);

    expect(wrapped).toContain('\n');
  });
});

describe('wrapTextToFit', () => {
  it('returns the original fontSizePx untouched when the headline already fits the height budget', () => {
    const text = 'Titular corto';

    const { text: wrapped, fontSizePx } = wrapTextToFit(
      text,
      FONT_PATH,
      FONT_SIZE_PX,
      2000,
    );

    expect(wrapped).toBe('Titular corto');
    expect(fontSizePx).toBe(FONT_SIZE_PX);
  });

  it('shrinks fontSizePx in steps and re-wraps until the block height (lineCount * fontSizePx) fits the 2-original-lines budget', () => {
    const text = 'Un titular moderadamente largo para probar el achique';
    const maxWidthPx = 800;

    const { text: wrapped, fontSizePx } = wrapTextToFit(
      text,
      FONT_PATH,
      FONT_SIZE_PX,
      maxWidthPx,
    );
    const lines = wrapped.split('\n');
    const font = opentype.loadSync(FONT_PATH);

    expect(fontSizePx).toBeLessThan(FONT_SIZE_PX);
    expect(lines.length * fontSizePx).toBeLessThanOrEqual(2 * FONT_SIZE_PX);
    lines.forEach((line) => {
      expect(font.getAdvanceWidth(line, fontSizePx)).toBeLessThanOrEqual(
        maxWidthPx,
      );
    });
    expect(lines.join(' ')).toBe(text);
  });

  it('allows more than 2 lines at a smaller font when that keeps the same total height budget, instead of forcing a literal 2-line cap', () => {
    // A genuinely long headline: fits the height budget at 3 lines and a
    // smaller font before it would fit a literal 2-line cap (which would
    // need a much smaller, harder to read font). Wide enough (1200px) that
    // the floor (see next test) isn't what stops the shrink here — the
    // height budget itself is what's satisfied.
    const text =
      'Lorem Ipsum es simplemente el texto de relleno de las imprentas y archivos de texto. Lorem Ipsum ha sido el texto de relleno';
    const maxWidthPx = 1200;

    const { text: wrapped, fontSizePx } = wrapTextToFit(
      text,
      FONT_PATH,
      FONT_SIZE_PX,
      maxWidthPx,
    );
    const lines = wrapped.split('\n');

    expect(lines.length).toBeGreaterThan(2);
    expect(lines.length * fontSizePx).toBeLessThanOrEqual(2 * FONT_SIZE_PX);
    expect(lines.join(' ')).toBe(text);
  });

  it('floors fontSizePx to a fraction of the available width — not of the página font_size — so a wide font on a small font_size does not shrink into illegibility', () => {
    // Reproduces a real bug: two páginas rendering the same long headline
    // landed at very different (and one nearly illegible) final sizes
    // purely because their configured font_size differed, even though
    // both had the same available width. Flooring by maxWidthPx instead
    // keeps the minimum legible size consistent regardless of font_size.
    const text =
      'Nor again is there anyone who loves or pursues or desires to obtain pain of itself, because it is pain, but occasionally circumstances occur in which toil and pain can procure him some great pleasure.';
    const maxWidthPx = 950;

    const smallerOriginal = wrapTextToFit(text, FONT_PATH, 52, maxWidthPx);
    const largerOriginal = wrapTextToFit(text, FONT_PATH, 65, maxWidthPx);

    const expectedFloor = maxWidthPx * 0.035;
    expect(smallerOriginal.fontSizePx).toBeGreaterThanOrEqual(expectedFloor);
    expect(largerOriginal.fontSizePx).toBeGreaterThanOrEqual(expectedFloor);
    // The whole point: same available width → same floor → landing sizes
    // within a couple px of each other, not a 52 vs 65 configured
    // font_size producing wildly different (25px vs 38px) results.
    expect(
      Math.abs(smallerOriginal.fontSizePx - largerOriginal.fontSizePx),
    ).toBeLessThanOrEqual(3);
  });

  it('stops shrinking at the width-relative floor and accepts leftover overflow, rather than keep shrinking a headline that will never fit the budget', () => {
    // Same headline and width as the "allows more than 2 lines" test
    // above, but narrower (1000 vs 1200) — just enough less room that the
    // floor is reached before the height budget is actually satisfied.
    const text =
      'Lorem Ipsum es simplemente el texto de relleno de las imprentas y archivos de texto. Lorem Ipsum ha sido el texto de relleno';
    const maxWidthPx = 1000;

    const { text: wrapped, fontSizePx } = wrapTextToFit(
      text,
      FONT_PATH,
      FONT_SIZE_PX,
      maxWidthPx,
    );
    const lines = wrapped.split('\n');

    // Never shrinks below ~3.5% of the available width — an unreadably
    // tiny headline is worse than accepting the residual overflow here.
    expect(fontSizePx).toBeGreaterThanOrEqual(
      Math.floor(maxWidthPx * 0.035),
    );
    expect(fontSizePx).toBeLessThan(FONT_SIZE_PX);
    expect(lines.length * fontSizePx).toBeGreaterThan(2 * FONT_SIZE_PX);
    // Still no word dropped or reordered, even in the floor/best-effort case.
    expect(lines.join(' ')).toBe(text);
  });

  it('accepts a custom lineHeightBudget (e.g. 1 line for a subtitle) instead of the default 2', () => {
    // Verified empirically against the real font (opentype.js +
    // DejaVuSans-Bold.ttf, same fixture as "shrinks fontSizePx in steps..."
    // above): at the default budget (2) this text/width lands on 2 lines at
    // fontSizePx=43 (2*43=86 <= 130); at budget=1 the tighter target (65)
    // forces it down to fontSizePx=31 (2*31=62 <= 65) — still 2 lines (the
    // word-wrap itself doesn't change, only how much the font shrinks to
    // satisfy the height budget), well above the floor (28), so neither call
    // is floor-clamped and the difference is purely the budget parameter.
    const text = 'Un titular moderadamente largo para probar el achique';
    const maxWidthPx = 800;

    const defaultBudget = wrapTextToFit(text, FONT_PATH, FONT_SIZE_PX, maxWidthPx);
    const oneLine = wrapTextToFit(
      text,
      FONT_PATH,
      FONT_SIZE_PX,
      maxWidthPx,
      1,
    );

    expect(defaultBudget.fontSizePx).toBe(43);
    expect(oneLine.fontSizePx).toBe(31);
    const oneLineLines = oneLine.text.split('\n');
    expect(oneLineLines.length * oneLine.fontSizePx).toBeLessThanOrEqual(
      1 * FONT_SIZE_PX,
    );
    expect(oneLineLines.join(' ')).toBe(text);
  });

  it('defaults lineHeightBudget to 2 when the 5th argument is omitted, unchanged from before this parameter existed', () => {
    const text = 'Titular corto';

    const withoutParam = wrapTextToFit(text, FONT_PATH, FONT_SIZE_PX, 2000);
    const withExplicitTwo = wrapTextToFit(
      text,
      FONT_PATH,
      FONT_SIZE_PX,
      2000,
      2,
    );

    expect(withoutParam).toEqual(withExplicitTwo);
  });

  // A diferencia de shrinkTextToWidth, wrapTextToFit no colgaba con un
  // ancho negativo (su condición de salida `fitsBudget` depende solo del
  // tamaño de fuente, que sí converge a 0 independientemente del signo de
  // `maxWidthPx`) pero clampeado acá también, por el mismo `anchoSeguro` —
  // mismo criterio en las dos funciones que llaman directo a medir.ts /
  // construir-pasos.ts, para no dejar una consistente y la otra no.
  it('con maxWidthPx negativo, termina rápido y devuelve una fuente no-cero', () => {
    const result = wrapTextToFit('Un titular cualquiera', FONT_PATH, FONT_SIZE_PX, -500);

    expect(Number.isFinite(result.fontSizePx)).toBe(true);
    expect(result.fontSizePx).toBeGreaterThan(0);
  }, 2000);
});

describe('shrinkTextToWidth', () => {
  it('returns the original fontSizePx untouched when the text already fits, without wrapping to multiple lines', () => {
    const result = shrinkTextToWidth('DEPORTES', FONT_PATH, FONT_SIZE_PX, 2000);

    expect(result.text).toBe('DEPORTES');
    expect(result.fontSizePx).toBe(FONT_SIZE_PX);
  });

  it('shrinks fontSizePx in steps until the single-line width fits maxWidthPx, never wrapping to a second line', () => {
    const text = 'ENTRETENIMIENTO';
    const maxWidthPx = 250;

    const result = shrinkTextToWidth(text, FONT_PATH, FONT_SIZE_PX, maxWidthPx);
    const font = opentype.loadSync(FONT_PATH);

    expect(result.fontSizePx).toBeLessThan(FONT_SIZE_PX);
    expect(result.text).toBe(text);
    expect(font.getAdvanceWidth(result.text, result.fontSizePx)).toBeLessThanOrEqual(
      maxWidthPx,
    );
  });

  it('floors fontSizePx to the same width-relative minimum as wrapTextToFit, accepting residual overflow rather than becoming illegible', () => {
    const text = 'Un texto de categoría deliberadamente larguísimo para forzar el piso';
    const maxWidthPx = 200;

    const result = shrinkTextToWidth(text, FONT_PATH, FONT_SIZE_PX, maxWidthPx);

    expect(result.fontSizePx).toBeGreaterThanOrEqual(
      Math.floor(maxWidthPx * 0.035),
    );
    expect(result.text).toBe(text);
  });

  // Regresión de un cuelgue real (revisión de la Task 6 del editor de
  // capas): un `maxWidthPx` negativo — alcanzable desde datos guardados sin
  // cota (un chip cuyo `x` quedó más allá del borde del lienzo, ver
  // `medir.controller.ts::anchoMaximoChip`) — hacía que las DOS condiciones
  // de salida del loop de achique fueran matemáticamente imposibles:
  // `effectiveMaxWidthPx`/`minFontSizePx` quedaban negativos, así que "ancho
  // medido <= techo negativo" nunca es cierto (un ancho de avance siempre es
  // >= 0) y "próximo tamaño < piso negativo" tampoco (el tamaño decrece hacia
  // 0 por multiplicación, nunca cruza a negativo). Confirmado con una cota de
  // tiempo EXTERNA al proceso de Node (`timeout 8 npx ts-node ...`, no algo
  // que corra dentro de este mismo proceso de Jest): sin el piso de
  // `anchoSeguro`, la llamada no volvía nunca — `timeout` la mataba con
  // código de salida 124. Ver el reporte de esta tarea para el comando y la
  // salida exactos.
  //
  // El timeout de Jest de abajo (segundo argumento de `it`) es una red de
  // seguridad honesta, no una garantía: como el loop de la falla es
  // síncrono y no cede el control (sin ningún `await` de por medio), un
  // cuelgue real bloquea el mismo hilo de Node donde corre Jest — el
  // temporizador de Jest tampoco podría dispararse en ese escenario. Con el
  // fix puesto (que es lo que este test corre) la llamada termina en
  // milisegundos, así que el timeout nunca se ejerce en la práctica; sirve
  // como cota explícita para que una regresión futura falle rápido y
  // ruidoso en vez de silencioso, no como mecanismo que pueda interrumpir un
  // cuelgue síncrono ya ocurriendo.
  it('con maxWidthPx negativo, termina (no cuelga) y devuelve una fuente no-cero', () => {
    const result = shrinkTextToWidth('ECONOMIA', FONT_PATH, FONT_SIZE_PX, -3960);

    expect(Number.isFinite(result.fontSizePx)).toBe(true);
    expect(result.fontSizePx).toBeGreaterThan(0);
    expect(result.text).toBe('ECONOMIA');
  }, 2000);

  // `maxWidthPx === 0` sí terminaba incluso antes del fix (el piso de
  // tamaño de fuente se cruza de inmediato porque `0 * ratio === 0`), pero
  // devolvía `fontSizePx: 0` — "no cuelga" no es lo mismo que "es un
  // resultado usable". El piso también cubre este caso.
  it('con maxWidthPx en 0, no devuelve una fuente de tamaño 0', () => {
    const result = shrinkTextToWidth('ECONOMIA', FONT_PATH, FONT_SIZE_PX, 0);

    expect(result.fontSizePx).toBeGreaterThan(0);
  }, 2000);

  // Mitad no cerrada del mismo guard: `Math.max(maxWidthPx, MIN_WIDTH_PX)`
  // no cubre NaN (`Math.max(NaN, 200)` es NaN), así que un `maxWidthPx` NaN
  // colgaba por el mismo mecanismo que el negativo de arriba — las dos
  // condiciones de salida del loop comparan contra NaN, que nunca es ni
  // `<=` ni `<` nada. Hoy inalcanzable desde la API real (el DTO valida
  // `@IsNumber()` y JSON no tiene NaN), pero es la mitad de la clase de bug
  // que `anchoSeguro` dice cerrar — cerrada acá. Mismo criterio de cota de
  // tiempo explícita que el test de arriba: red de seguridad honesta, no
  // garantía, porque el cuelgue (si el guard se revirtiera) sería síncrono.
  it('con maxWidthPx NaN, termina (no cuelga) y devuelve una fuente no-cero', () => {
    const result = shrinkTextToWidth('ECONOMIA', FONT_PATH, FONT_SIZE_PX, NaN);

    expect(Number.isFinite(result.fontSizePx)).toBe(true);
    expect(result.fontSizePx).toBeGreaterThan(0);
    expect(result.text).toBe('ECONOMIA');
  }, 2000);
});
