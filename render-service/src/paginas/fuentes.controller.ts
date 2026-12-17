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
import { FuenteDisponible, FuentesService } from './fuentes.service';

// Mismo criterio de tope que `piezas.controller.ts`: una fuente es un .ttf,
// no un video. Las de la biblioteca real pesan entre 30 KB y 700 KB.
const MAX_FUENTE_SIZE_BYTES = 10 * 1024 * 1024;

// El LISTADO va por página (`/paginas/:id/fuentes`) porque incluye las
// propias de esa página además de la biblioteca compartida. Subir y borrar,
// en cambio, son GLOBALES: la biblioteca es una sola para toda la red, y una
// fuente subida sirve para cualquier medio. Por eso conviven dos prefijos de
// ruta en el mismo archivo.
//
// Los bytes del .ttf los sirve el `orchestrator` leyendo del volumen
// compartido (`render_assets_nfs`, montado read-only allá), igual que ya hace
// con las piezas: es el único de los dos servicios que tiene auth, y el
// archivo ya está en un disco que ambos ven. Duplicar acá el servido del
// binario sería un segundo camino para lo mismo.
@Controller()
export class FuentesController {
  constructor(private readonly fuentesService: FuentesService) {}

  @Get('paginas/:id/fuentes')
  async listar(@Param('id') id: string): Promise<FuenteDisponible[]> {
    return this.fuentesService.listar(id);
  }

  @Post('fuentes')
  @UseInterceptors(
    FileInterceptor('fuente', { limits: { fileSize: MAX_FUENTE_SIZE_BYTES } }),
  )
  async subir(
    @UploadedFile() archivo: Express.Multer.File,
  ): Promise<FuenteDisponible> {
    if (!archivo) {
      throw new BadRequestException('Debe adjuntar un archivo de fuente.');
    }
    // La validación real (que sea una fuente parseable, que no esté
    // duplicada) vive en el service — acá solo se comprueba que llegó algo.
    return this.fuentesService.subir(archivo.originalname, archivo.buffer);
  }

  @Delete('fuentes/:id')
  async borrar(@Param('id') id: string): Promise<void> {
    return this.fuentesService.borrar(id);
  }
}
