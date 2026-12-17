import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fsPromises from 'node:fs/promises';
import * as childProcess from 'node:child_process';
import { RenderService } from './render.service';
import { PaginasService } from '../paginas/paginas.service';
import * as probeModule from './probe';
import * as textWrapModule from './text-wrap';
import * as gpuEncoderModule from './gpu-encoder';
import * as planchaCacheModule from './capas/plancha-cache';

jest.mock('node:fs/promises', () => ({
  access: jest.fn(),
  mkdir: jest.fn(),
  unlink: jest.fn(),
  writeFile: jest.fn(),
}));
jest.mock('node:child_process', () => ({
  execFile: jest.fn(),
}));
jest.mock('./probe');
jest.mock('./text-wrap');
jest.mock('./gpu-encoder');
// Solo se dobla la función; `PiezaIlegibleError` tiene que seguir siendo la
// clase REAL, porque render.service la distingue con `instanceof` — con la
// clase auto-mockeada, el doble y el que importa el service son dos clases
// distintas y el instanceof da false siempre (o sea: el test pasaría con
// cualquier envoltorio, incluido ninguno).
jest.mock('./capas/plancha-cache', () => ({
  ...jest.requireActual<typeof import('./capas/plancha-cache')>(
    './capas/plancha-cache',
  ),
  obtenerPlanchaPng: jest.fn(),
}));

type ExecFileCallback = (
  error: Error | null,
  result?: { stdout: string; stderr: string },
) => void;

// Un formato ya no es "3 SVG + 40 campos sueltos": es una pila ordenada de
// capas en coordenadas canónicas (ver capa.types.ts). Estos fixtures son la
// forma que deja la migración (`migrate:capas`) para el caso más común —
// contenido a lienzo completo, una plancha de fondo, y el título.
//
// Los valores del título reconstruyen el formato histórico que usaban estos
// tests antes de la poda del camino legacy (text_x 47, text_y 1000,
// font_size 64 sobre un canónico 1080×1920): con anchor 'abajo', el render
// ancla en y+h = 872+128 = 1000, y el ancho de la caja es
// 1080 - 2·47 = 986. Así las aserciones de posición siguen significando lo
// mismo que significaban contra el camino viejo.
const capaContenido = {
  id: 'contenido',
  nombre: 'Video',
  visible: true,
  bloqueada: false,
  x: 0,
  y: 0,
  w: 1080,
  h: 1920,
  tipo: 'contenido',
  ajuste: 'contener',
};

const capaFondo = {
  id: 'fondo',
  nombre: 'Fondo',
  visible: true,
  bloqueada: false,
  x: 0,
  y: 0,
  w: 1080,
  h: 1920,
  tipo: 'imagen',
  archivo: './franja.svg',
  ajuste: 'contener',
};

const capaTitulo = {
  id: 'titulo',
  nombre: 'Título',
  visible: true,
  bloqueada: false,
  x: 47,
  y: 872,
  w: 986,
  h: 128,
  tipo: 'titulo',
  fuente: '/fonts/font.ttf',
  tamano: 64,
  color: 'white',
  anchor: 'abajo',
  align: 'izquierda',
};

const capaBajada = {
  id: 'bajada',
  nombre: 'Bajada',
  visible: true,
  bloqueada: false,
  x: 47,
  y: 1080,
  w: 986,
  h: 43,
  tipo: 'bajada',
  fuente: '/fonts/font.ttf',
  tamano: 36,
  color: '#cccccc',
  anchor: 'arriba',
  align: 'izquierda',
  lineas: 1,
};

const capaChip = {
  id: 'chip',
  nombre: 'Chip',
  visible: true,
  bloqueada: false,
  x: 540,
  y: 100,
  w: 300,
  h: 26,
  tipo: 'chip',
  fuente: '/fonts/font.ttf',
  tamano: 26,
  color: '#201600',
  anchor: 'arriba',
  align: 'izquierda',
  anclaje: 'fija',
  max_width: 300,
};

describe('RenderService', () => {
  let service: RenderService;
  const findByIdMock = jest.fn();
  const configGetMock = jest.fn();

  const formatoVertical = {
    aspect_ratio: 'vertical',
    franja_svg_path: './franja.svg',
    logo_svg_path: './logo.svg',
    canonical_width: 1080,
    canonical_height: 1920,
    text_x: 47,
    text_y: 1000,
    font_size: 64,
    capas: [capaContenido, capaFondo, capaTitulo],
  };

  const testPagina = {
    id: 'page-1',
    nombre: 'Test Página',
    overlay_formats: [formatoVertical],
    font_path: '/fonts/font.ttf',
    font_color: 'white',
  };

  const testPaginaConVentana = {
    ...testPagina,
    overlay_formats: [
      formatoVertical,
      {
        aspect_ratio: 'ventana_horizontal',
        franja_svg_path: './ventana-franja.svg',
        logo_svg_path: './ventana-logo.svg',
        canonical_width: 1080,
        canonical_height: 1920,
        text_x: 47,
        text_y: 1000,
        font_size: 64,
        ventana_x: 100,
        ventana_y: 300,
        ventana_w: 880,
        ventana_h: 495,
        capas: [
          {
            ...capaContenido,
            x: 100,
            y: 300,
            w: 880,
            h: 495,
            ajuste: 'cubrir',
          },
          { ...capaFondo, archivo: './ventana-franja.svg' },
          capaTitulo,
        ],
      },
    ],
  };

  function paginaConCapas(capas: unknown[]): unknown {
    return {
      ...testPagina,
      overlay_formats: [{ ...formatoVertical, capas }],
    };
  }

  function ffmpegOk(): void {
    (childProcess.execFile as unknown as jest.Mock).mockImplementation(
      (_file: string, _args: string[], callback: ExecFileCallback) =>
        callback(null, { stdout: '', stderr: '' }),
    );
  }

  // El filtergraph completo viaja como UN solo argumento de -filter_complex
  // (filters.join(';') en ffmpeg-command.ts) — hay que mirar dentro de ese
  // elemento, no buscar la substring como elemento propio del array.
  function filterComplexDeLaPrimeraLlamada(): string {
    const [, args] = (childProcess.execFile as unknown as jest.Mock).mock
      .calls[0] as [string, string[], ExecFileCallback];
    return args[args.indexOf('-filter_complex') + 1];
  }

  function argsDeLaPrimeraLlamada(): string[] {
    const [, args] = (childProcess.execFile as unknown as jest.Mock).mock
      .calls[0] as [string, string[], ExecFileCallback];
    return args;
  }

  beforeEach(async () => {
    findByIdMock.mockReset();
    configGetMock.mockReset();
    (fsPromises.access as jest.Mock).mockReset();
    (fsPromises.mkdir as jest.Mock).mockReset();
    (fsPromises.unlink as jest.Mock).mockReset().mockResolvedValue(undefined);
    (fsPromises.writeFile as jest.Mock)
      .mockReset()
      .mockResolvedValue(undefined);
    (childProcess.execFile as unknown as jest.Mock).mockReset();
    (probeModule.probeResolution as jest.Mock).mockReset();
    // Default: no GPU available, matching the behavior every existing test
    // in this file already assumes (explicit encoder selection is covered
    // separately below, in its own describe block).
    (gpuEncoderModule.detectVideoEncoder as jest.Mock)
      .mockReset()
      .mockResolvedValue('libx264');
    // Default: pass the text through unchanged at the requested font size,
    // since word-wrapping/shrinking itself is covered separately in
    // text-wrap.spec.ts against real fonts.
    (textWrapModule.wrapTextToFit as jest.Mock)
      .mockReset()
      .mockImplementation(
        (text: string, _fontPath: string, fontSizePx: number) => ({
          text,
          fontSizePx,
        }),
      );
    (textWrapModule.shrinkTextToWidth as jest.Mock)
      .mockReset()
      .mockImplementation(
        (text: string, _fontPath: string, fontSizePx: number) => ({
          text,
          fontSizePx,
        }),
      );
    (planchaCacheModule.obtenerPlanchaPng as jest.Mock)
      .mockReset()
      .mockResolvedValue('/cache/_planchas/abc.png');

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RenderService,
        { provide: PaginasService, useValue: { findById: findByIdMock } },
        { provide: ConfigService, useValue: { get: configGetMock } },
      ],
    }).compile();

    service = module.get<RenderService>(RenderService);
  });

  it('throws BadRequestException when neither videoPath nor imagePath is provided', async () => {
    await expect(
      service.render({ pageId: '507f1f77bcf86cd799439011', text: 'Titular' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws BadRequestException when the input file does not exist', async () => {
    (fsPromises.access as jest.Mock).mockRejectedValue(new Error('ENOENT'));

    await expect(
      service.render({
        videoPath: '/missing.mp4',
        pageId: '507f1f77bcf86cd799439011',
        text: 'Titular',
      }),
    ).rejects.toThrow(BadRequestException);

    expect(findByIdMock).not.toHaveBeenCalled();
  });

  it('throws BadRequestException when the classified format is not configured for the página', async () => {
    (fsPromises.access as jest.Mock).mockResolvedValue(undefined);
    findByIdMock.mockResolvedValue(testPagina);
    (probeModule.probeResolution as jest.Mock).mockResolvedValue({
      width: 1920,
      height: 1080,
    });

    await expect(
      service.render({
        videoPath: '/in.mp4',
        pageId: '507f1f77bcf86cd799439011',
        text: 'Titular',
      }),
    ).rejects.toThrow(
      'La página Test Página no tiene línea gráfica configurada para el formato horizontal',
    );
  });

  it('throws BadRequestException including the underlying message when ffprobe fails', async () => {
    (fsPromises.access as jest.Mock).mockResolvedValue(undefined);
    findByIdMock.mockResolvedValue(testPagina);
    (probeModule.probeResolution as jest.Mock).mockRejectedValue(
      new Error('ffprobe: no video stream found'),
    );

    let caught: unknown;
    try {
      await service.render({
        videoPath: '/in.mp4',
        pageId: '507f1f77bcf86cd799439011',
        text: 'Titular',
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(BadRequestException);
    expect((caught as Error).message).toContain(
      'ffprobe: no video stream found',
    );
  });

  // Reemplaza al viejo test de "falla la rasterización del SVG": ya no hay
  // camino que rasterice los 3 SVG por render. Un formato sin migrar es
  // ahora un error explícito y temprano — antes de tocar el disco o ffmpeg.
  it('rechaza con un error explícito un formato que quedó sin migrar a capas', async () => {
    (fsPromises.access as jest.Mock).mockResolvedValue(undefined);
    configGetMock.mockReturnValue('/data/rendered');
    findByIdMock.mockResolvedValue({
      ...testPagina,
      overlay_formats: [{ ...formatoVertical, capas: undefined }],
    });
    (probeModule.probeResolution as jest.Mock).mockResolvedValue({
      width: 1080,
      height: 1920,
    });

    await expect(
      service.render({
        videoPath: '/in.mp4',
        pageId: '507f1f77bcf86cd799439011',
        text: 'Titular',
      }),
    ).rejects.toThrow(
      'La página Test Página tiene el formato vertical sin migrar a capas.',
    );

    expect(childProcess.execFile).not.toHaveBeenCalled();
    expect(planchaCacheModule.obtenerPlanchaPng).not.toHaveBeenCalled();
  });

  // Sucesor del viejo test "falla la rasterización del SVG": ese pinchaba el
  // try/catch que envolvía las 3 llamadas a rasterizeSvgToPng, y se fue con
  // ellas. La propiedad que protegía sigue viva y sigue importando — un
  // asset ausente es configuración de la página, y tiene que llegar como 400
  // NOMBRANDO el archivo, no como un 500 anónimo cuyo mensaje el
  // orchestrator sanitiza. No es hipotético: un ENOENT por mayúsculas en la
  // carpeta de assets sobre el NFS ya pasó en producción.
  it('convierte un asset ilegible en un BadRequestException que nombra el archivo', async () => {
    (fsPromises.access as jest.Mock).mockResolvedValue(undefined);
    (fsPromises.mkdir as jest.Mock).mockResolvedValue(undefined);
    configGetMock.mockReturnValue('/data/rendered');
    findByIdMock.mockResolvedValue(testPagina);
    (probeModule.probeResolution as jest.Mock).mockResolvedValue({
      width: 1080,
      height: 1920,
    });
    (planchaCacheModule.obtenerPlanchaPng as jest.Mock).mockRejectedValue(
      new planchaCacheModule.PiezaIlegibleError(
        './franja.svg',
        new Error("ENOENT: no such file or directory, open './franja.svg'"),
      ),
    );

    let caught: unknown;
    try {
      await service.render({
        videoPath: '/in.mp4',
        pageId: '507f1f77bcf86cd799439011',
        text: 'Titular',
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(BadRequestException);
    expect((caught as Error).message).toContain('./franja.svg');
    expect((caught as Error).message).toContain('ENOENT');
    expect(childProcess.execFile).not.toHaveBeenCalled();
  });

  it('trata un formato con capas: [] igual que uno sin el campo', async () => {
    (fsPromises.access as jest.Mock).mockResolvedValue(undefined);
    configGetMock.mockReturnValue('/data/rendered');
    findByIdMock.mockResolvedValue(paginaConCapas([]));
    (probeModule.probeResolution as jest.Mock).mockResolvedValue({
      width: 1080,
      height: 1920,
    });

    await expect(
      service.render({
        videoPath: '/in.mp4',
        pageId: '507f1f77bcf86cd799439011',
        text: 'Titular',
      }),
    ).rejects.toThrow('sin migrar a capas');
  });

  it('renders a video successfully and returns a .mp4 output path', async () => {
    (fsPromises.access as jest.Mock).mockResolvedValue(undefined);
    (fsPromises.mkdir as jest.Mock).mockResolvedValue(undefined);
    configGetMock.mockReturnValue('/data/rendered');
    findByIdMock.mockResolvedValue(testPagina);
    (probeModule.probeResolution as jest.Mock).mockResolvedValue({
      width: 1080,
      height: 1920,
    });
    ffmpegOk();

    const result = await service.render({
      videoPath: '/in.mp4',
      pageId: '507f1f77bcf86cd799439011',
      text: 'Titular',
    });

    expect(result.outputPath).toContain('/data/rendered/');
    expect(result.outputPath.endsWith('.mp4')).toBe(true);
    expect(findByIdMock).toHaveBeenCalledWith('507f1f77bcf86cd799439011');
  });

  it('pide la plancha al caché con el canónico del formato y el canvas real, y la pasa como input a ffmpeg', async () => {
    (fsPromises.access as jest.Mock).mockResolvedValue(undefined);
    (fsPromises.mkdir as jest.Mock).mockResolvedValue(undefined);
    configGetMock.mockReturnValue('/data/rendered');
    findByIdMock.mockResolvedValue(testPagina);
    (probeModule.probeResolution as jest.Mock).mockResolvedValue({
      width: 1080,
      height: 1920,
    });
    ffmpegOk();

    await service.render({
      videoPath: '/in.mp4',
      pageId: '507f1f77bcf86cd799439011',
      text: 'Titular',
    });

    expect(planchaCacheModule.obtenerPlanchaPng).toHaveBeenCalledTimes(1);
    expect(planchaCacheModule.obtenerPlanchaPng).toHaveBeenCalledWith(
      expect.objectContaining({
        canonicalWidth: 1080,
        canonicalHeight: 1920,
        canvasWidth: 1080,
        cacheDir: '/data/rendered/_planchas',
      }),
    );
    expect(argsDeLaPrimeraLlamada()).toContain('/cache/_planchas/abc.png');
  });

  it('conserva la cadena base histórica: contenido a lienzo completo, sin fondo de color ni overlay de ventana', async () => {
    (fsPromises.access as jest.Mock).mockResolvedValue(undefined);
    (fsPromises.mkdir as jest.Mock).mockResolvedValue(undefined);
    configGetMock.mockReturnValue('/data/rendered');
    findByIdMock.mockResolvedValue(testPagina);
    (probeModule.probeResolution as jest.Mock).mockResolvedValue({
      width: 1080,
      height: 1920,
    });
    ffmpegOk();

    await service.render({
      videoPath: '/in.mp4',
      pageId: '507f1f77bcf86cd799439011',
      text: 'Titular',
    });

    const filterComplex = filterComplexDeLaPrimeraLlamada();
    expect(
      filterComplex.startsWith(
        '[0:v]scale=1080:1920:force_original_aspect_ratio=decrease',
      ),
    ).toBe(true);
    expect(filterComplex).not.toContain('color=c=black:s=');
  });

  it('wraps the headline against the width declared by the title layer before writing it to the textfile', async () => {
    (fsPromises.access as jest.Mock).mockResolvedValue(undefined);
    (fsPromises.mkdir as jest.Mock).mockResolvedValue(undefined);
    configGetMock.mockReturnValue('/data/rendered');
    findByIdMock.mockResolvedValue(testPagina);
    (probeModule.probeResolution as jest.Mock).mockResolvedValue({
      width: 1080,
      height: 1920,
    });
    (textWrapModule.wrapTextToFit as jest.Mock).mockReturnValue({
      text: 'Titular\nenvuelto',
      fontSizePx: 64,
    });
    ffmpegOk();

    await service.render({
      videoPath: '/in.mp4',
      pageId: '507f1f77bcf86cd799439011',
      text: 'Un titular bastante largo que no entra en una sola línea',
    });

    // La caja del título mide 986 en canónicas y el canvas coincide con el
    // canónico (el archivo probado es 1080×1920), así que no hay escalado.
    expect(textWrapModule.wrapTextToFit).toHaveBeenCalledWith(
      'Un titular bastante largo que no entra en una sola línea',
      '/fonts/font.ttf',
      64,
      986,
      undefined, // la capa no declara `lineas`: usa el default de wrapTextToFit
    );
    expect(fsPromises.writeFile).toHaveBeenCalledWith(
      expect.any(String),
      'Titular\nenvuelto',
    );
  });

  it('escala la geometría de la capa al canvas real cuando el archivo de entrada es más chico que el canónico', async () => {
    (fsPromises.access as jest.Mock).mockResolvedValue(undefined);
    (fsPromises.mkdir as jest.Mock).mockResolvedValue(undefined);
    configGetMock.mockReturnValue('/data/rendered');
    findByIdMock.mockResolvedValue(testPagina);
    // 720×1280 → canvas 720×1280, escala 2/3.
    (probeModule.probeResolution as jest.Mock).mockResolvedValue({
      width: 720,
      height: 1280,
    });
    ffmpegOk();

    await service.render({
      videoPath: '/in.mp4',
      pageId: '507f1f77bcf86cd799439011',
      text: 'Titular',
    });

    // round(986·2/3) = 657, round(64·2/3) = 43.
    expect(textWrapModule.wrapTextToFit).toHaveBeenCalledWith(
      'Titular',
      '/fonts/font.ttf',
      43,
      657,
      undefined,
    );
    // El ancla es round((y+h)·escala) = round(1000·2/3) = 667, redondeando
    // la SUMA canónica una sola vez — no round(y·s)+round(h·s), que acá
    // daría 581+85 = 666 (ver zonaYExacta en construir-pasos.ts).
    expect(filterComplexDeLaPrimeraLlamada()).toContain('y=667-text_h');
  });

  it('uses the (possibly shrunk) fontSizePx returned by wrapTextToFit for the drawtext fontsize argument, not the configured font size', async () => {
    (fsPromises.access as jest.Mock).mockResolvedValue(undefined);
    (fsPromises.mkdir as jest.Mock).mockResolvedValue(undefined);
    configGetMock.mockReturnValue('/data/rendered');
    findByIdMock.mockResolvedValue(testPagina);
    (probeModule.probeResolution as jest.Mock).mockResolvedValue({
      width: 1080,
      height: 1920,
    });
    (textWrapModule.wrapTextToFit as jest.Mock).mockReturnValue({
      text: 'Titular\nmas chico',
      fontSizePx: 41,
    });
    ffmpegOk();

    await service.render({
      videoPath: '/in.mp4',
      pageId: '507f1f77bcf86cd799439011',
      text: 'Un titular que fuerza el achique de fuente',
    });

    const filterComplex = filterComplexDeLaPrimeraLlamada();
    expect(filterComplex).toContain('fontsize=41');
    expect(filterComplex).not.toContain('fontsize=64');
  });

  it('renders an image and returns an output path with the matching extension', async () => {
    (fsPromises.access as jest.Mock).mockResolvedValue(undefined);
    (fsPromises.mkdir as jest.Mock).mockResolvedValue(undefined);
    configGetMock.mockReturnValue('/data/rendered');
    findByIdMock.mockResolvedValue(testPagina);
    (probeModule.probeResolution as jest.Mock).mockResolvedValue({
      width: 720,
      height: 1280,
    });
    ffmpegOk();

    const result = await service.render({
      imagePath: '/in.jpg',
      pageId: '507f1f77bcf86cd799439011',
      text: 'Titular',
    });

    expect(result.outputPath.endsWith('.jpg')).toBe(true);
  });

  it('propagates the ffmpeg error and still cleans up the temp files construirPasos created', async () => {
    (fsPromises.access as jest.Mock).mockResolvedValue(undefined);
    (fsPromises.mkdir as jest.Mock).mockResolvedValue(undefined);
    configGetMock.mockReturnValue('/data/rendered');
    findByIdMock.mockResolvedValue(testPagina);
    (probeModule.probeResolution as jest.Mock).mockResolvedValue({
      width: 1080,
      height: 1920,
    });
    (childProcess.execFile as unknown as jest.Mock).mockImplementation(
      (_file: string, _args: string[], callback: ExecFileCallback) =>
        callback(new Error('ffmpeg exited with code 1')),
    );

    await expect(
      service.render({
        videoPath: '/in.mp4',
        pageId: '507f1f77bcf86cd799439011',
        text: 'Titular',
      }),
    ).rejects.toThrow('ffmpeg exited with code 1');

    // Solo el textfile del título: la plancha NO se borra (vive en el caché
    // content-addressed y se reusa entre renders).
    expect(fsPromises.unlink).toHaveBeenCalledTimes(1);
    expect(fsPromises.unlink).toHaveBeenCalledWith(
      expect.stringContaining('-text.txt'),
    );
  });

  describe('videoEncoder selection', () => {
    beforeEach(() => {
      (fsPromises.access as jest.Mock).mockResolvedValue(undefined);
      (fsPromises.mkdir as jest.Mock).mockResolvedValue(undefined);
      configGetMock.mockReturnValue('/data/rendered');
      findByIdMock.mockResolvedValue(testPagina);
      (probeModule.probeResolution as jest.Mock).mockResolvedValue({
        width: 1080,
        height: 1920,
      });
      ffmpegOk();
    });

    it('passes h264_nvenc through to the ffmpeg command when the GPU is detected as available', async () => {
      (gpuEncoderModule.detectVideoEncoder as jest.Mock).mockResolvedValue(
        'h264_nvenc',
      );

      await service.render({
        videoPath: '/in.mp4',
        pageId: '507f1f77bcf86cd799439011',
        text: 'Titular',
      });

      expect(argsDeLaPrimeraLlamada()).toContain('h264_nvenc');
    });

    it('detects the encoder only once, reusing the cached result across multiple render calls', async () => {
      (gpuEncoderModule.detectVideoEncoder as jest.Mock).mockResolvedValue(
        'libx264',
      );

      await service.render({
        videoPath: '/in.mp4',
        pageId: '507f1f77bcf86cd799439011',
        text: 'Titular',
      });
      await service.render({
        videoPath: '/in.mp4',
        pageId: '507f1f77bcf86cd799439011',
        text: 'Otro titular',
      });

      expect(gpuEncoderModule.detectVideoEncoder).toHaveBeenCalledTimes(1);
    });

    it('never attempts encoder detection for an image render', async () => {
      await service.render({
        imagePath: '/in.jpg',
        pageId: '507f1f77bcf86cd799439011',
        text: 'Titular',
      });

      expect(gpuEncoderModule.detectVideoEncoder).not.toHaveBeenCalled();
    });
  });

  describe('bajada', () => {
    beforeEach(() => {
      (fsPromises.access as jest.Mock).mockResolvedValue(undefined);
      (fsPromises.mkdir as jest.Mock).mockResolvedValue(undefined);
      configGetMock.mockReturnValue('/data/rendered');
      (probeModule.probeResolution as jest.Mock).mockResolvedValue({
        width: 1080,
        height: 1920,
      });
      ffmpegOk();
    });

    it('no dibuja bajada cuando la pila no tiene capa de bajada, aunque venga el texto', async () => {
      findByIdMock.mockResolvedValue(testPagina);

      await service.render({
        videoPath: '/in.mp4',
        pageId: '507f1f77bcf86cd799439011',
        text: 'Titular',
        subtitle: 'Bajada del titular',
      });

      // Los labels de buildFfmpegArgs no son semánticos sino genéricos por
      // posición ('paso{i}'), así que lo que se comprueba es que el título
      // sea el ÚLTIMO paso (termina directo en [vout]) — comprobar solo la
      // ausencia de una string vieja pasaría igual con una bajada colada.
      expect(filterComplexDeLaPrimeraLlamada()).toContain(
        'y=1000-text_h[vout]',
      );
      expect(fsPromises.unlink).toHaveBeenCalledTimes(1);
    });

    it('no dibuja bajada cuando la pila SÍ tiene la capa pero el render no trae texto de bajada', async () => {
      findByIdMock.mockResolvedValue(
        paginaConCapas([capaContenido, capaFondo, capaTitulo, capaBajada]),
      );

      await service.render({
        videoPath: '/in.mp4',
        pageId: '507f1f77bcf86cd799439011',
        text: 'Titular',
      });

      expect(filterComplexDeLaPrimeraLlamada()).toContain(
        'y=1000-text_h[vout]',
      );
      expect(fsPromises.unlink).toHaveBeenCalledTimes(1);
    });

    it('dibuja la bajada con su propia fuente/color/tamaño y limpia su textfile', async () => {
      findByIdMock.mockResolvedValue(
        paginaConCapas([capaContenido, capaFondo, capaTitulo, capaBajada]),
      );

      await service.render({
        videoPath: '/in.mp4',
        pageId: '507f1f77bcf86cd799439011',
        text: 'Titular',
        subtitle: 'Bajada del titular',
      });

      expect(textWrapModule.wrapTextToFit).toHaveBeenCalledWith(
        'Bajada del titular',
        '/fonts/font.ttf',
        36,
        986,
        1,
      );
      expect(fsPromises.writeFile).toHaveBeenCalledWith(
        expect.any(String),
        'Bajada del titular',
      );

      const filterComplex = filterComplexDeLaPrimeraLlamada();
      // Con la bajada encima, el título ya no puede terminar en [vout].
      expect(filterComplex).toMatch(/y=1000-text_h\[paso\d+\]/);
      expect(filterComplex).toContain('fontcolor=#cccccc');
      expect(filterComplex).toContain('fontsize=36');
      expect(filterComplex).toContain('y=1080[vout]');
      expect(fsPromises.unlink).toHaveBeenCalledTimes(2);
    });
  });

  describe('chip', () => {
    beforeEach(() => {
      (fsPromises.access as jest.Mock).mockResolvedValue(undefined);
      (fsPromises.mkdir as jest.Mock).mockResolvedValue(undefined);
      configGetMock.mockReturnValue('/data/rendered');
      (probeModule.probeResolution as jest.Mock).mockResolvedValue({
        width: 1080,
        height: 1920,
      });
      ffmpegOk();
    });

    it('no dibuja chip cuando la pila no tiene capa de chip, aunque venga la categoría', async () => {
      findByIdMock.mockResolvedValue(testPagina);

      await service.render({
        videoPath: '/in.mp4',
        pageId: '507f1f77bcf86cd799439011',
        text: 'Titular',
        categoria: 'Deportes',
      });

      expect(filterComplexDeLaPrimeraLlamada()).toContain(
        'y=1000-text_h[vout]',
      );
      expect(fsPromises.unlink).toHaveBeenCalledTimes(1);
    });

    it('no dibuja chip cuando la pila SÍ tiene la capa pero el render no trae categoría', async () => {
      findByIdMock.mockResolvedValue(
        paginaConCapas([capaContenido, capaFondo, capaTitulo, capaChip]),
      );

      await service.render({
        videoPath: '/in.mp4',
        pageId: '507f1f77bcf86cd799439011',
        text: 'Titular',
      });

      expect(filterComplexDeLaPrimeraLlamada()).toContain(
        'y=1000-text_h[vout]',
      );
      expect(fsPromises.unlink).toHaveBeenCalledTimes(1);
    });

    it('achica la categoría (sin wrap) contra el max_width de la capa y la dibuja centrada en su alto', async () => {
      findByIdMock.mockResolvedValue(
        paginaConCapas([capaContenido, capaFondo, capaTitulo, capaChip]),
      );
      (textWrapModule.shrinkTextToWidth as jest.Mock).mockReturnValue({
        text: 'DEPORTES',
        fontSizePx: 26,
      });

      await service.render({
        videoPath: '/in.mp4',
        pageId: '507f1f77bcf86cd799439011',
        text: 'Titular',
        categoria: 'Deportes',
      });

      expect(textWrapModule.shrinkTextToWidth).toHaveBeenCalledWith(
        'Deportes',
        '/fonts/font.ttf',
        26,
        300,
      );
      expect(fsPromises.writeFile).toHaveBeenCalledWith(
        expect.any(String),
        'DEPORTES',
      );

      const filterComplex = filterComplexDeLaPrimeraLlamada();
      expect(filterComplex).toMatch(/y=1000-text_h\[paso\d+\]/);
      expect(filterComplex).toContain('fontcolor=#201600');
      expect(filterComplex).toContain('fontsize=26');
      // x es el borde izquierdo real de la capa; el centrado vertical usa
      // su alto declarado (26).
      expect(filterComplex).toContain('x=540:y=100+(26-text_h)/2[vout]');
      expect(fsPromises.unlink).toHaveBeenCalledTimes(2);
    });
  });

  describe('modoRender: ventana', () => {
    beforeEach(() => {
      (fsPromises.access as jest.Mock).mockResolvedValue(undefined);
      (fsPromises.mkdir as jest.Mock).mockResolvedValue(undefined);
      configGetMock.mockReturnValue('/data/rendered');
      ffmpegOk();
    });

    it('uses the ventana_* format and composes the content inside its rect when the página has it configured', async () => {
      findByIdMock.mockResolvedValue(testPaginaConVentana);
      // El archivo de origen es horizontal — classifyAspectRatio(1920,1080)
      // = 'horizontal', que VENTANA_BUCKET_FOR mapea a 'ventana_horizontal'.
      (probeModule.probeResolution as jest.Mock).mockResolvedValue({
        width: 1920,
        height: 1080,
      });

      await service.render({
        videoPath: '/in.mp4',
        pageId: '507f1f77bcf86cd799439011',
        text: 'Titular',
        modoRender: 'ventana',
      });

      const filterComplex = filterComplexDeLaPrimeraLlamada();
      // El canvas sale del canonical del formato ventana, no de la altura
      // del archivo, y el contenido se compone dentro del rect declarado.
      expect(filterComplex).toContain('color=c=black:s=1080x1920[bg]');
      expect(filterComplex).toContain('overlay=100:300');
    });

    it('falls back to the real classified bucket when the página has no ventana format for it', async () => {
      // testPagina (sin variante ventana) clasifica a 'vertical' con este
      // probe — VENTANA_BUCKET_FOR no tiene entrada para 'vertical', así que
      // el fallback ocurre igual sin necesitar el caso "formato incompleto".
      findByIdMock.mockResolvedValue(testPagina);
      (probeModule.probeResolution as jest.Mock).mockResolvedValue({
        width: 1080,
        height: 1920,
      });

      const result = await service.render({
        videoPath: '/in.mp4',
        pageId: '507f1f77bcf86cd799439011',
        text: 'Titular',
        modoRender: 'ventana',
      });

      expect(result.outputPath.endsWith('.mp4')).toBe(true);
      expect(filterComplexDeLaPrimeraLlamada()).not.toContain(
        'color=c=black:s=',
      );
    });

    it('falls back to the real classified bucket when the página has an incomplete ventana format (missing ventana_h)', async () => {
      const paginaConVentanaIncompleta = {
        ...testPagina,
        overlay_formats: [
          formatoVertical,
          {
            ...testPaginaConVentana.overlay_formats[1],
            ventana_h: undefined,
          },
        ],
      };
      findByIdMock.mockResolvedValue(paginaConVentanaIncompleta);
      (probeModule.probeResolution as jest.Mock).mockResolvedValue({
        width: 1920,
        height: 1080,
      });

      await expect(
        service.render({
          videoPath: '/in.mp4',
          pageId: '507f1f77bcf86cd799439011',
          text: 'Titular',
          modoRender: 'ventana',
        }),
      ).rejects.toThrow(
        // testPagina no tiene formato 'horizontal' configurado — el
        // fallback cae al bucket real, que tampoco existe acá, así que el
        // error histórico de "formato no configurado" es la señal correcta
        // de que el fallback efectivamente NO usó el formato ventana
        // incompleto.
        'La página Test Página no tiene línea gráfica configurada para el formato horizontal',
      );
    });

    it('ignores modoRender when the file classifies as vertical (no ventana_vertical exists)', async () => {
      findByIdMock.mockResolvedValue(testPagina);
      (probeModule.probeResolution as jest.Mock).mockResolvedValue({
        width: 1080,
        height: 1920,
      });

      const result = await service.render({
        videoPath: '/in.mp4',
        pageId: '507f1f77bcf86cd799439011',
        text: 'Titular',
        modoRender: 'ventana',
      });

      expect(result.outputPath.endsWith('.mp4')).toBe(true);
    });
  });
});
