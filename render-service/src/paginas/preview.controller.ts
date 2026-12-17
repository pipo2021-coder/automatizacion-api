import {
  Body,
  Controller,
  InternalServerErrorException,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { readFile, unlink } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { CapasService } from './capas.service';
import { AspectRatioBucket, VENTANA_BUCKET_FOR } from '../render/geometry';
import { RenderService } from '../render/render.service';
import { PreviewDto } from './dto/preview.dto';
import { validarFormatoBucket } from './validar-formato-bucket';

// Titular que se usa cuando el admin pide un preview sin escribir nada —
// deliberadamente varias palabras (nunca una sola), para que el preview en
// blanco también ejercite el wrap real de wrapTextToFit en vez de un caso
// degenerado que nunca envuelve.
const TITULAR_DEFAULT = 'Titular de muestra para previsualizar el formato';

// El Content-Type NO se puede fijar a ciegas: RenderService le pone al
// archivo de salida la MISMA extensión que la de la entrada (`outputExt =
// extname(inputPath)` en render.service.ts), así que la extensión de la
// muestra decide el tipo real de los bytes que este endpoint devuelve. Con
// un header fijo, cambiar la muestra a .jpg volvía a servir un JPEG
// anunciado como PNG, en silencio y sin que ningún test se enterara — que
// es exactamente cómo apareció el bug. Derivarlo del archivo que de verdad
// se leyó ata las dos puntas: la muestra puede cambiar de formato y la
// respuesta lo sigue.
const TIPOS_POR_EXTENSION: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

// Falla ruidoso en vez de adivinar: un tipo que no está en el mapa
// significa que el pipeline devolvió algo que este endpoint no sabe
// anunciar, y mentir el header es justamente el bug que se está cerrando.
export function tipoDeContenido(outputPath: string): string {
  const extension = extname(outputPath).toLowerCase();
  const tipo = TIPOS_POR_EXTENSION[extension];
  if (!tipo) {
    throw new InternalServerErrorException(
      `El render devolvió un archivo con extensión "${extension}", que el preview no sabe anunciar.`,
    );
  }
  return tipo;
}

// Bug real encontrado en la verificación manual de esta tarea (no en los
// tests, que mockean RenderService): con UNA sola muestra fija, pedir
// vertical/horizontal/square/ventana_* devolvía siempre el mismo PNG
// 1080x1920 — el `:formato` de la URL nunca llegaba a decidir nada.
//
// `render.service.ts::resolveOverlayFormat` elige el OverlayFormat
// clasificando el ASPECT RATIO REAL del archivo de entrada
// (`classifyAspectRatio(frameWidth, frameHeight)` → `bucket`), y
// `modoRender: 'ventana'` solo traduce ESE bucket a su equivalente
// ventana_* vía VENTANA_BUCKET_FOR — el string `:formato` de esta ruta
// nunca se le pasa al render. El padding/scale que hace el pipeline pasa
// DESPUÉS de que la proporción de la entrada ya eligió el formato: no
// alcanza con "cualquier entrada se acomoda", la entrada tiene que tener
// la proporción correcta para que se elija el formato correcto en primer
// lugar.
//
// Fix: una muestra versionada POR BUCKET FÍSICO (los 4 reales — los 3
// ventana_* nunca son resultado de clasificar un archivo, solo destino de
// la traducción de arriba). Para pedir un ventana_X hay que mandar una
// muestra cuyo aspect ratio clasifique en el bucket físico que MAPEA a
// ventana_X por VENTANA_BUCKET_FOR — no en el propio ventana_X (que ni
// siquiera tiene una entrada de ratio: no es resultado de clasificar
// nada). BUCKET_FISICO_DE invierte ese mapa una sola vez al cargar el
// módulo, en vez de duplicar la tabla a mano — si geometry.ts agrega o
// cambia un bucket ventana_*, esto se ajusta solo.
//
// Se prefirió versionar 4 archivos (uno por bucket físico) antes que
// generarlos al vuelo por request: cada archivo tiene un test que prueba,
// con ffprobe REAL (no mockeado) contra el archivo real, que su
// aspect ratio clasifica en el bucket que se espera — así que si alguno
// se reemplaza por error con la proporción equivocada, ese test lo
// atrapa en vez de volver a divergir en silencio. Exportada para que el
// test de existencia (ver preview.controller.spec.ts) recorra los siete
// buckets llamando a esta misma función, en vez de re-tipear los nombres a
// mano — un bucket nuevo que no tenga entrada acá cae al `?? bucket`
// defensivo, que ese mismo test también atrapa (ver rutaMuestra abajo).
export const BUCKET_FISICO_DE: Partial<Record<AspectRatioBucket, AspectRatioBucket>> =
  Object.fromEntries(
    (Object.entries(VENTANA_BUCKET_FOR) as [AspectRatioBucket, AspectRatioBucket][]).map(
      ([fisico, ventana]) => [ventana, fisico],
    ),
  );

// Único punto que traduce `:formato` (los 7 buckets) al bucket FÍSICO cuya
// muestra versionada hay que usar. Un formato directo es su propio bucket
// físico; un ventana_X resuelve por BUCKET_FISICO_DE. `validarFormatoBucket`
// ya corrió antes en el controller, así que acá formato es sí o sí uno de
// los 7 — el `??` es defensivo, nunca debería activarse en la práctica.
export function bucketFisicoParaMuestra(formato: string): AspectRatioBucket {
  const bucket = formato as AspectRatioBucket;
  return BUCKET_FISICO_DE[bucket] ?? bucket;
}

// Directorio propio del código, empaquetado DENTRO de la imagen (ver
// Dockerfile: `COPY muestras ./muestras`) — nunca dentro de `assets/`.
// En producción `/app/assets` es el volumen `render_assets_nfs`
// (docker-compose.yml), un NFS contra la NAS que YA está poblado: Docker
// solo siembra un volumen nombrado desde la imagen cuando está VACÍO, así
// que un archivo agregado dentro de `assets/` en el repo queda tapado por
// el mount y nunca llega al filesystem real del contenedor — la misma
// lección que portada-templates (Automatizacion/CLAUDE.md §6): boot sano,
// healthcheck verde, 0 archivos adentro, el síntoma recién aparece en el
// primer uso real. Bug real de esta tarea: la primera versión de este
// archivo vivía en `assets/default/` y habría nacido muerta en
// producción. Sin `ASSETS_DIR` ni ninguna otra env var — estas muestras
// son fixtures DEL CÓDIGO (nadie las sube, a diferencia de los SVG de
// línea gráfica que sí sube un admin), así que su ubicación no es
// configurable.
const MUESTRAS_DIR = './muestras';

// Exportada por el mismo motivo que BUCKET_FISICO_DE/bucketFisicoParaMuestra:
// el test de existencia tiene que resolver la ruta EXACTA que el controller
// usa, no una reconstruida a mano con los nombres de bucket re-tipeados —
// si esto y el test divergen, el test deja de proteger nada.
export function rutaMuestra(bucketFisico: AspectRatioBucket): string {
  return join(MUESTRAS_DIR, `muestra-preview-${bucketFisico}.png`);
}

// Este controller vive físicamente junto a CapasController/MedirController
// (misma familia de rutas bajo /paginas/:id/linea-grafica/:formato/*), pero
// se registra en RenderModule, no en PaginasModule (ver render.module.ts) —
// PreviewController necesita RenderService y CapasService, y RenderModule
// ya importa PaginasModule (RenderService depende de PaginasService) —
// CapasService también está exportado por ese mismo módulo, así que no
// hace falta ningún import nuevo. Si PaginasModule importara RenderModule
// de vuelta para poder inyectar RenderService acá, sería un ciclo real de
// módulos de NestJS (A importa B, B importa A) — la misma clase de bug que
// MetaGraphModule existe para evitar en el orchestrator (ver
// Automatizacion/CLAUDE.md §4), ni tsc ni `nest build` lo detectan, solo un
// boot real. A diferencia del caso de MetaGraphClient, acá no hay forma de
// extraer RenderService a un tercer módulo "neutral": ya depende de
// PaginasModule por diseño (necesita PaginasService), así que cualquier
// módulo que lo provea y sea importado por PaginasModule cierra el mismo
// ciclo un salto más lejos. La única salida sin duplicar la instancia de
// RenderService (que cachea el detector de encoder de video por su propia
// vida útil) es que el controller viva en el lado que YA tiene acceso de
// una sola dirección — RenderModule.
@Controller('paginas')
export class PreviewController {
  constructor(
    private readonly renderService: RenderService,
    private readonly capasService: CapasService,
  ) {}

  // Este endpoint NO compone nada: llama al RenderService real con una
  // imagen de muestra y devuelve exactamente lo que salga del pipeline
  // completo (capas → resvg → FFmpeg). Cualquier atajo que arme el PNG por
  // otro camino reintroduce la divergencia editor-vs-render que este
  // endpoint (y /medir) existen para eliminar — ver spec de la Task 7.
  @Post(':id/linea-grafica/:formato/preview')
  async preview(
    @Param('id') id: string,
    @Param('formato') formato: string,
    @Body() body: PreviewDto,
    @Res() res: Response,
  ): Promise<void> {
    validarFormatoBucket(formato);

    // Precondición, no una segunda forma de componer: `resolveOverlayFormat`
    // (render.service.ts) cae en SILENCIO al bucket físico cuando el
    // ventana_X pedido no está configurado en la página — comportamiento
    // correcto para el flujo de publicación real (nunca bloquear un trabajo
    // por un formato optativo ausente), pero mortal acá: pedir el preview
    // de "ventana_square" en una página sin ese formato devolvía el render
    // de "square" sin ninguna señal — mentir tan silenciosamente como el
    // Content-Type fijo del bug anterior, para un endpoint cuyo propósito
    // entero es "mostrame ESTE formato". `CapasService.obtener` ya hace
    // exactamente esta validación (busca el OverlayFormat con
    // aspect_ratio === formato EXACTO y tira NotFoundException si no
    // existe) — se reusa en vez de duplicarla, y se descarta el resultado:
    // acá solo importa que no reviente.
    await this.capasService.obtener(id, formato);

    // Los 3 buckets ventana_* nunca salen de clasificar el archivo de
    // muestra — solo se llega ahí pidiéndolo explícito, igual que el
    // modo_render real de un trabajo. Sin este flag, pedir el preview de un
    // formato ventana_* resolvería el bucket físico (horizontal/square/
    // vertical_foto) en vez del formato de render que en verdad se quiere
    // previsualizar.
    const modoRender = formato.startsWith('ventana_') ? 'ventana' : 'normal';

    // La muestra tiene que tener el aspect ratio del bucket FÍSICO correcto
    // — ver el comentario grande de BUCKET_FISICO_DE arriba del porqué "el
    // pipeline paddea cualquier entrada" no alcanza: el padding pasa
    // DESPUÉS de que la proporción ya eligió qué OverlayFormat se usa.
    const { outputPath } = await this.renderService.render({
      imagePath: rutaMuestra(bucketFisicoParaMuestra(formato)),
      pageId: id,
      text: body.titular || TITULAR_DEFAULT,
      subtitle: body.bajada,
      categoria: body.categoria,
      modoRender,
    });

    try {
      const buffer = await readFile(outputPath);
      res.header('Content-Type', tipoDeContenido(outputPath));
      res.send(buffer);
    } finally {
      // El archivo de salida es temporal — este request es la única razón
      // por la que existe y nadie más lo referencia después de mandarlo.
      // `.catch` porque un fallo al borrar (p.ej. ya no está) no debe tumbar
      // una respuesta que ya se mandó con éxito.
      await unlink(outputPath).catch(() => undefined);
    }
  }
}
