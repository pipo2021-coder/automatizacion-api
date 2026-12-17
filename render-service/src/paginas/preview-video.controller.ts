import { Body, Controller, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { readFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CapasService } from './capas.service';
import { PreviewDto } from './dto/preview.dto';
import { bucketFisicoParaMuestra, rutaMuestra } from './preview.controller';
import { validarFormatoBucket } from './validar-formato-bucket';
import { Capa } from '../render/capas/capa.types';
import { recortarAnimacion } from '../render/capas/recortar-animacion';
import { RenderService } from '../render/render.service';
import { DURACION_MUESTRA_S, obtenerMuestraVideo } from './muestra-video';

const TITULAR_DEFAULT = 'Titular de muestra para previsualizar el formato';

// Las muestras de video se cachean fuera de `assets/`: son artefactos
// derivados del codigo, no material subido por nadie.
const CACHE_MUESTRAS = join(tmpdir(), 'render-service-muestras-video');

@Controller('paginas')
export class PreviewVideoController {
  constructor(
    private readonly renderService: RenderService,
    private readonly capasService: CapasService,
  ) {}

  // Endpoint aparte y no un parametro de `/preview`: devuelve otro tipo de
  // contenido, cuesta un orden de magnitud mas y necesita su propio timeout.
  //
  // El MP4 se arma COMPLETO antes de responder (readFile + send, nunca un
  // pipe): asi un fallo del render es siempre un JSON `{ statusCode, message }`
  // y nunca un stream cortado a la mitad, que fue lo que pidio la sesion de
  // front para poder mostrar el error real.
  @Post(':id/linea-grafica/:formato/preview-video')
  async previewVideo(
    @Param('id') id: string,
    @Param('formato') formato: string,
    @Body() body: PreviewDto,
    @Res() res: Response,
  ): Promise<void> {
    validarFormatoBucket(formato);

    // Misma precondicion que el preview de imagen: sin esto, pedir un
    // ventana_X no configurado devolveria el render del bucket fisico sin
    // ninguna senal.
    const documento = await this.capasService.obtener(id, formato);

    const videoPath = await obtenerMuestraVideo(
      rutaMuestra(bucketFisicoParaMuestra(formato)),
      CACHE_MUESTRAS,
    );

    const { outputPath } = await this.renderService.render({
      videoPath,
      pageId: id,
      text: body.titular || TITULAR_DEFAULT,
      subtitle: body.bajada,
      categoria: body.categoria,
      modoRender: formato.startsWith('ventana_') ? 'ventana' : 'normal',
    });

    try {
      const buffer = await readFile(outputPath);
      res.header('Content-Type', 'video/mp4');

      // El aviso de recorte se calcula acá y no dentro del render porque la
      // duracion de la muestra la decide este endpoint. Sin el header, el
      // front tendria que adivinar el recorte con una heuristica propia que
      // se desincroniza en cuanto cambie DURACION_MUESTRA_S.
      const recorte = recorteDe(documento.capas);
      if (recorte) res.header('X-Animacion-Recortada', recorte);

      res.send(buffer);
    } finally {
      await unlink(outputPath).catch(() => undefined);
    }
  }
}

// Se reporta el recorte MAS severo de la pila: si una capa perdio su salida
// entera, eso es lo que hay que decir aunque otra solo se haya acortado.
export function recorteDe(capas: Capa[]): string | undefined {
  let acortada = false;

  for (const capa of capas) {
    if (!capa.animacion) continue;
    const { recorte } = recortarAnimacion(capa.animacion, DURACION_MUESTRA_S);
    if (recorte === 'salida-omitida') return 'salida-omitida';
    if (recorte === 'salida-acortada') acortada = true;
  }

  return acortada ? 'salida-acortada' : undefined;
}
