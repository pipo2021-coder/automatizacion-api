import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, mkdir, unlink } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import { OverlayFormat } from '../paginas/paginas.schema';
import { PaginasService } from '../paginas/paginas.service';
import { construirPasos } from './capas/construir-pasos';
import { PiezaIlegibleError } from './capas/plancha-cache';
import { buildFfmpegArgs } from './ffmpeg-command';
import { detectVideoEncoder, VideoEncoder } from './gpu-encoder';
import {
  AspectRatioBucket,
  classifyAspectRatio,
  resolveRenderCanvas,
  VENTANA_BUCKET_FOR,
} from './geometry';
import { probeResolution } from './probe';

const execFileAsync = promisify(execFile);

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

export interface RenderInput {
  videoPath?: string;
  imagePath?: string;
  pageId: string;
  text: string;
  subtitle?: string;
  categoria?: string;
  modoRender?: 'normal' | 'ventana';
}

export interface RenderResult {
  outputPath: string;
}

@Injectable()
export class RenderService {
  private readonly logger = new Logger(RenderService.name);
  // Se detecta una sola vez (no por render — cada intento es un proceso
  // ffmpeg real) y se cachea para el resto de la vida de esta instancia;
  // la disponibilidad de GPU no cambia en runtime.
  private videoEncoderPromise: Promise<VideoEncoder> | null = null;

  constructor(
    private readonly paginasService: PaginasService,
    private readonly configService: ConfigService,
  ) {}

  async render(input: RenderInput): Promise<RenderResult> {
    const inputPath = input.videoPath || input.imagePath;
    if (!inputPath) {
      throw new BadRequestException('Debe indicar videoPath o imagePath');
    }
    await this.assertInputExists(inputPath);
    const isImage = IMAGE_EXTENSIONS.has(extname(inputPath).toLowerCase());

    const pagina = await this.paginasService.findById(input.pageId);
    let frameWidth: number;
    let frameHeight: number;
    let duracionClipS: number | undefined;
    try {
      ({
        width: frameWidth,
        height: frameHeight,
        durationSeconds: duracionClipS,
      } = await probeResolution(inputPath));
    } catch (error) {
      throw new BadRequestException(
        `No se pudo analizar el archivo de entrada con ffprobe: ${(error as Error).message}`,
      );
    }
    const bucket = classifyAspectRatio(frameWidth, frameHeight);
    const format = this.resolveOverlayFormat(
      pagina.overlay_formats,
      bucket,
      input.modoRender,
    );
    if (!format) {
      throw new BadRequestException(
        `La página ${pagina.nombre} no tiene línea gráfica configurada para el formato ${bucket}`,
      );
    }

    // Cuando resolveOverlayFormat efectivamente sustituyó el bucket real por
    // su equivalente ventana_* (format.aspect_ratio !== bucket), el canvas
    // ya no puede basarse en frameHeight: el archivo de origen no llena el
    // canvas, se compone dentro de una ventana de tamaño fijo sobre un
    // template también de tamaño fijo — el canvas tiene que ser el
    // canonical_width/height propio del formato ventana, no una escala
    // derivada de la resolución del archivo. Sin sustitución (caso
    // histórico), comportamiento sin cambios.
    const isVentanaFormat = format.aspect_ratio !== bucket;
    const canvas = resolveRenderCanvas(
      format,
      isVentanaFormat ? format.canonical_height : frameHeight,
    );
    // Un formato sin `capas` ya no tiene con qué renderizarse: el camino
    // legacy (3 SVG rasterizados por render + ~40 campos numéricos sueltos)
    // se borró en esta misma fase, después de verificar pixel a pixel que
    // las 49 páginas migradas rendereaban igual (ver Automatizacion/
    // CLAUDE.md §6). Si esto salta, lo que falta es correr
    // `npm run migrate:capas` contra ESA base — no es un problema del
    // request.
    if (!format.capas || format.capas.length === 0) {
      throw new BadRequestException(
        `La página ${pagina.nombre} tiene el formato ${format.aspect_ratio} sin migrar a capas.`,
      );
    }

    const outputDir =
      this.configService.get<string>('OUTPUT_DIR') ?? '/data/rendered';
    await mkdir(outputDir, { recursive: true });

    // randomUUID además de Date.now()+pagina.id: dos renders concurrentes de
    // la MISMA página pueden caer en el mismo milisegundo (Date.now() tiene
    // resolución de 1ms) — sin esto, ambos generan el mismo runId y por lo
    // tanto los mismos nombres de archivo temporal (los textfile de
    // drawtext, las placas), así que el cleanup (unlink en el finally) de
    // un request puede borrar
    // el archivo que el OTRO todavía necesita — bug real reproducido con
    // requests concurrentes reales contra la misma página (ffmpeg fallaba
    // con "Cannot read file ...-text.txt: No such file or directory").
    const runId = `${Date.now()}-${pagina.id}-${randomUUID()}`;
    const outputExt = isImage ? extname(inputPath) || '.png' : '.mp4';
    const outputPath = join(outputDir, `${runId}${outputExt}`);

    // Los únicos temporales que quedan son los que devuelve construirPasos
    // (los textfile de drawtext y las placas rasterizadas). Las planchas NO
    // van acá: viven en un caché content-addressed dentro del directorio de
    // salida y se reusan entre renders de la misma página/formato/ancho de
    // canvas — borrarlas sería tirar el caché en cada request.
    const tempFilePaths: string[] = [];

    try {
      const cacheDir = join(outputDir, '_planchas');

      const { pasos, tempFilePaths: temporalesDeCapas } = await construirPasos({
        capas: format.capas,
        canonicalWidth: format.canonical_width,
        canonicalHeight: format.canonical_height,
        canvasWidth: canvas.width,
        canvasHeight: canvas.height,
        cacheDir,
        outputDir,
        runId,
        texto: input.text,
        subtitulo: input.subtitle,
        categoria: input.categoria,
        esImagen: isImage,
        duracionClipS,
      });
      tempFilePaths.push(...temporalesDeCapas);

      const videoEncoder = isImage ? undefined : await this.getVideoEncoder();
      const args = buildFfmpegArgs({
        inputPath,
        outputPath,
        isImage,
        canvasWidth: canvas.width,
        canvasHeight: canvas.height,
        pasos,
        videoEncoder,
        // Si NVENC está utilizable, CUDA también: decodificar en la GPU
        // (NVDEC) saca el decode h264 de la CPU, que es el cuello de
        // botella real (filtergraph), no el encode.
        decodeHwaccel: videoEncoder === 'h264_nvenc' ? 'cuda' : undefined,
        threads: this.ffmpegThreads(),
      });

      await execFileAsync('ffmpeg', args);
    } catch (error) {
      this.logger.error(
        `Render falló para pageId=${input.pageId}: ${(error as Error).message}`,
      );
      // Un asset ilegible es configuración de la página, no una falla del
      // servicio: sale como 400 con el nombre del archivo. Si esto se
      // escapa como error genérico, el orchestrator sanitiza el mensaje de
      // los 500 y quien lo reciba se queda sin saber QUÉ archivo falta.
      if (error instanceof PiezaIlegibleError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    } finally {
      await Promise.all(
        tempFilePaths.map((path) => unlink(path).catch(() => undefined)),
      );
    }

    return { outputPath };
  }

  // modoRender: 'ventana' intenta el bucket ventana_* correspondiente
  // primero — si la página no lo tiene, o lo tiene incompleto (falta alguno
  // de los 4 campos ventana_x/y/w/h), cae al bucket real sin bloquear el
  // render (fallback silencioso, ver Automatizacion/CLAUDE.md). 'normal'
  // (o ausente) nunca considera el bucket ventana_*.
  private resolveOverlayFormat(
    overlayFormats: OverlayFormat[],
    bucket: AspectRatioBucket,
    modoRender: 'normal' | 'ventana' | undefined,
  ): OverlayFormat | undefined {
    const ventanaBucket =
      modoRender === 'ventana' ? VENTANA_BUCKET_FOR[bucket] : undefined;
    if (ventanaBucket) {
      const ventanaFormat = overlayFormats.find(
        (candidate) =>
          candidate.aspect_ratio === ventanaBucket &&
          candidate.ventana_x !== undefined &&
          candidate.ventana_y !== undefined &&
          candidate.ventana_w !== undefined &&
          candidate.ventana_h !== undefined,
      );
      if (ventanaFormat) {
        return ventanaFormat;
      }
    }
    return overlayFormats.find(
      (candidate) => candidate.aspect_ratio === bucket,
    );
  }

  // FFMPEG_THREADS: hilos por proceso ffmpeg (decoder + filtergraph).
  // Default 4: con 6-12 renders concurrentes sobre 12-24 cores es lo que
  // cada proceso realmente puede usar. 0 desactiva el límite (auto de
  // ffmpeg, ~nproc hilos por filtro).
  private ffmpegThreads(): number | undefined {
    const raw = this.configService.get<string>('FFMPEG_THREADS');
    if (raw === undefined || raw === '') return 4;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
  }

  private getVideoEncoder(): Promise<VideoEncoder> {
    if (!this.videoEncoderPromise) {
      this.videoEncoderPromise = detectVideoEncoder();
    }
    return this.videoEncoderPromise;
  }

  private async assertInputExists(inputPath: string): Promise<void> {
    try {
      await access(inputPath);
    } catch {
      throw new BadRequestException(
        `Archivo de entrada no existe: ${inputPath}`,
      );
    }
  }
}
