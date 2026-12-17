import {
  BadRequestException,
  Controller,
  HttpException,
  Param,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RequierePermiso } from '../auth/permisos.decorator';
import { PermisosGuard } from '../auth/permisos.guard';
import {
  LineaGraficaClient,
  LineaGraficaClientError,
  LineaGraficaResultado,
} from './linea-grafica-client';

const MAX_ZIP_SIZE_BYTES = 50 * 1024 * 1024;

@Controller('paginas')
@UseGuards(JwtAuthGuard, PermisosGuard)
export class LineaGraficaController {
  constructor(private readonly lineaGraficaClient: LineaGraficaClient) {}

  // Abierto al permiso `render` el 2026-09-02, junto con el editor de capas
  // (`capas.controller.ts`): es el único camino para darle su primera línea
  // gráfica a una página, así que dejarlo admin-only obligaba a un admin
  // para arrancar cualquier medio nuevo. `PermisosGuard` deja pasar a los
  // admin sin mirar permisos.
  //
  // Ojo con lo que hace: rearma la pila COMPLETA de cada formato del `.zip`
  // (no la parchea) y recalibra la geometría del texto. Sobre un formato ya
  // editado a mano no aplica — `capas_editadas_en` lo protege y el resultado
  // lo reporta en `salteadosPorEdicion`.
  @Post(':id/linea-grafica')
  @RequierePermiso('render')
  @UseInterceptors(
    FileInterceptor('archivo', { limits: { fileSize: MAX_ZIP_SIZE_BYTES } }),
  )
  async subir(
    @Param('id') id: string,
    @UploadedFile() archivo: Express.Multer.File,
  ): Promise<LineaGraficaResultado> {
    if (!archivo) {
      throw new BadRequestException('Debe adjuntar un archivo .zip');
    }

    try {
      return await this.lineaGraficaClient.subir(id, archivo);
    } catch (error) {
      if (error instanceof LineaGraficaClientError) {
        throw new HttpException(error.message, error.statusCode);
      }
      throw error;
    }
  }
}
