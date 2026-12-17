import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Logger,
  Param,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileInterceptor } from '@nestjs/platform-express';
import archiver from 'archiver';
import { randomUUID } from 'node:crypto';
import { extname, join, resolve } from 'node:path';
import { diskStorage } from 'multer';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { JwtPayload } from '../auth/jwt.strategy';
import { RequierePermiso } from '../auth/permisos.decorator';
import { PermisosGuard } from '../auth/permisos.guard';
import { parsearPaginacion } from '../common/paginacion.util';
import { ventanaDeCampos } from '../programacion/ventana-http';
import { CreateTrabajoDesdeUrlDto } from './dto/create-trabajo-desde-url.dto';
import { CreateTrabajoDirectoDesdeUrlDto } from './dto/create-trabajo-directo-desde-url.dto';
import { CreateTrabajoDirectoDto } from './dto/create-trabajo-directo.dto';
import { CreateTrabajoDto } from './dto/create-trabajo.dto';
import { slugify } from './renders.controller';
import { TrabajosService } from './trabajos.service';

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.avi', '.mkv']);
const MAX_UPLOAD_SIZE_BYTES = 500 * 1024 * 1024;

@Controller('trabajos')
@UseGuards(JwtAuthGuard, PermisosGuard)
@RequierePermiso('render')
export class TrabajosController {
  private readonly logger = new Logger(TrabajosController.name);

  constructor(
    private readonly trabajosService: TrabajosService,
    private readonly configService: ConfigService,
  ) {}

  @Post()
  @UseInterceptors(
    FileInterceptor('archivo', {
      storage: diskStorage({
        destination: process.env.UPLOAD_DIR ?? './uploads',
        filename: (_req, file, callback) => {
          callback(null, `${randomUUID()}${extname(file.originalname)}`);
        },
      }),
      limits: { fileSize: MAX_UPLOAD_SIZE_BYTES },
      fileFilter: (_req, file, callback) => {
        const ext = extname(file.originalname).toLowerCase();
        if (IMAGE_EXTENSIONS.has(ext) || VIDEO_EXTENSIONS.has(ext)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
    }),
  )
  async crear(
    @UploadedFile() archivo: Express.Multer.File,
    @Body() dto: CreateTrabajoDto,
    @Req() req: { user: JwtPayload },
  ) {
    if (!archivo) {
      throw new BadRequestException('Formato de archivo no soportado');
    }

    const tipo = IMAGE_EXTENSIONS.has(
      extname(archivo.originalname).toLowerCase(),
    )
      ? 'imagen'
      : 'video';

    return this.trabajosService.crear({
      usuarioId: req.user.sub,
      inputPath: resolve(
        process.env.UPLOAD_DIR ?? './uploads',
        archivo.filename,
      ),
      tipo,
      contexto: dto.contexto,
      paginasIds: dto.paginasIds,
      modoRender: dto.modoRender,
      tono: dto.tono,
    });
  }

  @Post('directo')
  @UseInterceptors(
    FileInterceptor('archivo', {
      storage: diskStorage({
        destination: process.env.UPLOAD_DIR ?? './uploads',
        filename: (_req, file, callback) => {
          callback(null, `${randomUUID()}${extname(file.originalname)}`);
        },
      }),
      limits: { fileSize: MAX_UPLOAD_SIZE_BYTES },
      fileFilter: (_req, file, callback) => {
        const ext = extname(file.originalname).toLowerCase();
        if (IMAGE_EXTENSIONS.has(ext) || VIDEO_EXTENSIONS.has(ext)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
    }),
  )
  async crearDirecto(
    @UploadedFile() archivo: Express.Multer.File,
    @Body() dto: CreateTrabajoDirectoDto,
    @Req() req: { user: JwtPayload },
  ) {
    if (!archivo) {
      throw new BadRequestException('Formato de archivo no soportado');
    }

    const tipo = IMAGE_EXTENSIONS.has(
      extname(archivo.originalname).toLowerCase(),
    )
      ? 'imagen'
      : 'video';

    return this.trabajosService.crearDirecto({
      usuarioId: req.user.sub,
      inputPath: resolve(
        process.env.UPLOAD_DIR ?? './uploads',
        archivo.filename,
      ),
      tipo,
      paginasIds: dto.paginasIds,
      captionCompartido: dto.captionCompartido,
      hashtagsCompartidos: dto.hashtagsCompartidos,
      overridesPorPagina: dto.overridesPorPagina ?? {},
      ventana: ventanaDeCampos(dto.programar_inicio, dto.programar_fin),
    });
  }

  @Post('desde-url')
  async crearDesdeUrl(
    @Body() dto: CreateTrabajoDesdeUrlDto,
    @Req() req: { user: JwtPayload },
  ) {
    return this.trabajosService.crearDesdeUrl({
      usuarioId: req.user.sub,
      url: dto.url,
      contexto: dto.contexto,
      paginasIds: dto.paginasIds,
      modoRender: dto.modoRender,
      tono: dto.tono,
    });
  }

  @Post('directo/desde-url')
  async crearDirectoDesdeUrl(
    @Body() dto: CreateTrabajoDirectoDesdeUrlDto,
    @Req() req: { user: JwtPayload },
  ) {
    return this.trabajosService.crearDirectoDesdeUrl({
      usuarioId: req.user.sub,
      url: dto.url,
      paginasIds: dto.paginasIds,
      captionCompartido: dto.captionCompartido,
      hashtagsCompartidos: dto.hashtagsCompartidos,
      overridesPorPagina: dto.overridesPorPagina,
      ventana: ventanaDeCampos(dto.programar_inicio, dto.programar_fin),
    });
  }

  @Get()
  async listar(
    @Req() req: { user: JwtPayload },
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.trabajosService.listarPorUsuario(
      req.user,
      parsearPaginacion(page, limit),
    );
  }

  @Get('publicaciones')
  async listarPublicaciones(
    @Req() req: { user: JwtPayload },
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.trabajosService.listarPublicaciones(
      req.user,
      parsearPaginacion(page, limit),
    );
  }

  @Get(':id')
  async obtener(@Param('id') id: string, @Req() req: { user: JwtPayload }) {
    return this.trabajosService.obtenerConRenders(id, req.user);
  }

  @Get(':id/descargar-todos')
  async descargarTodos(
    @Param('id') id: string,
    @Req() req: { user: JwtPayload },
    @Res() res: Response,
  ) {
    const { trabajo, archivos } =
      await this.trabajosService.obtenerRendersParaDescargaMasiva(id, req.user);

    const renderServiceRoot =
      this.configService.get<string>('RENDER_SERVICE_ROOT') ?? '';
    const zipFilename = `${slugify(trabajo.contexto)}.zip`;

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${zipFilename}"`,
    );

    const archive = archiver('zip', { zlib: { level: 0 } });
    archive.on('error', (error) => {
      this.logger.error(
        `Error armando el zip del trabajo ${id}: ${error.message}`,
      );
      if (!res.headersSent) {
        res.status(500).end();
      } else {
        res.end();
      }
    });
    archive.pipe(res);

    for (const { pagina, renderJob } of archivos) {
      const absolutePath = join(
        renderServiceRoot,
        renderJob.output_path as string,
      );
      const ext = extname(absolutePath).toLowerCase();
      archive.file(absolutePath, { name: `${slugify(pagina.nombre)}${ext}` });
    }

    await archive.finalize();
  }
}
