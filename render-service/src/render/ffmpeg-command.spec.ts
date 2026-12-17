import {
  buildFfmpegArgs,
  escapeDrawtextFileContent,
  PasoRender,
} from './ffmpeg-command';

describe('escapeDrawtextFileContent', () => {
  it('escapes backslashes', () => {
    expect(escapeDrawtextFileContent('a\\b')).toBe('a\\\\b');
  });

  it('escapes percent signs', () => {
    expect(escapeDrawtextFileContent('a%b')).toBe('a\\%b');
  });

  it('leaves plain text untouched', () => {
    expect(escapeDrawtextFileContent('Titular de prueba')).toBe(
      'Titular de prueba',
    );
  });

  it('leaves filtergraph delimiter characters untouched, since textfile content never reaches the filtergraph parser', () => {
    expect(escapeDrawtextFileContent("a:b, c; [d] 'e'")).toBe(
      "a:b, c; [d] 'e'",
    );
  });

  it('converts a CRLF newline to a real LF, which drawtext reads as a line break with no escaping', () => {
    expect(escapeDrawtextFileContent('Línea uno\r\nLínea dos')).toBe(
      'Línea uno\nLínea dos',
    );
  });

  it('converts a lone CR newline the same way', () => {
    expect(escapeDrawtextFileContent('Línea uno\rLínea dos')).toBe(
      'Línea uno\nLínea dos',
    );
  });

  it('leaves an existing LF newline untouched', () => {
    expect(escapeDrawtextFileContent('Línea uno\nLínea dos')).toBe(
      'Línea uno\nLínea dos',
    );
  });

  it('escapes a pre-existing backslash independently of the newline handling', () => {
    expect(escapeDrawtextFileContent('a\\b\nc')).toBe('a\\\\b\nc');
  });
});

// Helper: arma las opciones completas de buildFfmpegArgs a partir de solo
// los pasos — el resto queda fijo salvo que un test lo pise con `extra`.
function args(
  pasos: PasoRender[],
  extra: Partial<Parameters<typeof buildFfmpegArgs>[0]> = {},
): string[] {
  return buildFfmpegArgs({
    inputPath: '/in.mp4',
    outputPath: '/out.mp4',
    isImage: false,
    canvasWidth: 1080,
    canvasHeight: 1920,
    pasos,
    ...extra,
  });
}

function filterComplex(a: string[]): string {
  return a[a.indexOf('-filter_complex') + 1];
}

describe('buildFfmpegArgs', () => {
  const baseTitle = {
    fontFilePath: '/fonts/DejaVuSans-Bold.ttf',
    fontColor: 'white',
    fontSizePx: 64,
    anchorAbajo: true,
    textFilePath: '/tmp/1-text.txt',
    xPx: 47,
    yPx: 1000,
  };

  // Pila histórica: contenido a lienzo completo, franja, logo, título — la
  // misma composición que armaba el camino viejo con franjaPngPath/
  // logoPngPath/title.
  const basePasos: PasoRender[] = [
    { tipo: 'contenido' },
    { tipo: 'plancha', pngPath: '/tmp/franja.png' },
    { tipo: 'plancha', pngPath: '/tmp/logo.png' },
    { tipo: 'texto', zona: baseTitle },
  ];

  it('scales and pads the source to the dynamic canvas dimensions', () => {
    const a = args(basePasos);

    expect(filterComplex(a)).toContain(
      '[0:v]scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920',
    );
  });

  it('inserts a no-op null filter after pad, to avoid a real FFmpeg bug where the second overlay in the chain fails on a real (non-square) letterboxed source', () => {
    const a = args(basePasos);

    expect(filterComplex(a)).toContain(
      'pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=black,null[base]',
    );
  });

  it('overlays franja then logo at 0:0 with a null guard, since positioning is already baked into each artboard', () => {
    const a = args(basePasos);

    const filter = filterComplex(a);
    expect(filter).toContain('[base][1:v]overlay=0:0,null[paso0]');
    expect(filter).toContain('[paso0][2:v]overlay=0:0,null[paso1]');
  });

  it('positions drawtext using the scaled text geometry, x fixed', () => {
    const a = args(basePasos);

    expect(filterComplex(a)).toContain('fontsize=64:x=47:');
  });

  it('bottom-anchors the text block via the native text_h expression when anchorAbajo is true, so it grows upward as more lines are needed', () => {
    const a = args(basePasos);

    expect(filterComplex(a)).toContain('y=1000-text_h[vout]');
    expect(filterComplex(a)).not.toContain('y=1000[vout]');
  });

  it('top-anchors the text block directly (no -text_h) when anchorAbajo is false, growing downward', () => {
    const a = args([
      { tipo: 'contenido' },
      { tipo: 'plancha', pngPath: '/tmp/franja.png' },
      { tipo: 'plancha', pngPath: '/tmp/logo.png' },
      { tipo: 'texto', zona: { ...baseTitle, anchorAbajo: false } },
    ]);

    const filter = filterComplex(a);
    expect(filter).toContain('y=1000[vout]');
    expect(filter).not.toContain('y=1000-text_h');
  });

  it('centers the text via the native text_w expression when align is centro', () => {
    const a = args([
      { tipo: 'contenido' },
      { tipo: 'plancha', pngPath: '/tmp/franja.png' },
      { tipo: 'plancha', pngPath: '/tmp/logo.png' },
      { tipo: 'texto', zona: { ...baseTitle, align: 'centro' as const } },
    ]);

    expect(filterComplex(a)).toContain('x=47-text_w/2:');
  });

  it('adds bordercolor/borderw when halo is configured', () => {
    const a = args([
      { tipo: 'contenido' },
      { tipo: 'plancha', pngPath: '/tmp/franja.png' },
      { tipo: 'plancha', pngPath: '/tmp/logo.png' },
      {
        tipo: 'texto',
        zona: { ...baseTitle, halo: { color: '#96110C', radioPx: 9 } },
      },
    ]);

    expect(filterComplex(a)).toContain(':bordercolor=#96110C:borderw=9[vout]');
  });

  it('references the text via textfile instead of embedding it inline, so the headline never goes through the filtergraph delimiter parser', () => {
    const a = args(basePasos);

    const filter = filterComplex(a);
    expect(filter).toContain('textfile=/tmp/1-text.txt');
    expect(filter).not.toContain(
      'drawtext=fontfile=/fonts/DejaVuSans-Bold.ttf:text=',
    );
  });

  it('produces the full args array in the expected order for video, mapping and copying audio', () => {
    const a = args(basePasos);

    expect(a[0]).toBe('-y');
    expect(a[1]).toBe('-i');
    expect(a[2]).toBe('/in.mp4');
    expect(a[3]).toBe('-i');
    expect(a[4]).toBe('/tmp/franja.png');
    expect(a[5]).toBe('-i');
    expect(a[6]).toBe('/tmp/logo.png');
    expect(a).toContain('0:a?');
    expect(a).toContain('copy');
    expect(a[a.length - 1]).toBe('/out.mp4');
  });

  it('uses -frames:v 1 and skips audio mapping when rendering an image', () => {
    const a = args(basePasos, { isImage: true, outputPath: '/out.png' });

    expect(a[a.indexOf('-frames:v') + 1]).toBe('1');
    expect(a).not.toContain('0:a?');
    expect(a[a.length - 1]).toBe('/out.png');
  });

  describe('placa (título/bajada)', () => {
    it('overlays a plate PNG then draws that single line on top, centering vertically with the native text_h expression', () => {
      const a = args([
        { tipo: 'contenido' },
        { tipo: 'plancha', pngPath: '/tmp/franja.png' },
        { tipo: 'plancha', pngPath: '/tmp/logo.png' },
        {
          tipo: 'texto',
          zona: {
            fontFilePath: '/fonts/Oswald-Black.ttf',
            fontColor: '#FFFFFF',
            fontSizePx: 47,
            anchorAbajo: false,
            placaLineas: [
              {
                textFilePath: '/tmp/line0.txt',
                textXPx: 74,
                placaPngPath: '/tmp/plate0.png',
                placaXPx: 54,
                placaYPx: 159,
                placaAltoPx: 54,
              },
            ],
          },
        },
      ]);

      expect(a[7]).toBe('-i');
      expect(a[8]).toBe('/tmp/plate0.png');

      const filter = filterComplex(a);
      expect(filter).toContain('[paso1][3:v]overlay=54:159[vout_plate0]');
      expect(filter).toContain(
        '[vout_plate0]drawtext=fontfile=/fonts/Oswald-Black.ttf:textfile=/tmp/line0.txt:fontcolor=#FFFFFF:fontsize=47:x=74:y=159+(54-text_h)/2[vout]',
      );
    });

    it('chains one overlay+drawtext pair per line, in order, for a multi-line placa block', () => {
      const a = args([
        { tipo: 'contenido' },
        { tipo: 'plancha', pngPath: '/tmp/franja.png' },
        { tipo: 'plancha', pngPath: '/tmp/logo.png' },
        {
          tipo: 'texto',
          zona: {
            fontFilePath: '/fonts/Montserrat-Black.ttf',
            fontColor: '#FFFFFF',
            fontSizePx: 44,
            anchorAbajo: false,
            placaLineas: [
              {
                textFilePath: '/tmp/line0.txt',
                textXPx: 26,
                placaPngPath: '/tmp/plate0.png',
                placaXPx: 10,
                placaYPx: 1332,
                placaAltoPx: 58,
              },
              {
                textFilePath: '/tmp/line1.txt',
                textXPx: 40,
                placaPngPath: '/tmp/plate1.png',
                placaXPx: 30,
                placaYPx: 1398,
                placaAltoPx: 58,
              },
            ],
          },
        },
      ]);

      const filter = filterComplex(a);
      expect(filter).toContain('[paso1][3:v]overlay=10:1332[vout_plate0]');
      expect(filter).toContain(
        '[vout_plate0]drawtext=fontfile=/fonts/Montserrat-Black.ttf:textfile=/tmp/line0.txt:fontcolor=#FFFFFF:fontsize=44:x=26:y=1332+(58-text_h)/2[vout_line0]',
      );
      expect(filter).toContain('[vout_line0][4:v]overlay=30:1398[vout_plate1]');
      expect(filter).toContain(
        '[vout_plate1]drawtext=fontfile=/fonts/Montserrat-Black.ttf:textfile=/tmp/line1.txt:fontcolor=#FFFFFF:fontsize=44:x=40:y=1398+(58-text_h)/2[vout]',
      );
    });
  });

  describe('subtitle', () => {
    it('produces the exact same single-drawtext filtergraph as before when no subtitle is passed', () => {
      const a = args(basePasos);

      const filter = filterComplex(a);
      expect(filter).toContain(
        'drawtext=fontfile=/fonts/DejaVuSans-Bold.ttf:textfile=/tmp/1-text.txt:fontcolor=white:fontsize=64:x=47:y=1000-text_h[vout]',
      );
    });

    it('chains a second drawtext for the subtitle on top of the title, ending the title drawtext in an intermediate label instead of [vout]', () => {
      const a = args([
        { tipo: 'contenido' },
        { tipo: 'plancha', pngPath: '/tmp/franja.png' },
        { tipo: 'plancha', pngPath: '/tmp/logo.png' },
        { tipo: 'texto', zona: baseTitle },
        {
          tipo: 'texto',
          zona: {
            fontFilePath: '/fonts/DejaVuSans-Bold.ttf',
            fontColor: '#cccccc',
            fontSizePx: 36,
            anchorAbajo: false,
            textFilePath: '/tmp/1-subtitle.txt',
            xPx: 47,
            yPx: 1080,
          },
        },
      ]);

      const filter = filterComplex(a);
      expect(filter).toContain(
        'drawtext=fontfile=/fonts/DejaVuSans-Bold.ttf:textfile=/tmp/1-text.txt:fontcolor=white:fontsize=64:x=47:y=1000-text_h[paso2]',
      );
      expect(filter).toContain(
        '[paso2]drawtext=fontfile=/fonts/DejaVuSans-Bold.ttf:textfile=/tmp/1-subtitle.txt:fontcolor=#cccccc:fontsize=36:x=47:y=1080[vout]',
      );
    });
  });

  describe('chip', () => {
    it('draws the chip text without a plate when placaPngPath is absent (caso tarjeta)', () => {
      const a = args([
        { tipo: 'contenido' },
        { tipo: 'plancha', pngPath: '/tmp/franja.png' },
        { tipo: 'plancha', pngPath: '/tmp/logo.png' },
        { tipo: 'texto', zona: baseTitle },
        {
          tipo: 'chip',
          chip: {
            textFilePath: '/tmp/1-chip.txt',
            xPx: 340,
            topYPx: 1374,
            alturaPx: 24,
            fontFilePath: '/fonts/SourceSans3-Bold.ttf',
            fontSizePx: 19,
            fontColor: '#B08C4A',
          },
        },
      ]);

      const filter = filterComplex(a);
      expect(filter).not.toContain('_plate]');
      expect(filter).toContain(
        '[paso2]drawtext=fontfile=/fonts/SourceSans3-Bold.ttf:textfile=/tmp/1-chip.txt:fontcolor=#B08C4A:fontsize=19:x=340:y=1374+(24-text_h)/2[vout]',
      );
    });

    it('overlays the chip plate then draws text on top when placaPngPath is present', () => {
      const a = args([
        { tipo: 'contenido' },
        { tipo: 'plancha', pngPath: '/tmp/franja.png' },
        { tipo: 'plancha', pngPath: '/tmp/logo.png' },
        { tipo: 'texto', zona: baseTitle },
        {
          tipo: 'chip',
          chip: {
            textFilePath: '/tmp/1-chip.txt',
            xPx: 67,
            topYPx: 103,
            alturaPx: 38,
            fontFilePath: '/fonts/Oswald-Bold.ttf',
            fontSizePx: 19,
            fontColor: '#111111',
            placaPngPath: '/tmp/chip-plate.png',
            placaXPx: 52,
            placaYPx: 103,
          },
        },
      ]);

      expect(a[7]).toBe('-i');
      expect(a[8]).toBe('/tmp/chip-plate.png');

      const filter = filterComplex(a);
      expect(filter).toContain('[paso2][3:v]overlay=52:103[vout_plate]');
      expect(filter).toContain(
        '[vout_plate]drawtext=fontfile=/fonts/Oswald-Bold.ttf:textfile=/tmp/1-chip.txt:fontcolor=#111111:fontsize=19:x=67:y=103+(38-text_h)/2[vout]',
      );
    });

    it('chains title -> subtitle -> chip when all three are present', () => {
      const a = args([
        { tipo: 'contenido' },
        { tipo: 'plancha', pngPath: '/tmp/franja.png' },
        { tipo: 'plancha', pngPath: '/tmp/logo.png' },
        { tipo: 'texto', zona: baseTitle },
        {
          tipo: 'texto',
          zona: {
            fontFilePath: '/fonts/DejaVuSans-Bold.ttf',
            fontColor: '#cccccc',
            fontSizePx: 36,
            anchorAbajo: false,
            textFilePath: '/tmp/1-subtitle.txt',
            xPx: 47,
            yPx: 1080,
          },
        },
        {
          tipo: 'chip',
          chip: {
            textFilePath: '/tmp/1-chip.txt',
            xPx: 540,
            topYPx: 100,
            alturaPx: 26,
            fontFilePath: '/fonts/DejaVuSans-Bold.ttf',
            fontSizePx: 26,
            fontColor: '#201600',
          },
        },
      ]);

      const filter = filterComplex(a);
      expect(filter).toContain('[paso2]');
      expect(filter).toContain(
        '[paso2]drawtext=fontfile=/fonts/DejaVuSans-Bold.ttf:textfile=/tmp/1-subtitle.txt:fontcolor=#cccccc:fontsize=36:x=47:y=1080[paso3]',
      );
      expect(filter).toContain(
        '[paso3]drawtext=fontfile=/fonts/DejaVuSans-Bold.ttf:textfile=/tmp/1-chip.txt:fontcolor=#201600:fontsize=26:x=540:y=100+(26-text_h)/2[vout]',
      );
    });
  });

  describe('credito', () => {
    it('produces the exact same overlay count and input args as before when credito is absent (just franja+logo)', () => {
      const a = args(basePasos);

      const filter = filterComplex(a);
      expect(filter.split('overlay=0:0').length - 1).toBe(2);
      expect(a[6]).toBe('/tmp/logo.png');
      expect(a[7]).toBe('-filter_complex');
    });

    it('adds credito as a 4th input and overlays it after logo, before drawtext', () => {
      const a = args([
        { tipo: 'contenido' },
        { tipo: 'plancha', pngPath: '/tmp/franja.png' },
        { tipo: 'plancha', pngPath: '/tmp/logo.png' },
        { tipo: 'plancha', pngPath: '/tmp/credito.png' },
        { tipo: 'texto', zona: baseTitle },
      ]);

      expect(a[6]).toBe('/tmp/logo.png');
      expect(a[7]).toBe('-i');
      expect(a[8]).toBe('/tmp/credito.png');
      expect(a[9]).toBe('-filter_complex');

      const filter = filterComplex(a);
      expect(filter).toContain('[paso1][3:v]overlay=0:0,null[paso2]');
      expect(filter).toContain(
        '[paso2]drawtext=fontfile=/fonts/DejaVuSans-Bold.ttf:textfile=/tmp/1-text.txt:fontcolor=white:fontsize=64:x=47:y=1000-text_h[vout]',
      );
    });
  });

  describe('ventana', () => {
    const ventanaPasos: PasoRender[] = [
      { tipo: 'contenido', ventana: { x: 100, y: 300, w: 880, h: 495 } },
      { tipo: 'plancha', pngPath: '/tmp/franja.png' },
      { tipo: 'plancha', pngPath: '/tmp/logo.png' },
      { tipo: 'texto', zona: baseTitle },
    ];

    it('scales and crops the source to fill the ventana rect (cover, no black bars) instead of the full canvas', () => {
      const a = args(ventanaPasos);

      expect(filterComplex(a)).toContain(
        '[0:v]scale=880:495:force_original_aspect_ratio=increase,crop=880:495,null[scaled]',
      );
    });

    it('builds a full-canvas black background as a source filter, with no extra -i input', () => {
      const a = args(ventanaPasos);

      expect(filterComplex(a)).toContain('color=c=black:s=1080x1920[bg]');
      // franja sigue siendo el input 1 (no se corre ningún índice) — el fondo
      // negro es un source filter, no un -i nuevo.
      expect(a[a.indexOf('-i') + 3]).toBe('/tmp/franja.png');
    });

    it('overlays the scaled source onto the black background at ventana x/y with shortest=1 (so the infinite color bg does not make the encode never terminate), with a null guard before the next overlay', () => {
      const a = args(ventanaPasos);

      // shortest=1 es obligatorio: sin él, la fuente `color` (infinita) hace
      // que el encode nunca termine. Regresión: no quitarlo.
      expect(filterComplex(a)).toContain(
        '[bg][scaled]overlay=100:300:shortest=1,null[base]',
      );
    });

    it('continues the existing franja/logo overlay chain unchanged on top of the ventana base', () => {
      const a = args(ventanaPasos);

      const filter = filterComplex(a);
      expect(filter).toContain('[base][1:v]overlay=0:0,null[paso0]');
      expect(filter).toContain('[paso0][2:v]overlay=0:0,null[paso1]');
    });

    it('falls back to the full-canvas base when ventana is absent, unchanged from before', () => {
      const a = args(basePasos);

      expect(filterComplex(a)).toContain(
        '[0:v]scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=black,null[base]',
      );
      expect(filterComplex(a)).not.toContain('color=c=black:s=');
    });
  });

  // Revisión de la Task 7+8 (Important 2): `ajuste` decide cover/contain,
  // NUNCA la presencia de `ventana` — son dos decisiones independientes.
  // Las 4 combinaciones que importan, una por test: cada una falla si se
  // revierte a la lógica vieja (decidir solo por `ventana`).
  describe('ajuste (independiente de la presencia de ventana)', () => {
    it('sin ventana + ajuste contener: scale+pad directo a [base], igual al histórico', () => {
      const a = args([
        { tipo: 'contenido', ajuste: 'contener' },
        { tipo: 'texto', zona: baseTitle },
      ]);

      expect(filterComplex(a)).toContain(
        '[0:v]scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=black,null[base]',
      );
      expect(filterComplex(a)).not.toContain('color=c=black:s=');
    });

    it('sin ventana + ajuste cubrir: scale+crop directo a [base] (lienzo completo, sin fondo/overlay) — con la lógica vieja (decidir por ventana) esto salía como contain', () => {
      const a = args([
        { tipo: 'contenido', ajuste: 'cubrir' },
        { tipo: 'texto', zona: baseTitle },
      ]);

      const filter = filterComplex(a);
      expect(filter).toContain(
        '[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,null[base]',
      );
      // Sin ventana ni planchas debajo no hace falta el truco de fondo:
      // un solo filtro alcanza, mismo criterio que el camino histórico.
      expect(filter).not.toContain('color=c=black:s=');
      expect(filter).not.toContain('[scaled]');
    });

    it('ventana + ajuste cubrir: scale+crop dentro del rect (comportamiento ya cubierto por el describe de ventana, repetido acá para dejar las 4 combinaciones juntas)', () => {
      const a = args([
        {
          tipo: 'contenido',
          ventana: { x: 100, y: 300, w: 880, h: 495 },
          ajuste: 'cubrir',
        },
        { tipo: 'texto', zona: baseTitle },
      ]);

      expect(filterComplex(a)).toContain(
        '[0:v]scale=880:495:force_original_aspect_ratio=increase,crop=880:495,null[scaled]',
      );
    });

    it('ventana + ajuste contener: scale+pad DENTRO del rect de la ventana (letterbox), no crop — con la lógica vieja (decidir por la presencia de ventana) esto salía como cover', () => {
      const a = args([
        {
          tipo: 'contenido',
          ventana: { x: 100, y: 300, w: 880, h: 495 },
          ajuste: 'contener',
        },
        { tipo: 'texto', zona: baseTitle },
      ]);

      const filter = filterComplex(a);
      expect(filter).toContain(
        '[0:v]scale=880:495:force_original_aspect_ratio=decrease,pad=880:495:(ow-iw)/2:(oh-ih)/2:color=black,null[scaled]',
      );
      expect(filter).not.toContain('force_original_aspect_ratio=increase');
      // El fondo de color y la composición siguen siendo necesarios: hay
      // ventana, así que el contenido no llena el lienzo completo.
      expect(filter).toContain('color=c=black:s=1080x1920[bg]');
      expect(filter).toContain(
        '[bg][scaled]overlay=100:300:shortest=1,null[base]',
      );
    });
  });

  // Revisión de la Task 7+8 (Important 3): una pila sin ningún paso arriba
  // del contenido (ej. solo bajada/chip configurados, y ninguno de los dos
  // trajo su texto en este render — planificarTramos + construirPasos
  // producen 'encima' vacío en ese caso) no puede dejar '[vout]' sin
  // asignar, o el -map de más abajo apunta a un label que no existe y
  // ffmpeg muere con un error de mapeo en vez de algo inteligible.
  describe('pila sin pasos encima del contenido', () => {
    it('emite un pasa-manos [base]null[vout] cuando encima está vacío, en vez de dejar [vout] sin asignar', () => {
      const a = args([{ tipo: 'contenido' }]);

      const filter = filterComplex(a);
      expect(filter).toContain('[base]null[vout]');
      expect(a[a.indexOf('-map') + 1]).toBe('[vout]');
    });
  });

  describe('videoEncoder', () => {
    it('defaults to an explicit -c:v libx264 when videoEncoder is not passed', () => {
      const a = args(basePasos);

      expect(a[a.indexOf('-c:v') + 1]).toBe('libx264');
    });

    it('uses -c:v libx264 when videoEncoder is explicitly libx264', () => {
      const a = args(basePasos, { videoEncoder: 'libx264' });

      expect(a[a.indexOf('-c:v') + 1]).toBe('libx264');
      expect(a).not.toContain('h264_nvenc');
    });

    it('uses h264_nvenc with a quality-comparable preset/cq when videoEncoder is h264_nvenc', () => {
      const a = args(basePasos, { videoEncoder: 'h264_nvenc' });

      expect(a[a.indexOf('-c:v') + 1]).toBe('h264_nvenc');
      expect(a[a.indexOf('-preset') + 1]).toBe('p4');
      expect(a[a.indexOf('-rc') + 1]).toBe('vbr');
      expect(a[a.indexOf('-cq') + 1]).toBe('23');
    });

    it('ignores videoEncoder entirely for an image render (no -c:v at all)', () => {
      const a = args(basePasos, {
        isImage: true,
        outputPath: '/out.png',
        videoEncoder: 'h264_nvenc',
      });

      expect(a).not.toContain('-c:v');
      expect(a).not.toContain('h264_nvenc');
    });
  });
});

// Tests exigidos por el brief de la Task 7: la regla dura de compatibilidad
// (cadena base histórica byte por byte) y el comportamiento nuevo de
// planchas antes/después del contenido.
describe('buildFfmpegArgs con pasos', () => {
  const zonaSimple = {
    fontFilePath: '/f.ttf',
    fontColor: 'white',
    fontSizePx: 52,
    anchorAbajo: true,
    textFilePath: '/t.txt',
    xPx: 60,
    yPx: 1400,
  };

  it('sin planchas antes del contenido conserva la cadena base histórica', () => {
    const fc = filterComplex(
      args([{ tipo: 'contenido' }, { tipo: 'texto', zona: zonaSimple }]),
    );
    expect(
      fc.startsWith(
        '[0:v]scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=black,null[base]',
      ),
    ).toBe(true);
  });

  it('una plancha después del contenido entra como overlay 0:0', () => {
    const a = args([
      { tipo: 'contenido' },
      { tipo: 'plancha', pngPath: '/p0.png' },
      { tipo: 'texto', zona: zonaSimple },
    ]);
    expect(a).toContain('/p0.png');
    expect(filterComplex(a)).toContain('overlay=0:0');
  });

  it('una plancha antes del contenido se compone bajo el video', () => {
    const fc = filterComplex(
      args([
        { tipo: 'plancha', pngPath: '/fondo.png' },
        { tipo: 'contenido', ventana: { x: 60, y: 400, w: 960, h: 540 } },
        { tipo: 'texto', zona: zonaSimple },
      ]),
    );
    // El fondo de color se arma primero, la plancha va encima, y recién
    // después entra el video escalado dentro de la ventana.
    expect(fc).toContain('color=c=black:s=1080x1920[bg]');
    expect(fc.indexOf('[bg]')).toBeLessThan(fc.indexOf('overlay=60:400'));
  });

  it('el último paso siempre termina en la etiqueta [vout]', () => {
    const fc = filterComplex(
      args([
        { tipo: 'contenido' },
        { tipo: 'plancha', pngPath: '/p0.png' },
        { tipo: 'texto', zona: zonaSimple },
        { tipo: 'plancha', pngPath: '/p1.png' },
      ]),
    );
    expect(fc.endsWith('[vout]')).toBe(true);
  });

  it('falla si no hay exactamente un paso de contenido', () => {
    expect(() => args([{ tipo: 'texto', zona: zonaSimple }])).toThrow(
      /exactamente un paso de contenido/,
    );
    expect(() => args([{ tipo: 'contenido' }, { tipo: 'contenido' }])).toThrow(
      /exactamente un paso de contenido/,
    );
  });

  // B1-B3 del pedido del front (2026-09-02). Los tres son parámetros que
  // drawtext ya tenía y que el modelo no exponía.
  describe('sombra, opacidad y alineación del texto', () => {
    function drawtextDe(zona: Record<string, unknown>): string {
      const fc = filterComplex(
        args([{ tipo: 'contenido' }, { tipo: 'texto', zona: zona as never }]),
      );
      return fc.split(';').find((f) => f.includes('drawtext')) ?? '';
    }

    it('emite la sombra nativa de drawtext', () => {
      const dt = drawtextDe({
        ...zonaSimple,
        sombra: { dxPx: 3, dyPx: 4, color: '#000000@0.600' },
      });

      expect(dt).toContain(':shadowx=3:shadowy=4:shadowcolor=#000000@0.600');
    });

    it('sin sombra no emite ningún parámetro de sombra', () => {
      expect(drawtextDe(zonaSimple)).not.toContain('shadow');
    });

    it('emite la opacidad estática como alpha', () => {
      expect(drawtextDe({ ...zonaSimple, opacidad: 0.5 })).toContain(":alpha='0.5'");
    });

    // Un texto al 50% que además entra con un fundido tiene que terminar en
    // 50%, no en 100%: son dos cosas distintas y se multiplican.
    it('multiplica la opacidad estática con el alpha de la animación', () => {
      const dt = drawtextDe({
        ...zonaSimple,
        opacidad: 0.5,
        animacion: { alpha: 'min(1,t)', offsetX: '0', offsetY: '0', filtrosPlaca: [] },
      });

      expect(dt).toContain(":alpha='(min(1,t))*0.5'");
    });

    it('opacidad 1 no ensucia el filtro con un alpha que no hace nada', () => {
      expect(drawtextDe({ ...zonaSimple, opacidad: 1 })).not.toContain('alpha');
    });

    it('alinea a la derecha restando el ancho completo del texto', () => {
      expect(drawtextDe({ ...zonaSimple, align: 'derecha' })).toContain('x=60-text_w:');
    });

    it('centrado sigue restando la mitad, como siempre', () => {
      expect(drawtextDe({ ...zonaSimple, align: 'centro' })).toContain('x=60-text_w/2:');
    });
  });

  describe('paso animado', () => {
    const pasoAnimado = {
      tipo: 'plancha_animada' as const,
      pngPath: '/tmp/anim.png',
      filtros: ['fade=t=in:st=0:d=0.5:alpha=1'],
      x: 'min(0,-1080*(1-max(0,t-0)/0.5))',
      y: '0',
    };

    it('convierte a rgba antes del fade', () => {
      const args = buildFfmpegArgs({
        inputPath: '/tmp/in.mp4',
        outputPath: '/tmp/out.mp4',
        isImage: false,
        canvasWidth: 1080,
        canvasHeight: 1920,
        pasos: [{ tipo: 'contenido' }, pasoAnimado],
      });

      const filtro = args[args.indexOf('-filter_complex') + 1];
      expect(filtro).toContain('format=rgba,fade=t=in:st=0:d=0.5:alpha=1');
    });

    // Las expresiones llevan comas y la coma SEPARA FILTROS: sin comillas
    // simples, `overlay=x=min(0` seria un filtro y el resto otro. Es el mismo
    // tipo de trampa de parseo que ya obligo a usar `textfile=` en drawtext.
    it('encierra las expresiones entre comillas simples', () => {
      const args = buildFfmpegArgs({
        inputPath: '/tmp/in.mp4',
        outputPath: '/tmp/out.mp4',
        isImage: false,
        canvasWidth: 1080,
        canvasHeight: 1920,
        pasos: [{ tipo: 'contenido' }, pasoAnimado],
      });

      const filtro = args[args.indexOf('-filter_complex') + 1];
      expect(filtro).toContain(`overlay=x='${pasoAnimado.x}':y='${pasoAnimado.y}'`);
    });

    it('suma el PNG como input propio', () => {
      const args = buildFfmpegArgs({
        inputPath: '/tmp/in.mp4',
        outputPath: '/tmp/out.mp4',
        isImage: false,
        canvasWidth: 1080,
        canvasHeight: 1920,
        pasos: [{ tipo: 'contenido' }, pasoAnimado],
      });

      expect(args).toContain('/tmp/anim.png');
    });
  });
});

// Decodificación por GPU (NVDEC) y límite de hilos: bajan el costo de CPU por
// render cuando corren varios ffmpeg a la vez (medido en srv-render: -8% a
// -18% de CPU-segundos con 6 renders concurrentes). Ambos son opcionales y
// sin ellos el comando arranca byte por byte igual que antes.
describe('buildFfmpegArgs: decodificación por GPU y límite de hilos', () => {
  const soloContenido: PasoRender[] = [{ tipo: 'contenido' }];

  it('pone -hwaccel cuda antes del -i de entrada cuando decodeHwaccel es cuda', () => {
    const a = args(soloContenido, { decodeHwaccel: 'cuda' });
    const iHw = a.indexOf('-hwaccel');
    expect(iHw).toBeGreaterThan(-1);
    expect(a[iHw + 1]).toBe('cuda');
    expect(iHw).toBeLessThan(a.indexOf('-i'));
  });

  it('no usa -hwaccel para un render de imagen aunque decodeHwaccel venga seteado', () => {
    const a = args(soloContenido, {
      isImage: true,
      outputPath: '/out.png',
      decodeHwaccel: 'cuda',
    });
    expect(a).not.toContain('-hwaccel');
  });

  it('limita hilos de decodificación (antes del -i) y de filtros (antes de -filter_complex) cuando threads viene seteado', () => {
    const a = args(soloContenido, { threads: 4 });
    const iT = a.indexOf('-threads');
    expect(iT).toBeGreaterThan(-1);
    expect(a[iT + 1]).toBe('4');
    expect(iT).toBeLessThan(a.indexOf('-i'));
    const iFt = a.indexOf('-filter_complex_threads');
    expect(iFt).toBeGreaterThan(-1);
    expect(a[iFt + 1]).toBe('4');
    expect(iFt).toBeLessThan(a.indexOf('-filter_complex'));
  });

  it('sin decodeHwaccel ni threads el comando arranca igual que siempre: -y -i <input>', () => {
    const a = args(soloContenido);
    expect(a.slice(0, 3)).toEqual(['-y', '-i', '/in.mp4']);
    expect(a).not.toContain('-threads');
    expect(a).not.toContain('-filter_complex_threads');
    expect(a).not.toContain('-hwaccel');
  });
});
