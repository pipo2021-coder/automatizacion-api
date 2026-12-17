import { AspectRatioBucket } from '../render/geometry';

export interface DefaultTextGeometry {
  text_x: number;
  text_y: number;
  font_size: number;
}

// font_size still comes from a fixed ratio of canonical_width — calibrated
// by eye against Radar Illimani (see commit 49648f1) — since there's no
// per-página signal to derive it from. text_y is no longer a fixed ratio:
// see computeTextGeometry below.
// vertical_foto (4:5) reusa los valores de square (1:1): NUEVAS/Polimatia
// trata ambos como el mismo tratamiento editorial de "foto" (composición
// completa, distinto de los formatos de video 9:16/16:9) — ver
// REGLAS-TRANSVERSALES.md §2. Sin calibración a mano propia todavía (a
// diferencia de vertical/horizontal/square, ninguna página real llegó a
// afinar este bucket interactivamente); si eso pasa, actualizar acá.
// Partial: este módulo (calibración al subir línea gráfica por el admin)
// nunca recibe un bucket ventana_* — classifyLineaGraficaEntry solo produce
// vertical/horizontal/square/vertical_foto, y ALL_BUCKETS en
// linea-grafica.service.ts está fijo a esos 4. Las 3 entradas ventana_*
// simplemente no existen acá.
const FONT_SIZE_RATIO_OF_WIDTH: Partial<Record<AspectRatioBucket, number>> = {
  vertical: 0.06,
  horizontal: 0.029,
  square: 0.042,
  vertical_foto: 0.042,
};

// Absolute px, per bucket — was a single flat 40 for all 3 formats.
// Bumped per user request (headline sat too close to the left edge);
// exported so migrar-text-x.ts can apply the same values retroactively
// to páginas that were calibrated before this change, without
// duplicating the numbers in two places.
// Partial por el mismo motivo que FONT_SIZE_RATIO_OF_WIDTH arriba.
export const TEXT_X_DEFAULT_PX: Partial<Record<AspectRatioBucket, number>> = {
  vertical: 80,
  horizontal: 75,
  square: 70,
  vertical_foto: 70,
};

// Used only when the logo raster scan (logo-geometry.ts) fails to find any
// visible pixel — a fixed-ratio fallback so a bad/empty logo SVG can never
// block a línea gráfica upload. This is the OLD heuristic that shipped
// before the logo was taken into account at all: it's known to collide
// with a logo positioned anywhere but flush against the very top of the
// artboard (see Automatizacion/CLAUDE.md sección 6) — kept only as a
// last-resort default, not a good one.
// Partial por el mismo motivo que FONT_SIZE_RATIO_OF_WIDTH arriba.
const FALLBACK_TEXT_Y_RATIO: Partial<Record<AspectRatioBucket, number>> = {
  vertical: 0.52,
  horizontal: 0.7,
  square: 0.7,
  vertical_foto: 0.7,
};

// Gap kept between the logo's real bottom edge and the highest point the
// text block is allowed to grow into — a fraction of canonical_height so
// it scales with any artboard size.
const LOGO_CLEARANCE_RATIO = 0.02;

// How far above the canvas's bottom edge text_y anchors, per bucket. NOT a
// flat safety margin — reverse-engineered from where Noticiero Millenials,
// LP Today and El Incendiario ended up after interactive back-and-forth
// with the user to look right (text_y 1535/950/850 on canonical
// 1920/1080/1000 height ⇒ ~20%/12%/15%). An earlier version of this
// constant used a uniform ~3% (anchored almost flush against the bottom
// edge) purely for logo-collision safety — real bug: a freshly
// auto-calibrated página (Soy Paceño) then sat visibly lower on screen
// than every hand-tuned página, an inconsistency the user caught
// immediately. This is still a safety-driven anchor (see
// availableHeightPx below), just matched to the position that's already
// established as looking right for this look gráfica style, instead of
// the tightest technically-safe one.
// Partial por el mismo motivo que FONT_SIZE_RATIO_OF_WIDTH arriba.
const PREFERRED_BOTTOM_MARGIN_RATIO: Partial<
  Record<AspectRatioBucket, number>
> = {
  vertical: 0.2,
  horizontal: 0.12,
  square: 0.15,
  vertical_foto: 0.15,
};

// The true safety limit: text_y is never pushed past this, however low a
// logo sits — the block still needs the LOGO_CLEARANCE_RATIO gap kept
// above whatever ends up below it (the franja's own bottom decoration),
// and this stops the anchor from ever touching the literal edge pixel.
const ABSOLUTE_BOTTOM_MARGIN_RATIO = 0.03;

// wrapTextToFit (render/text-wrap.ts) enforces this same 2-original-lines
// height budget at render time for any headline that doesn't fit at the
// página's configured font_size — mirrored here so the *default* font_size
// this calibration picks already has room for it, instead of leaning on
// render-time shrinking to paper over a default that never had space to
// begin with. The floor is the same MIN_FONT_SIZE_RATIO_OF_WIDTH concept
// as text-wrap.ts, for the same reason: a flat px floor (this used to be a
// bare 18px) doesn't scale with canvas size, so it's either too small on a
// wide canvas or an unreachable constraint on a narrow one. Tying it to
// canonical_width keeps the calibrated default at least as legible as
// wrapTextToFit's own render-time floor would allow anyway.
const LINE_HEIGHT_BUDGET = 2;
const MIN_FONT_SIZE_RATIO_OF_WIDTH = 0.035;

// Subtítulo: bloque de menor jerarquía, anclado justo debajo del título.
// SUBTITLE_FONT_RATIO es una fracción del font_size YA calculado del título
// (no de canonical_width directamente) — así el subtítulo escala junto con
// el título en vez de tener su propia heurística de ancho independiente.
// SUBTITLE_GAP_RATIO es proporcional a canonical_height para escalar con
// cualquier tamaño de artboard. SUBTITLE_LINE_HEIGHT_BUDGET es 1 (vs. las 2
// líneas del título) — mirrored con text-wrap.ts, es una bajada corta, no un
// segundo titular.
const SUBTITLE_FONT_RATIO = 0.55;
const SUBTITLE_GAP_RATIO = 0.015;
const SUBTITLE_LINE_HEIGHT_BUDGET = 1;

// Lookup con guarda explícita en vez de `!`: bucket siempre debería ser uno
// de los 4 buckets físicos (nunca ventana_*, ver el comentario de Partial en
// cada Record arriba) porque el único caller real (el controller de admin de
// línea gráfica) ya valida el bucket contra esa lista fija antes de llegar
// acá — pero eso es una invariante de otro archivo, no algo que este módulo
// pueda verificar por sí mismo. Si algún día se rompe (bucket nuevo agregado
// a AspectRatioBucket sin sumar su entrada acá, o un caller nuevo que se
// salte la validación), esto tira un error claro en vez de propagar NaN en
// silencio hacia toda la geometría calculada.
function requireBucketValue<T>(
  record: Partial<Record<AspectRatioBucket, T>>,
  bucket: AspectRatioBucket,
  recordName: string,
): T {
  const value = record[bucket];
  if (value === undefined) {
    throw new Error(
      `${recordName} no tiene un valor configurado para el bucket "${bucket}"`,
    );
  }
  return value;
}

// Previous behavior, kept as the fallback path — see FALLBACK_TEXT_Y_RATIO.
function fallbackTextGeometry(
  bucket: AspectRatioBucket,
  canonicalWidth: number,
  canonicalHeight: number,
): DefaultTextGeometry {
  return {
    text_x: requireBucketValue(TEXT_X_DEFAULT_PX, bucket, 'TEXT_X_DEFAULT_PX'),
    text_y: Math.round(
      canonicalHeight *
        requireBucketValue(
          FALLBACK_TEXT_Y_RATIO,
          bucket,
          'FALLBACK_TEXT_Y_RATIO',
        ),
    ),
    font_size: Math.round(
      canonicalWidth *
        requireBucketValue(
          FONT_SIZE_RATIO_OF_WIDTH,
          bucket,
          'FONT_SIZE_RATIO_OF_WIDTH',
        ),
    ),
  };
}

// Calibrates text_x/text_y/font_size for a brand new overlay_format, using
// the logo's real rendered bottom edge (logoBottomPx, in the same
// canonical pixel space — see logo-geometry.ts's findLogoBottomPx) instead
// of guessing a fixed ratio blind to where any given página's logo
// actually sits. The bug this replaces: a fixed ratio (0.52/0.7) happened
// to work for Radar Illimani (logo flush against the top) but collided
// with the logo from the first line on any página whose logo sits lower —
// verified against real renders for Noticiero Millenials, LP Today and El
// Incendiario (Automatizacion/CLAUDE.md sección 6).
//
// text_y anchors at PREFERRED_BOTTOM_MARGIN_RATIO whenever that's already
// clear of the logo (the common case — matches where hand-tuned páginas
// already sit). If the logo sits low enough that the preferred anchor
// would put the block's minimum-height footprint into it, the anchor gets
// pushed down toward the canvas edge — no further than
// ABSOLUTE_BOTTOM_MARGIN_RATIO — instead of silently overlapping. font_size
// starts at the usual width-ratio heuristic, but shrinks (down to
// MIN_FONT_SIZE_RATIO_OF_WIDTH) if the logo leaves less vertical room than
// a LINE_HEIGHT_BUDGET-line block needs even at the pushed-down anchor, so
// the calibrated default is never handed a font size it can't actually fit
// below the logo.
//
// logoBottomPx === null means the raster scan in logo-geometry.ts came back
// empty (bad/blank logo) — falls back to the old fixed-ratio heuristic
// rather than block the upload.
export function computeTextGeometry(
  bucket: AspectRatioBucket,
  canonicalWidth: number,
  canonicalHeight: number,
  logoBottomPx: number | null,
): DefaultTextGeometry {
  if (logoBottomPx === null) {
    return fallbackTextGeometry(bucket, canonicalWidth, canonicalHeight);
  }

  const baseFontSizePx = Math.round(
    canonicalWidth *
      requireBucketValue(
        FONT_SIZE_RATIO_OF_WIDTH,
        bucket,
        'FONT_SIZE_RATIO_OF_WIDTH',
      ),
  );
  const minFontSizePx = Math.round(
    canonicalWidth * MIN_FONT_SIZE_RATIO_OF_WIDTH,
  );
  const logoClearancePx = Math.round(canonicalHeight * LOGO_CLEARANCE_RATIO);

  const preferredTextY =
    canonicalHeight -
    Math.round(
      canonicalHeight *
        requireBucketValue(
          PREFERRED_BOTTOM_MARGIN_RATIO,
          bucket,
          'PREFERRED_BOTTOM_MARGIN_RATIO',
        ),
    );
  const absoluteMaxTextY =
    canonicalHeight -
    Math.round(canonicalHeight * ABSOLUTE_BOTTOM_MARGIN_RATIO);
  // The lowest the block's floor-sized footprint can start without
  // touching the logo — anchoring here (or lower) guarantees at least a
  // legible minimum fits, however low the logo sits.
  const safeMinTextY =
    logoBottomPx + logoClearancePx + LINE_HEIGHT_BUDGET * minFontSizePx;

  const textY = Math.min(
    Math.max(preferredTextY, safeMinTextY),
    absoluteMaxTextY,
  );

  const availableHeightPx = textY - (logoBottomPx + logoClearancePx);
  const requiredHeightPx = LINE_HEIGHT_BUDGET * baseFontSizePx;
  const fontSizePx =
    availableHeightPx >= requiredHeightPx
      ? baseFontSizePx
      : Math.max(
          minFontSizePx,
          Math.floor(availableHeightPx / LINE_HEIGHT_BUDGET),
        );

  return {
    text_x: requireBucketValue(TEXT_X_DEFAULT_PX, bucket, 'TEXT_X_DEFAULT_PX'),
    text_y: textY,
    font_size: fontSizePx,
  };
}

export interface DefaultSubtitleGeometry {
  subtitle_y: number;
  subtitle_font_size: number;
  subtitle_font_color: string;
}

// Calibra la geometría del subtítulo a partir de la del título YA calculada
// (title_text_y, title_font_size — vengan del camino principal de
// computeTextGeometry o de su fallback, da igual: esta función no necesita
// saber cuál se usó). El título es bottom-anchored, así que su borde
// inferior real queda siempre exactamente en title_text_y sin importar a
// cuántas líneas se envuelva en render-time — eso es lo que permite anclar
// el subtítulo en un gap fijo debajo, sin tener que estimar la altura
// renderizada real del título (ver la spec de diseño para por qué esa
// estimación se descartó).
//
// Devuelve null (en vez de forzar una posición que se superponga con el
// título o se salga del artboard) cuando el espacio libre entre
// title_text_y+gap y el margen inferior absoluto no alcanza ni para el piso
// mínimo de fuente — caso límite esperable solo con artboards muy chicos o
// logos muy grandes que ya empujaron el título casi al borde.
export function computeSubtitleGeometry(
  canonicalWidth: number,
  canonicalHeight: number,
  titleTextY: number,
  titleFontSizePx: number,
  fontColor: string,
): DefaultSubtitleGeometry | null {
  const gapPx = Math.round(canonicalHeight * SUBTITLE_GAP_RATIO);
  const subtitleY = titleTextY + gapPx;

  const minFontSizePx = Math.round(
    canonicalWidth * MIN_FONT_SIZE_RATIO_OF_WIDTH,
  );
  const baseSubtitleFontSizePx = Math.round(
    titleFontSizePx * SUBTITLE_FONT_RATIO,
  );

  const maxSubtitleBottomPx =
    canonicalHeight -
    Math.round(canonicalHeight * ABSOLUTE_BOTTOM_MARGIN_RATIO);
  const availableSubtitleHeightPx = maxSubtitleBottomPx - subtitleY;
  const requiredMinHeightPx = SUBTITLE_LINE_HEIGHT_BUDGET * minFontSizePx;

  if (availableSubtitleHeightPx < requiredMinHeightPx) {
    return null;
  }

  const requiredHeightPx = SUBTITLE_LINE_HEIGHT_BUDGET * baseSubtitleFontSizePx;
  const subtitleFontSizePx =
    availableSubtitleHeightPx >= requiredHeightPx
      ? baseSubtitleFontSizePx
      : Math.max(
          minFontSizePx,
          Math.floor(availableSubtitleHeightPx / SUBTITLE_LINE_HEIGHT_BUDGET),
        );

  return {
    subtitle_y: subtitleY,
    subtitle_font_size: subtitleFontSizePx,
    subtitle_font_color: fontColor,
  };
}
