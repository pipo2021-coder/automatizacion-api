import {
  Body,
  Controller,
  Get,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Patch,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { JwtPayload } from '../auth/jwt.strategy';
import { RequierePermiso } from '../auth/permisos.decorator';
import { PermisosGuard } from '../auth/permisos.guard';
import { DecideRenderDto } from './dto/decide-render.dto';
import { TrabajosService } from './trabajos.service';

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

const CONTENT_TYPE_BY_EXTENSION: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

// immutable: el output de un render nunca cambia una vez `listo` — el
// browser puede saltarse hasta la revalidación durante el max-age.
const THUMBNAIL_CACHE_CONTROL = 'private, max-age=86400, immutable';

export function slugify(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

@Controller('renders')
@UseGuards(JwtAuthGuard, PermisosGuard)
@RequierePermiso('render')
export class RendersController {
  constructor(
    private readonly trabajosService: TrabajosService,
    private readonly configService: ConfigService,
  ) {}

  @Patch(':id')
  async decidir(
    @Param('id') id: string,
    @Body() dto: DecideRenderDto,
    @Req() req: { user: JwtPayload },
  ) {
    return this.trabajosService.decidirRender(id, req.user, dto.estado);
  }

  @Get(':id/preview')
  async preview(
    @Param('id') id: string,
    @Query('thumbnail') thumbnail: string | undefined,
    @Req()
    req: { user: JwtPayload; headers: Record<string, string | undefined> },
    @Res() res: Response,
  ) {
    const renderJob = await this.trabajosService.obtenerRenderParaPreview(
      id,
      req.user,
    );

    // El output de un render es inmutable — con el mismo id el thumbnail es
    // siempre el mismo byte a byte, así que el ETag no necesita mirar el
    // archivo. El chequeo va DESPUÉS del ownership: un 304 no debe filtrar
    // la existencia de renders ajenos.
    if (thumbnail === 'true') {
      const etag = `"thumb-${id}"`;
      if (req.headers['if-none-match'] === etag) {
        res.setHeader('Cache-Control', THUMBNAIL_CACHE_CONTROL);
        res.setHeader('ETag', etag);
        res.status(304);
        res.end();
        return;
      }
      res.setHeader('ETag', etag);
    }

    // render-service devuelve output_path relativo a SU PROPIO cwd (p.ej.
    // "rendered/1234-pagina.mp4", ya que su OUTPUT_DIR es "./rendered"). Acá
    // asumimos filesystem compartido: RENDER_SERVICE_ROOT debe apuntar a la
    // raíz del proyecto render-service para poder reconstruir el path real.
    const renderServiceRoot =
      this.configService.get<string>('RENDER_SERVICE_ROOT') ?? '';
    const absolutePath = join(
      renderServiceRoot,
      renderJob.output_path as string,
    );
    const isImage = IMAGE_EXTENSIONS.has(extname(absolutePath).toLowerCase());

    if (thumbnail === 'true' && !isImage) {
      await this.servirVideoThumbnail(absolutePath, res);
      return;
    }

    const contentType =
      CONTENT_TYPE_BY_EXTENSION[extname(absolutePath).toLowerCase()] ??
      'application/octet-stream';

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', 'inline');
    if (thumbnail === 'true') {
      // isImage === true acá: el archivo completo YA es liviano, se sirve
      // tal cual, pero igual cachea del lado del browser como cualquier otro
      // thumbnail.
      res.setHeader('Cache-Control', THUMBNAIL_CACHE_CONTROL);
    }

    const stream = createReadStream(absolutePath);
    stream.on('error', () => this.respondNotFound(res));
    stream.pipe(res);
  }

  @Get(':id/descargar')
  async descargar(
    @Param('id') id: string,
    @Req() req: { user: JwtPayload },
    @Res() res: Response,
  ) {
    const { renderJob, trabajo, pagina } =
      await this.trabajosService.obtenerRenderParaDescarga(id, req.user);

    const renderServiceRoot =
      this.configService.get<string>('RENDER_SERVICE_ROOT') ?? '';
    const absolutePath = join(
      renderServiceRoot,
      renderJob.output_path as string,
    );
    const ext = extname(absolutePath).toLowerCase();
    const contentType =
      CONTENT_TYPE_BY_EXTENSION[ext] ?? 'application/octet-stream';
    const filename = `${slugify(pagina.nombre)}-${slugify(trabajo.contexto)}${ext}`;

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

    const stream = createReadStream(absolutePath);
    stream.on('error', () => this.respondNotFound(res));
    stream.pipe(res);
  }

  // El thumbnail se genera UNA vez (al primer pedido) y queda cacheado al
  // lado del output (`<output>.thumb.jpg`); los pedidos siguientes solo
  // streamean el JPEG. Antes cada request corría un ffmpeg — con un trabajo
  // de 49 páginas, 49 procesos por cada visita al detalle.
  private async servirVideoThumbnail(
    videoPath: string,
    res: Response,
  ): Promise<void> {
    const thumbPath = `${videoPath}.thumb.jpg`;
    if (!this.existeArchivo(thumbPath)) {
      const resultado = await this.generarThumbnail(videoPath, thumbPath);
      if (!resultado.ok) {
        this.respondThumbnailError(res, resultado.error);
        return;
      }
    }

    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', THUMBNAIL_CACHE_CONTROL);
    const stream = createReadStream(thumbPath);
    stream.on('error', () => this.respondNotFound(res));
    stream.pipe(res);
  }

  protected existeArchivo(path: string): boolean {
    return existsSync(path);
  }

  // Genera a un tmp único y renombra al final: dos requests concurrentes del
  // mismo thumbnail no pueden pisarse el archivo a medio escribir (rename es
  // atómico dentro del mismo filesystem).
  protected generarThumbnail(
    videoPath: string,
    thumbPath: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    const tmpPath = `${thumbPath}.tmp-${randomUUID()}`;
    return new Promise((resolvePromise) => {
      const ffmpeg = spawn('ffmpeg', [
        '-y',
        '-i',
        videoPath,
        '-ss',
        '00:00:00.5',
        '-vframes',
        '1',
        '-f',
        'image2',
        '-c:v',
        'mjpeg',
        tmpPath,
      ]);

      let stderr = '';
      ffmpeg.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });

      const fallar = (error: string) => {
        void rm(tmpPath, { force: true }).catch(() => undefined);
        resolvePromise({ ok: false, error });
      };

      ffmpeg.on('error', (error) => fallar(error.message));
      ffmpeg.on('close', (code) => {
        if (code !== 0) {
          fallar(stderr.trim() || `ffmpeg salió con código ${code}`);
          return;
        }
        rename(tmpPath, thumbPath).then(
          () => resolvePromise({ ok: true }),
          () => {
            // Si el rename pierde contra otro request concurrente que ya
            // dejó el thumbnail, el resultado sigue siendo utilizable.
            void rm(tmpPath, { force: true }).catch(() => undefined);
            if (this.existeArchivo(thumbPath)) {
              resolvePromise({ ok: true });
            } else {
              resolvePromise({
                ok: false,
                error: 'No se pudo guardar el thumbnail generado.',
              });
            }
          },
        );
      });
    });
  }

  private respondNotFound(res: Response): void {
    if (res.headersSent) {
      res.end();
      return;
    }
    // Pisa el Content-Type/Cache-Control que el caller (preview/thumbnail)
    // ya haya seteado para el caso feliz antes de descubrir el error — sin
    // esto, Express no sobreescribe un Content-Type ya presente en
    // res.json() (solo lo setea "si no hay uno"), así que el error
    // terminaba viajando como "image/jpeg" con el Cache-Control de 24h
    // pensado para un thumbnail real. El browser lo cacheaba como si fuera
    // una respuesta válida — bug real visto en producción (un 500 quedaba
    // pegado en la caché del usuario aun después de arreglar la causa).
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.status(404);
    res.json(
      new NotFoundException(
        'El archivo del render no se encontró en disco.',
      ).getResponse(),
    );
  }

  private respondThumbnailError(res: Response, message: string): void {
    if (res.headersSent) {
      res.end();
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.status(500);
    res.json(
      new InternalServerErrorException(
        `No se pudo generar el thumbnail: ${message}`,
      ).getResponse(),
    );
  }
}
