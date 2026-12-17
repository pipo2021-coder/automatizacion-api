import {
  BadRequestException,
  Controller,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { extname } from 'node:path';
import {
  LineaGraficaResultado,
  LineaGraficaService,
} from './linea-grafica.service';
import { AspectRatioBucket } from '../render/geometry';
import { OverlayFormat } from './paginas.schema';

const FORMATOS_VALIDOS: AspectRatioBucket[] = [
  'vertical',
  'horizontal',
  'square',
  'vertical_foto',
];

const MAX_ZIP_SIZE_BYTES = 50 * 1024 * 1024;

@Controller('paginas')
export class LineaGraficaController {
  constructor(private readonly lineaGraficaService: LineaGraficaService) {}

  @Post(':id/linea-grafica')
  @UseInterceptors(
    FileInterceptor('archivo', {
      limits: { fileSize: MAX_ZIP_SIZE_BYTES },
    }),
  )
  async subir(
    @Param('id') id: string,
    @UploadedFile() archivo: Express.Multer.File,
  ): Promise<LineaGraficaResultado> {
    if (!archivo) {
      throw new BadRequestException('Debe adjuntar un archivo .zip');
    }
    if (extname(archivo.originalname).toLowerCase() !== '.zip') {
      throw new BadRequestException(
        'Solo se acepta un archivo .zip (no .rar ni otros formatos).',
      );
    }
    return this.lineaGraficaService.aplicar(id, archivo.buffer);
  }

  @Post(':id/linea-grafica/:formato/recalibrar')
  async recalibrar(
    @Param('id') id: string,
    @Param('formato') formato: string,
  ): Promise<OverlayFormat> {
    if (!FORMATOS_VALIDOS.includes(formato as AspectRatioBucket)) {
      throw new BadRequestException(
        `Formato inválido: "${formato}". Debe ser vertical, horizontal, square o vertical_foto.`,
      );
    }
    return this.lineaGraficaService.recalibrar(
      id,
      formato as AspectRatioBucket,
    );
  }
}
