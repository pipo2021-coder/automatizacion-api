import * as opentype from 'opentype.js';

// Pinned to opentype.js 1.x on purpose (package.json's `^1.3.4` already
// blocks an accidental bump to 2.0.0 — do not relax that). Verified against
// real fonts from this repo's assets: opentype.js@2.0.0 (a) stubs out
// `loadSync` entirely (logs a deprecation notice and returns `undefined`,
// no thrown error to even catch) and (b) even when parsing via its
// replacement (`opentype.parse(readFileSync(...).buffer)`),
// `getAdvanceWidth` throws on DejaVuSans-Bold.ttf ("substitutionType : 62
// lookupType: 6 - substFormat: 2 is not yet supported" — an unsupported
// GSUB ligature substitution), which is exactly the shared default font
// used across pages without their own. 1.3.4 has neither problem.

// Parsing a .ttf on every single render is wasteful and unnecessary — the
// same página reuses the same font_path across every render, so cache the
// parsed Font by path.
const fontCache = new Map<string, opentype.Font>();

function loadFont(fontPath: string): opentype.Font {
  const cached = fontCache.get(fontPath);
  if (cached) {
    return cached;
  }
  const font = opentype.loadSync(fontPath);
  fontCache.set(fontPath, font);
  return font;
}

// Ancho real de una sola línea de texto — usado por el layout de placas
// dinámicas (zona-plate-layout.ts) para dimensionar cada placa al contenido
// real de su línea, ya wrappeada. No hace wrap ni shrink de fuente: mide tal
// cual, inflado por PLATE_WIDTH_MARGIN (ver abajo) — nunca por SAFETY_MARGIN,
// que shrinkea en la dirección opuesta a la que necesita una placa.
//
// Bug real reportado por el diseñador contra la pieza renderizada: la placa
// le comía la última letra de cada línea ("com|o", "refugi|o", "un escap|e")
// — no era un PNG horneado con texto de muestra, era esta función
// devolviendo SAFETY_MARGIN (0.95, pensado para *shrinkear* el ancho
// disponible al wrappear, ver abajo) aplicado al ancho *medido del texto*,
// achicando la placa un 5% por debajo de lo que opentype.js ya mide — y
// opentype.js typically already reports the narrower measurement of the two
// engines (ver comentario de SAFETY_MARGIN). Una placa tiene que contener el
// texto real dibujado por libfreetype, nunca quedar más angosta que lo
// medido: la dirección seguru acá es inflar, no shrinkear.
export function measureTextWidth(
  text: string,
  fontPath: string,
  fontSizePx: number,
): number {
  const font = loadFont(fontPath);
  return font.getAdvanceWidth(text, fontSizePx) * PLATE_WIDTH_MARGIN;
}

// Cuánto se infla el ancho medido de una línea antes de dimensionar su placa
// — misma magnitud que SAFETY_MARGIN (5%) pero en dirección opuesta a
// propósito: measureTextWidth necesita garantizar que la placa sea AL MENOS
// tan ancha como lo que libfreetype termina dibujando, nunca más angosta.
const PLATE_WIDTH_MARGIN = 1.05;

// opentype.js measures advance widths straight from the font's own hmtx
// table, but the real rasterizer at render time is libfreetype (via
// FFmpeg's drawtext), which applies hinting/kerning that can shave a few
// pixels off in either direction. Shrinking the available width by this
// margin before wrapping keeps us from landing a line that measures "fits"
// here but overflows the canvas once FFmpeg actually draws it — verified
// empirically against a real render (see CLAUDE.md). Tighten/loosen this if
// a real render still clips.
const SAFETY_MARGIN = 0.95;

// Piso de seguridad para `maxWidthPx` — no un piso "que se vea bien", uno que
// garantice que las dos funciones de achique de abajo SIEMPRE terminen.
//
// Bug real encontrado en revisión (Task 6 de la fase de editor de capas): un
// `maxWidthPx` <= 0 (alcanzable en la práctica — un chip cuyo `x` quedó más
// allá del borde del lienzo produce un ancho derivado negativo, y ningún DTO
// pone cota superior a `x`) rompe las DOS condiciones de salida del loop de
// `shrinkTextToWidth`: con `effectiveMaxWidthPx`/`minFontSizePx` negativos,
// "el ancho medido <= techo" nunca es cierto (un ancho de avance siempre es
// >= 0) y "el próximo tamaño < piso" tampoco (el tamaño se achica hacia 0 por
// multiplicación geométrica — nunca cruza a negativo). El resultado es un
// `while(true)` sin salida: como render-service es Node de un solo proceso,
// eso no es un 500 en una request, es el EVENT LOOP entero bloqueado —
// healthcheck incluido — hasta reiniciar el contenedor. Medido: con
// `maxWidthPx=-3960` la llamada no vuelve (probado con cota de tiempo
// externa al proceso, ver text-wrap.spec.ts).
//
// `wrapTextToFit` no cuelga con el mismo input (su condición de salida
// `fitsBudget` depende solo del tamaño de fuente, que sí converge a 0
// aunque `maxWidthPx` sea negativo) pero igual se clampea acá — mismo
// criterio, defensa en el mismo lugar para las dos funciones, y sin este
// piso devuelve un wrap degenerado (una palabra por línea) que tampoco es
// un resultado útil.
//
// Con `maxWidthPx === 0` ninguna de las dos función colgaba (`0 * ratio =
// 0`, así que el piso de tamaño de fuente se cruza de inmediato) pero
// devolvían `fontSizePx: 0` — matemáticamente "no cero" no era el problema,
// "inútil" sí lo era. El valor elegido (200px) no es arbitrario: da un piso
// de fuente de ~7px (200 * MIN_FONT_SIZE_RATIO_OF_WIDTH), chico pero
// visible en pantalla — no una fracción de píxel que redondea a 0 o 1.
const MIN_WIDTH_PX = 200;

// `Math.max(maxWidthPx, MIN_WIDTH_PX)` no cubre `NaN`: `Math.max(NaN, 200)`
// es `NaN` (cualquier comparación con NaN es `false`, así que ninguna de las
// dos ramas de `Math.max` lo descarta), y con `maxWidthPx` NaN las mismas
// condiciones de salida documentadas arriba (`width <= effectiveMaxWidthPx`,
// `nextFontSizePx < minFontSizePx`) comparan contra NaN para siempre — el
// mismo cuelgue de event loop que el piso de arriba existe para cerrar, por
// la otra mitad de la clase de bug que ese piso reclama cubrir. Hoy
// inalcanzable en la práctica (el DTO es `@IsNumber()`, JSON no tiene
// literal NaN, y las 1029 capas reales son finitas) pero cerrado igual.
// Solo se corrige lo DEGENERADO (<= 0, NaN, Infinity), nunca un ancho chico
// pero honesto. `Math.max(maxWidthPx, MIN_WIDTH_PX)` subía a 200 cualquier
// caja legítimamente angosta: un chip con `anclaje: 'fija'` en x=900 sobre
// un lienzo de 1080 tiene un techo real de 140px y se mediría contra 200,
// o sea que se pasaría de su caja ~43% — en el render Y en `/medir` por
// igual (consistentes entre sí, las dos mal). El DTO además acepta
// `max_width: 1`, así que un usuario del editor quedaba sobrescrito en
// silencio. Ninguna de las 49 páginas declara `chip_max_width` hoy (los
// techos reales rondan los 990px), así que esto no cambia ningún render
// existente.
function anchoSeguro(maxWidthPx: number): number {
  return Number.isFinite(maxWidthPx) && maxWidthPx > 0
    ? maxWidthPx
    : MIN_WIDTH_PX;
}

// Wraps `text` into `\n`-separated lines that each fit within `maxWidthPx`
// once rendered at `fontSizePx` with the font at `fontPath`, using a greedy
// word-wrap. Any line breaks already present in `text` are intentionally
// ignored: the caller may have inserted them based on a different (wrong)
// geometry assumption, so this function always re-wraps from a single
// collapsed paragraph — it is the single source of truth for line breaks.
//
// A single word that alone exceeds `maxWidthPx` is never split — it is left
// on its own (overflowing) line. This is an accepted edge case: splitting
// mid-word would need real hyphenation, which is out of scope here.
export function wrapTextToWidth(
  text: string,
  fontPath: string,
  fontSizePx: number,
  maxWidthPx: number,
): string {
  const font = loadFont(fontPath);
  const effectiveMaxWidthPx = anchoSeguro(maxWidthPx) * SAFETY_MARGIN;

  const words = text
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter((word) => word.length > 0);

  const lines: string[] = [];
  let currentLine = '';

  for (const word of words) {
    const candidate = currentLine ? `${currentLine} ${word}` : word;
    const candidateWidth = font.getAdvanceWidth(candidate, fontSizePx);

    if (candidateWidth <= effectiveMaxWidthPx || currentLine === '') {
      currentLine = candidate;
    } else {
      lines.push(currentLine);
      currentLine = word;
    }
  }

  if (currentLine !== '') {
    lines.push(currentLine);
  }

  return lines.join('\n');
}

// Every página's text_y was calibrated by hand (or by the default heuristic
// in linea-grafica-geometry.ts) against a 2-line headline — the block is
// bottom-anchored and grows upward, so anything wrapping past that budget
// grows into the space the calibration assumed was clear and can reach the
// logo. Verified against real renders: it's not a rare case, it's the
// common one for any página whose text_y wasn't hand-recalibrated (most of
// the 45 pages), and it can even happen to hand-calibrated pages given a
// long enough headline.
//
// Fix: shrink the font (in SHRINK_STEP increments) and re-wrap until the
// wrapped block's total height (lineCount * fontSizePx) fits within
// LINE_HEIGHT_BUDGET worth of the página's *original* configured font_size
// — not until it hits a literal line-count target. Budgeting by height
// instead of raw line count lets a long headline settle into more, smaller
// lines while keeping the same total footprint the calibration reserved,
// instead of forcing exactly 2 lines at whatever (possibly tiny) font size
// that takes.
//
// The floor is a fraction of maxWidthPx (the available render width), NOT
// a fraction of the página's own font_size — verified against a real
// render where that distinction mattered: Radar Illimani's condensed font
// (BebasNeue, narrow glyphs) barely needed to shrink for a long headline
// and landed readable at 38px, while the same headline on a página using
// the wide default font (DejaVuSans-Bold) shrunk under a font_size-relative
// floor down to 25-31px — inconsistently tiny across pages for the exact
// same text, purely because their configured font_size happened to be
// smaller. A floor tied to the canvas's own scale keeps the minimum
// legible size consistent regardless of font family or the página's
// font_size, at the cost of allowing more residual lines past the height
// budget for wide fonts.
const LINE_HEIGHT_BUDGET = 2;
const SHRINK_STEP = 0.9;
const MIN_FONT_SIZE_RATIO_OF_WIDTH = 0.035;

export interface WrappedFit {
  text: string;
  fontSizePx: number;
}

// Wraps `text` the same way wrapTextToWidth does, but additionally shrinks
// fontSizePx (down to MIN_FONT_SIZE_RATIO_OF_WIDTH of maxWidthPx) until the
// wrapped block's height fits the provided lineHeightBudget — or returns the
// smallest attempted size's wrap if it never does.
export function wrapTextToFit(
  text: string,
  fontPath: string,
  fontSizePx: number,
  maxWidthPx: number,
  lineHeightBudget: number = LINE_HEIGHT_BUDGET,
): WrappedFit {
  const heightBudgetPx = lineHeightBudget * fontSizePx;
  const minFontSizePx = anchoSeguro(maxWidthPx) * MIN_FONT_SIZE_RATIO_OF_WIDTH;
  let currentFontSizePx = fontSizePx;

  while (true) {
    const wrapped = wrapTextToWidth(
      text,
      fontPath,
      currentFontSizePx,
      maxWidthPx,
    );
    const lineCount = wrapped.split('\n').length;
    const fitsBudget = lineCount * currentFontSizePx <= heightBudgetPx;
    const nextFontSizePx = currentFontSizePx * SHRINK_STEP;

    if (fitsBudget || nextFontSizePx < minFontSizePx) {
      return { text: wrapped, fontSizePx: Math.round(currentFontSizePx) };
    }

    currentFontSizePx = nextFontSizePx;
  }
}

export interface ShrunkFit {
  text: string;
  fontSizePx: number;
}

// Hermana de wrapTextToFit, pero para etiquetas cortas de una sola línea (el
// chip de categoría) donde envolver a 2+ líneas no tiene sentido — la
// píldora que lo contiene es de ancho fijo, horneada en el fondo estático,
// así que la única salida cuando el texto no entra es achicar la fuente,
// nunca partirlo en líneas. Mismo SHRINK_STEP/piso que wrapTextToFit, sin
// wrap: mide el texto completo de una, nunca lo separa en palabras/líneas.
export function shrinkTextToWidth(
  text: string,
  fontPath: string,
  fontSizePx: number,
  maxWidthPx: number,
): ShrunkFit {
  const font = loadFont(fontPath);
  const effectiveMaxWidthPx = anchoSeguro(maxWidthPx) * SAFETY_MARGIN;
  const minFontSizePx = anchoSeguro(maxWidthPx) * MIN_FONT_SIZE_RATIO_OF_WIDTH;
  let currentFontSizePx = fontSizePx;

  while (true) {
    const width = font.getAdvanceWidth(text, currentFontSizePx);
    const nextFontSizePx = currentFontSizePx * SHRINK_STEP;

    if (width <= effectiveMaxWidthPx || nextFontSizePx < minFontSizePx) {
      return { text, fontSizePx: Math.round(currentFontSizePx) };
    }

    currentFontSizePx = nextFontSizePx;
  }
}
