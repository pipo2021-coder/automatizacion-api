import {
  classifyAspectRatio,
  resolveRenderCanvas,
  VENTANA_BUCKET_FOR,
} from './geometry';

describe('classifyAspectRatio', () => {
  it('classifies an exact 9:16 frame as vertical', () => {
    expect(classifyAspectRatio(1080, 1920)).toBe('vertical');
  });

  it('classifies an exact 16:9 frame as horizontal', () => {
    expect(classifyAspectRatio(1920, 1080)).toBe('horizontal');
  });

  it('classifies an exact 1:1 frame as square', () => {
    expect(classifyAspectRatio(1080, 1080)).toBe('square');
  });

  it('classifies an exact 4:5 photo frame as vertical_foto, not square', () => {
    // Antes de sumar vertical_foto, un 4:5 caía en 'square' por ser el
    // bucket log-más-cercano de los 3 que existían — ver
    // Automatizacion/CLAUDE.md sección de decisiones de arquitectura.
    expect(classifyAspectRatio(1000, 1250)).toBe('vertical_foto');
  });

  it('classifies a near-4:5 portrait frame as vertical_foto over the adjacent vertical/square buckets', () => {
    expect(classifyAspectRatio(1080, 1350)).toBe('vertical_foto');
  });

  it('classifies a 21:9 ultra-wide frame as horizontal', () => {
    expect(classifyAspectRatio(2560, 1080)).toBe('horizontal');
  });

  it('never classifies a frame as one of the ventana_* render-only buckets', () => {
    // ventana_* no tiene una relación de aspect ratio propia — solo existen
    // como destino de render cuando se pide modo_render: 'ventana', nunca
    // como resultado de clasificar el archivo de origen.
    const buckets = [
      classifyAspectRatio(1080, 1920),
      classifyAspectRatio(1920, 1080),
      classifyAspectRatio(1080, 1080),
      classifyAspectRatio(1000, 1250),
    ];
    for (const bucket of buckets) {
      expect(bucket).not.toMatch(/^ventana_/);
    }
  });
});

describe('resolveRenderCanvas', () => {
  const format = { canonical_width: 1080, canonical_height: 1920 };

  it('keeps the frame height and derives width from the canonical aspect ratio', () => {
    const canvas = resolveRenderCanvas(format, 1920);

    expect(canvas).toEqual({ width: 1080, height: 1920 });
  });

  it('scales down proportionally for a smaller frame height, same aspect ratio', () => {
    const canvas = resolveRenderCanvas(format, 1280);

    expect(canvas).toEqual({ width: 720, height: 1280 });
  });

  it('rounds an odd raw width to the nearest even number so H.264 encoding does not fail', () => {
    // frameHeight * (1080/1920) = 1000 * 0.5625 = 562.5, which Math.round
    // alone would push up to the odd 563. Nearest-even rounding must yield
    // an even width instead.
    const canvas = resolveRenderCanvas(format, 1000);

    expect(canvas).toEqual({ width: 562, height: 1000 });
  });
});

describe('VENTANA_BUCKET_FOR', () => {
  it('maps each non-vertical physical bucket to its ventana counterpart', () => {
    expect(VENTANA_BUCKET_FOR.horizontal).toBe('ventana_horizontal');
    expect(VENTANA_BUCKET_FOR.square).toBe('ventana_square');
    expect(VENTANA_BUCKET_FOR.vertical_foto).toBe('ventana_foto');
  });

  it('has no entry for vertical (already vertical, nothing to force)', () => {
    expect(VENTANA_BUCKET_FOR.vertical).toBeUndefined();
  });
});
