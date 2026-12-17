import { computeTextGeometry, computeSubtitleGeometry } from './linea-grafica-geometry';

describe('computeTextGeometry', () => {
  it('anchors at the preferred (established-look) position and keeps the base font size when the logo leaves plenty of clearance', () => {
    const geometry = computeTextGeometry('vertical', 1080, 1920, 200);

    expect(geometry.text_x).toBe(80);
    // 1920 - round(1920*0.20) — matches where Noticiero Millenials/LP
    // Today/El Incendiario landed after interactive tuning, not just the
    // tightest technically-safe position.
    expect(geometry.text_y).toBe(1536);
    expect(geometry.font_size).toBe(65); // round(1080*0.06), untouched
  });

  it('pushes the anchor down past the preferred position when the logo sits low enough to collide with it, and shrinks the font to compensate', () => {
    const geometry = computeTextGeometry('vertical', 1080, 1920, 1700);

    // preferredTextY (1536) would put the block's floor-height footprint
    // into the logo (1700+38 clearance), so the anchor gets pushed down
    // to safeMinTextY = 1700 + 38 + 2*38 = 1814 instead — still well
    // short of the absolute edge margin (1862).
    expect(geometry.text_y).toBe(1814);
    expect(geometry.text_y).toBeGreaterThan(1536);
    // availableHeightPx = 1814 - 1738 = 76; budget needs 130 (2*65) — not
    // enough even after pushing the anchor down, so font shrinks to the
    // ~38px width-relative floor (round(1080*0.035)).
    expect(geometry.font_size).toBe(38);
    expect(geometry.font_size).toBeLessThan(65);
  });

  it('caps the anchor at the absolute bottom margin rather than push it past the canvas edge, when the logo sits even lower', () => {
    const geometry = computeTextGeometry('vertical', 1080, 1920, 1800);

    // safeMinTextY would be 1800 + 38 + 76 = 1914, past the absolute cap
    // (1920 - round(1920*0.03) = 1862) — clamps there instead.
    expect(geometry.text_y).toBe(1862);
    // availableHeightPx = 1862 - 1838 = 24; still shrinks to the floor.
    expect(geometry.font_size).toBe(38);
  });

  it('falls back to the old fixed-ratio heuristic when the logo raster scan found no visible pixels (logoBottomPx null)', () => {
    const vertical = computeTextGeometry('vertical', 1080, 1920, null);
    const horizontal = computeTextGeometry('horizontal', 1920, 1080, null);
    const square = computeTextGeometry('square', 1000, 1000, null);
    const verticalFoto = computeTextGeometry(
      'vertical_foto',
      1080,
      1350,
      null,
    );

    expect(vertical).toEqual({ text_x: 80, text_y: 998, font_size: 65 });
    expect(horizontal).toEqual({ text_x: 75, text_y: 756, font_size: 56 });
    expect(square).toEqual({ text_x: 70, text_y: 700, font_size: 42 });
    // vertical_foto reusa hoy los ratios de square (mismo tratamiento
    // editorial "foto" — ver linea-grafica-geometry.ts).
    expect(verticalFoto).toEqual({ text_x: 70, text_y: 945, font_size: 45 });
  });

  it('computes independently correct geometry for the vertical_foto bucket (4:5), reusing square-style ratios since it has no hand-tuned reference página yet', () => {
    const geometry = computeTextGeometry('vertical_foto', 1080, 1350, 200);

    // preferredTextY = 1350 - round(1350*0.15) = 1350 - 203 = 1147, well
    // clear of the logo (200+clearance) — same "plenty of clearance" shape
    // as the vertical/horizontal/square cases above.
    expect(geometry).toEqual({ text_x: 70, text_y: 1147, font_size: 45 });
  });

  it('computes independently correct geometry for the horizontal and square buckets, matching their own established-look ratios', () => {
    const horizontal = computeTextGeometry('horizontal', 1920, 1080, 200);
    const square = computeTextGeometry('square', 1000, 1000, 200);

    // 1080 - round(1080*0.12) — matches the hand-tuned reference páginas.
    expect(horizontal.text_y).toBe(950);
    expect(horizontal.font_size).toBe(56); // round(1920*0.029)

    // 1000 - round(1000*0.15) — matches the hand-tuned reference páginas.
    expect(square.text_y).toBe(850);
    expect(square.font_size).toBe(42); // round(1000*0.042)
  });
});

describe('computeSubtitleGeometry', () => {
  it('anchors right below the title (title_text_y + gap) and uses a ratio of the title font size, when there is plenty of room', () => {
    // Mismos números que el primer caso de computeTextGeometry (vertical,
    // 1080x1920, logoBottomPx=200): title_text_y=1536, title_font_size=65.
    const geometry = computeSubtitleGeometry(1080, 1920, 1536, 65, 'white');

    // gapPx = round(1920*0.015) = 29
    expect(geometry).toEqual({
      subtitle_y: 1565,
      subtitle_font_size: 36, // round(65*0.55)
      subtitle_font_color: 'white',
    });
  });

  it('returns null instead of forcing an overlap when the title already sits low enough that no room is left', () => {
    // Mismos números que el segundo caso de computeTextGeometry (logo bajo):
    // title_text_y=1814, title_font_size=38.
    const geometry = computeSubtitleGeometry(1080, 1920, 1814, 38, 'white');

    expect(geometry).toBeNull();
  });

  it('returns null when the title anchor is already past the max subtitle bottom margin', () => {
    // Mismos números que el tercer caso de computeTextGeometry (logo aún más
    // bajo, title_text_y ya tocando el margen absoluto): title_text_y=1862,
    // title_font_size=38.
    const geometry = computeSubtitleGeometry(1080, 1920, 1862, 38, 'white');

    expect(geometry).toBeNull();
  });

  it('computes independently correct geometry for the horizontal and square buckets', () => {
    // horizontal: title_text_y=950, title_font_size=56, canonical 1920x1080.
    const horizontal = computeSubtitleGeometry(1920, 1080, 950, 56, '#cccccc');
    // square: title_text_y=850, title_font_size=42, canonical 1000x1000.
    const square = computeSubtitleGeometry(1000, 1000, 850, 42, '#cccccc');

    // horizontal: gapPx = round(1080*0.015) = 16
    expect(horizontal).toEqual({
      subtitle_y: 966,
      subtitle_font_size: 31, // round(56*0.55)
      subtitle_font_color: '#cccccc',
    });
    // square: gapPx = round(1000*0.015) = 15
    expect(square).toEqual({
      subtitle_y: 865,
      subtitle_font_size: 23, // round(42*0.55)
      subtitle_font_color: '#cccccc',
    });
  });

  it('computes correct geometry for the vertical_foto bucket, matching the computeTextGeometry preferred-anchor case above', () => {
    // Mismos números que el test de vertical_foto en computeTextGeometry:
    // title_text_y=1147, title_font_size=45, canonical 1080x1350.
    const geometry = computeSubtitleGeometry(1080, 1350, 1147, 45, 'white');

    // gapPx = round(1350*0.015) = 20
    expect(geometry).toEqual({
      subtitle_y: 1167,
      subtitle_font_size: 25, // round(45*0.55)
      subtitle_font_color: 'white',
    });
  });
});
