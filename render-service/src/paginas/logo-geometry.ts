import { Resvg } from '@resvg/resvg-js';

// Antialiased edges leave a ring of near-zero alpha around the real shape;
// ignore those so the scan doesn't report a bottom a few px lower than the
// logo actually looks.
const ALPHA_THRESHOLD = 16;

// Rasterizes the logo SVG at canonicalWidthPx (same width the render
// pipeline itself uses when it compiles the plancha, ver
// render/capas/plancha-cache.ts) and
// scans its RGBA pixels bottom-up for the lowest non-transparent row — i.e.
// how far down the logo's actual artwork extends in that canvas's pixel
// space, regardless of how much empty margin the artboard itself has below
// it. Returns null (never throws) if the render comes back fully
// transparent, so a bad/empty logo can't block a línea gráfica upload —
// callers fall back to a fixed-ratio heuristic in that case.
export function findLogoBottomPx(
  logoSvgContent: string,
  canonicalWidthPx: number,
): number | null {
  const resvg = new Resvg(logoSvgContent, {
    fitTo: { mode: 'width', value: canonicalWidthPx },
  });
  const { pixels, width, height } = resvg.render();

  for (let y = height - 1; y >= 0; y--) {
    const rowStart = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (pixels[rowStart + x * 4 + 3] >= ALPHA_THRESHOLD) {
        return y;
      }
    }
  }
  return null;
}
