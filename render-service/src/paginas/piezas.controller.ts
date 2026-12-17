import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Pieza, PiezasService } from './piezas.service';

// Mismo criterio que linea-grafica.controller.ts: una pieza es un
// logo/ornamento, no un video — 10MB alcanza de sobra y evita que un
// upload gigante se banque en memoria (memoryStorage de Multer).
const MAX_PIEZA_SIZE_BYTES = 10 * 1024 * 1024;

@Controller('paginas')
export class PiezasController {
  constructor(private readonly piezasService: PiezasService) {}

  @Post(':id/piezas')
  @UseInterceptors(
    FileInterceptor('pieza', {
      limits: { fileSize: MAX_PIEZA_SIZE_BYTES },
    }),
  )
  async subir(
    @Param('id') id: string,
    @UploadedFile() archivo: Express.Multer.File,
  ): Promise<Pieza> {
    if (!archivo) {
      throw new BadRequestException('Debe adjuntar un archivo de pieza.');
    }
    // La validación de extensión (nombrando la rechazada si no aplica) vive
    // en el service — cero lógica de negocio en el controller.
    return this.piezasService.subir(id, archivo.originalname, archivo.buffer);
  }

  @Get(':id/piezas')
  async listar(@Param('id') id: string): Promise<Pieza[]> {
    return this.piezasService.listar(id);
  }

  @Delete(':id/piezas/:piezaId')
  async borrar(
    @Param('id') id: string,
    @Param('piezaId') piezaId: string,
  ): Promise<void> {
    return this.piezasService.borrar(id, piezaId);
  }
}
