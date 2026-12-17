import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { extname, resolve } from 'node:path';
import { diskStorage } from 'multer';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RequierePermiso } from '../auth/permisos.decorator';
import { PermisosGuard } from '../auth/permisos.guard';
import { ActualizarColumnistaDto } from './dto/actualizar-columnista.dto';
import { CrearColumnistaDto } from './dto/crear-columnista.dto';
import { ColumnistasService } from './columnistas.service';

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const MAX_FOTO_SIZE_BYTES = 10 * 1024 * 1024;

const CONTENT_TYPE_POR_EXTENSION: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

function interceptorFoto() {
  return FileInterceptor('foto', {
    storage: diskStorage({
      destination: process.env.UPLOAD_DIR ?? './uploads',
      filename: (_req, file, callback) => {
        callback(null, `${randomUUID()}${extname(file.originalname)}`);
      },
    }),
    limits: { fileSize: MAX_FOTO_SIZE_BYTES },
    fileFilter: (_req, file, callback) => {
      callback(null, IMAGE_EXTENSIONS.has(extname(file.originalname).toLowerCase()));
    },
  });
}

function pathDeArchivo(archivo?: Express.Multer.File): string | undefined {
  if (!archivo) return undefined;
  return resolve(process.env.UPLOAD_DIR ?? './uploads', archivo.filename);
}

@Controller('columnistas')
@UseGuards(JwtAuthGuard, PermisosGuard)
@RequierePermiso('prensa')
export class ColumnistasController {
  constructor(private readonly columnistasService: ColumnistasService) {}

  @Post()
  @UseInterceptors(interceptorFoto())
  async crear(@UploadedFile() foto: Express.Multer.File | undefined, @Body() dto: CrearColumnistaDto) {
    return this.columnistasService.crear({
      nombre: dto.nombre,
      cargo: dto.cargo,
      bio: dto.bio,
      fotoPath: pathDeArchivo(foto),
    });
  }

  @Get()
  async listar() {
    return this.columnistasService.listar();
  }

  @Get(':id')
  async obtener(@Param('id') id: string) {
    return this.columnistasService.obtener(id);
  }

  @Get(':id/foto')
  async foto(@Param('id') id: string, @Res() res: Response): Promise<void> {
    const columnista = await this.columnistasService.obtener(id);
    if (!columnista.foto_path) {
      throw new NotFoundException('El columnista no tiene foto');
    }

    // El path viene de la base, pero igual se ancla al directorio de subidas:
    // un valor guardado con `..` no puede sacar el stream fuera de ahí.
    const raiz = resolve(process.env.UPLOAD_DIR ?? './uploads');
    const absoluto = resolve(columnista.foto_path);
    if (!absoluto.startsWith(`${raiz}/`)) {
      throw new NotFoundException('Foto no encontrada');
    }

    res.setHeader(
      'Content-Type',
      CONTENT_TYPE_POR_EXTENSION[extname(absoluto).toLowerCase()] ?? 'application/octet-stream',
    );
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, max-age=86400');

    const stream = createReadStream(absoluto);
    stream.on('error', () => {
      if (!res.headersSent) res.status(404).json({ message: 'Foto no encontrada' });
      else res.end();
    });
    stream.pipe(res);
  }

  @Patch(':id')
  @UseInterceptors(interceptorFoto())
  async actualizar(
    @Param('id') id: string,
    @UploadedFile() foto: Express.Multer.File | undefined,
    @Body() dto: ActualizarColumnistaDto,
  ) {
    return this.columnistasService.actualizar(id, {
      nombre: dto.nombre,
      cargo: dto.cargo,
      bio: dto.bio,
      fotoPath: pathDeArchivo(foto),
    });
  }

  @Delete(':id')
  async desactivar(@Param('id') id: string) {
    return this.columnistasService.desactivar(id);
  }
}
