import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  NotFoundException,
  Query,
  Req,
  Res,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { createReadStream } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { extname, resolve } from 'node:path';
import { diskStorage } from 'multer';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { JwtPayload } from '../auth/jwt.strategy';
import { RequierePermiso } from '../auth/permisos.decorator';
import { PermisosGuard } from '../auth/permisos.guard';
import { parsearPaginacion } from '../common/paginacion.util';
import { ProgramarVentanaDto } from '../programacion/dto/programar.dto';
import { ventanaDeCampos, ventanaDeDto } from '../programacion/ventana-http';
import { ActualizarNotaPrensaDto } from './dto/actualizar-nota-prensa.dto';
import { CrearNotaPrensaDto } from './dto/crear-nota-prensa.dto';
import { NotasPrensaService } from './notas-prensa.service';

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
// Imagen destacada de una nota, no un render de video — límite bastante
// menor que MAX_UPLOAD_SIZE_BYTES de trabajos.controller.ts (500 MB).
const MAX_IMAGEN_SIZE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGENES = 50;

const CONTENT_TYPE_POR_EXTENSION: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

type ArchivosNota = {
  imagen?: Express.Multer.File[]; // campo legacy del front actual
  imagenes?: Express.Multer.File[];
};

function interceptorImagenes() {
  return FileFieldsInterceptor(
    [
      { name: 'imagen', maxCount: 1 },
      { name: 'imagenes', maxCount: MAX_IMAGENES },
    ],
    {
      storage: diskStorage({
        destination: process.env.UPLOAD_DIR ?? './uploads',
        filename: (_req, file, callback) => {
          callback(null, `${randomUUID()}${extname(file.originalname)}`);
        },
      }),
      limits: { fileSize: MAX_IMAGEN_SIZE_BYTES },
      fileFilter: (_req, file, callback) => {
        const ext = extname(file.originalname).toLowerCase();
        callback(null, IMAGE_EXTENSIONS.has(ext));
      },
    },
  );
}

function pathsDeArchivos(archivos: ArchivosNota | undefined): string[] {
  const todos = [...(archivos?.imagen ?? []), ...(archivos?.imagenes ?? [])];
  return todos.map((archivo) =>
    resolve(process.env.UPLOAD_DIR ?? './uploads', archivo.filename),
  );
}

@Controller('notas-prensa')
@UseGuards(JwtAuthGuard, PermisosGuard)
@RequierePermiso('prensa')
export class NotasPrensaController {
  constructor(private readonly notasPrensaService: NotasPrensaService) {}

  @Post()
  @UseInterceptors(interceptorImagenes())
  async crear(
    @UploadedFiles() archivos: ArchivosNota,
    @Body() dto: CrearNotaPrensaDto,
    @Req() req: { user: JwtPayload },
  ) {
    const imagenesPaths = pathsDeArchivos(archivos);
    if (imagenesPaths.length === 0) {
      throw new BadRequestException('Debe adjuntar al menos una imagen destacada');
    }
    if (imagenesPaths.length > MAX_IMAGENES) {
      throw new BadRequestException('Se permiten hasta 50 imágenes por nota');
    }

    return this.notasPrensaService.crear({
      usuarioId: req.user.sub,
      titulo: dto.titulo,
      cuerpo: dto.cuerpo,
      imagenesPaths,
      categoriaSlug: dto.categoria_slug,
      paginasIds: dto.paginas_ids,
      extracto: dto.extracto,
      reescribirIa: true,
      origen: 'usuario',
      destacarPortada: dto.destacar_portada,
      posicionPortada: dto.posicion_portada,
      ventana: ventanaDeCampos(dto.programar_inicio, dto.programar_fin),
    });
  }

  @Get()
  async listar(
    @Req() req: { user: JwtPayload },
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.notasPrensaService.listar(req.user, parsearPaginacion(page, limit));
  }

  @Get(':id')
  async obtener(@Param('id') id: string, @Req() req: { user: JwtPayload }) {
    return this.notasPrensaService.obtener(id, req.user);
  }

  // Miniaturas del tablero de portadas: `imagenPath` de un candidato es una
  // ruta de disco del server (`/shared/uploads/noticia-….webp`), inservible
  // desde el navegador. Esto la sirve con el mismo criterio que
  // `GET /renders/:id/preview` (pedido del frontend, 2026-08-04). El archivo se
  // manda tal cual: son webp/jpg de nota, ya livianos — no se genera un
  // thumbnail aparte, pero cachea del lado del browser.
  @Get(':id/imagen')
  async imagen(
    @Param('id') id: string,
    @Req() req: { user: JwtPayload },
    @Res() res: Response,
    @Query('indice') indice?: string,
  ): Promise<void> {
    const { nota } = await this.notasPrensaService.obtener(id, req.user);
    const paths = nota.imagenes_paths?.length ? nota.imagenes_paths : [nota.imagen_path];
    const elegido = paths[Number(indice) || 0] ?? paths[0];
    if (!elegido) throw new NotFoundException('La nota no tiene imagen');

    // El path viene de la base, pero igual se ancla al directorio de subidas:
    // un valor guardado con `..` no puede sacar el stream fuera de ahí.
    const raiz = resolve(process.env.UPLOAD_DIR ?? './uploads');
    const absoluto = resolve(elegido);
    if (!absoluto.startsWith(`${raiz}/`)) {
      throw new NotFoundException('Imagen no encontrada');
    }

    res.setHeader('Content-Type', CONTENT_TYPE_POR_EXTENSION[extname(absoluto).toLowerCase()] ?? 'application/octet-stream');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, max-age=86400');

    const stream = createReadStream(absoluto);
    stream.on('error', () => {
      if (!res.headersSent) res.status(404).json({ message: 'Imagen no encontrada' });
      else res.end();
    });
    stream.pipe(res);
  }

  @Patch(':id')
  @UseInterceptors(interceptorImagenes())
  async actualizar(
    @Param('id') id: string,
    @UploadedFiles() archivos: ArchivosNota | undefined,
    @Body() dto: ActualizarNotaPrensaDto,
    @Req() req: { user: JwtPayload },
  ) {
    const imagenesPaths = pathsDeArchivos(archivos);
    if (imagenesPaths.length > MAX_IMAGENES) {
      throw new BadRequestException('Se permiten hasta 50 imágenes por nota');
    }
    return this.notasPrensaService.actualizar(id, req.user, {
      titulo: dto.titulo,
      cuerpo: dto.cuerpo,
      categoriaSlug: dto.categoria_slug,
      imagenesPaths: imagenesPaths.length > 0 ? imagenesPaths : undefined,
      extracto: dto.extracto,
      destacarPortada: dto.destacar_portada,
      posicionPortada: dto.posicion_portada,
    });
  }

  @Delete(':id')
  async eliminar(@Param('id') id: string, @Req() req: { user: JwtPayload }) {
    return this.notasPrensaService.eliminar(id, req.user);
  }

  @Post(':id/destinos/:destinoId/reintentar')
  async reintentarDestino(
    @Param('id') id: string,
    @Param('destinoId') destinoId: string,
    @Req() req: { user: JwtPayload },
  ) {
    return this.notasPrensaService.reintentarDestino(id, destinoId, req.user);
  }

  @Delete(':id/destinos/:destinoId')
  async despublicarDestino(
    @Param('id') id: string,
    @Param('destinoId') destinoId: string,
    @Req() req: { user: JwtPayload },
  ) {
    return this.notasPrensaService.despublicarDestino(id, destinoId, req.user);
  }

  @Post(':id/programar')
  async programar(
    @Param('id') id: string,
    @Body() dto: ProgramarVentanaDto,
    @Req() req: { user: JwtPayload },
  ) {
    return this.notasPrensaService.programar(id, req.user, ventanaDeDto(dto));
  }

  @Delete(':id/programacion')
  async cancelarProgramacion(@Param('id') id: string, @Req() req: { user: JwtPayload }) {
    return this.notasPrensaService.cancelarProgramacion(id, req.user);
  }

  @Post(':id/destinos/:destinoId/publicar-ahora')
  async publicarAhora(
    @Param('id') id: string,
    @Param('destinoId') destinoId: string,
    @Req() req: { user: JwtPayload },
  ) {
    return this.notasPrensaService.publicarAhora(id, destinoId, req.user);
  }
}
