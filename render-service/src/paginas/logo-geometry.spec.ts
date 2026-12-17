import { findLogoBottomPx } from './logo-geometry';

describe('findLogoBottomPx', () => {
  it('finds the bottom of a simple visible shape, in the pixel space of the requested width', () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect x="20" y="50" width="100" height="60" fill="black"/></svg>';

    const bottomPx = findLogoBottomPx(svg, 200);

    // The rect spans y=50..110 in a 1:1 rasterization (canonicalWidthPx
    // matches the viewBox width) — allow a couple px for antialiasing.
    expect(bottomPx).not.toBeNull();
    expect(bottomPx as number).toBeGreaterThanOrEqual(107);
    expect(bottomPx as number).toBeLessThanOrEqual(110);
  });

  it('scales the result proportionally when rasterized at a different width than the viewBox', () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect x="20" y="50" width="100" height="60" fill="black"/></svg>';

    const bottomPx = findLogoBottomPx(svg, 400);

    // Same shape, rasterized at 2x width — its bottom edge (110 in the
    // original 200px space) should land around 220 in the 400px space.
    expect(bottomPx as number).toBeGreaterThanOrEqual(215);
    expect(bottomPx as number).toBeLessThanOrEqual(220);
  });

  it('returns null when the SVG renders with no visible pixels', () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect/></svg>';

    const bottomPx = findLogoBottomPx(svg, 200);

    expect(bottomPx).toBeNull();
  });
});
