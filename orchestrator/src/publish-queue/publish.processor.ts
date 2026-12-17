import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Job } from 'bullmq';
import { Model } from 'mongoose';
import { join } from 'node:path';
import { RenderEventsGateway } from '../events/render-events.gateway';
import { Pagina, PaginaDocument } from '../paginas/pagina.schema';
import { PublicacionesService } from '../publicaciones/publicaciones.service';
import { Destino, DestinoDocument } from '../publicaciones/destino.schema';
import { RenderJob, RenderJobDocument } from '../trabajos/render-job.schema';
import { Trabajo, TrabajoDocument } from '../trabajos/trabajo.schema';
import {
  MetaGraphClient,
  MetaGraphClientError,
  esErrorTransitorio,
  esLimiteAppAlcanzado,
  esLimitePublicacionInstagram,
} from './meta-graph-client';
import { construirUrlFacebook } from './post-url.util';
import { PUBLISH_QUEUE_NAME, PublishJobPayload } from './publish-queue.service';

// 15s × 8 = ventana de ~2 min. Antes 5s × 12 (~1 min): el poll era el mayor
// consumidor de llamadas por publicación de Instagram contra el límite de
// app de Meta (código 4, 200 llamadas/hora × usuarios — presupuesto chico
// porque la app no tiene usuarios de Facebook logueados, todo sale por el
// System User token). Espaciar el poll baja el gasto por publicación de
// hasta 12 a hasta 8 llamadas y de paso duplica la ventana para videos que
// tardan en procesar; la latencia extra (~7s promedio) es irrelevante en
// una cola de background.
export const PUBLISH_POLL_INTERVAL_MS = 15000;
export const PUBLISH_POLL_MAX_INTENTOS = 8;

@Processor(PUBLISH_QUEUE_NAME, { concurrency: 3 })
export class PublishProcessor extends WorkerHost {
  private readonly logger = new Logger(PublishProcessor.name);
  private pollIntervalMs = PUBLISH_POLL_INTERVAL_MS;
  private pollMaxIntentos = PUBLISH_POLL_MAX_INTENTOS;

  constructor(
    @InjectModel(Destino.name)
    private readonly destinoModel: Model<DestinoDocument>,
    @InjectModel(RenderJob.name)
    private readonly renderJobModel: Model<RenderJobDocument>,
    @InjectModel(Trabajo.name)
    private readonly trabajoModel: Model<TrabajoDocument>,
    @InjectModel(Pagina.name)
    private readonly paginaModel: Model<PaginaDocument>,
    private readonly metaGraphClient: MetaGraphClient,
    private readonly renderEventsGateway: RenderEventsGateway,
    private readonly publicacionesService: PublicacionesService,
  ) {
    super();
  }

  async process(job: Job<PublishJobPayload>): Promise<void> {
    const destino = await this.destinoModel.findById(job.data.destinoId).exec();
    if (!destino) {
      this.logger.error(`Destino ${job.data.destinoId} no encontrado`);
      return;
    }

    const renderJob = await this.renderJobModel.findById(destino.render_id).exec();
    const trabajo = renderJob
      ? await this.trabajoModel.findById(renderJob.trabajo_id).exec()
      : null;
    const pagina = await this.paginaModel.findById(destino.pagina_id).exec();

    if (!renderJob || !trabajo || !pagina) {
      destino.estado = 'error';
      destino.error_message = 'No se encontró el render, trabajo o página asociados.';
      destino.intentos += 1;
      await destino.save();
      this.emitirCambio(destino, trabajo ?? undefined);
      return;
    }

    destino.estado = 'publicando';
    await destino.save();
    this.emitirCambio(destino, trabajo);

    const mensaje = `${destino.caption}\n\n${destino.hashtags
      .map((hashtag) => (hashtag.startsWith('#') ? hashtag : `#${hashtag}`))
      .join(' ')}`;

    try {
      if (destino.plataforma === 'facebook') {
        await this.publicarFacebook(destino, renderJob, trabajo, pagina, mensaje);
      } else {
        await this.publicarInstagram(destino, renderJob, pagina, mensaje);
      }
    } catch (error) {
      destino.intentos += 1;
      destino.error_message =
        error instanceof MetaGraphClientError && esLimitePublicacionInstagram(error)
          ? 'Se alcanzó el límite de Instagram de 100 publicaciones por API en 24 horas para esta página. Usá "Reintentar" más tarde, cuando la ventana se libere.'
          : error instanceof MetaGraphClientError && esLimiteAppAlcanzado(error)
            ? 'Meta limitó temporalmente las llamadas de la aplicación (límite por hora). No es un error de la página ni del contenido — esperá ~1 hora y usá "Reintentar".'
            : error instanceof MetaGraphClientError
              ? error.message
              : 'No se pudo publicar por un error interno.';

      const transitorio = error instanceof MetaGraphClientError && esErrorTransitorio(error);
      const attemptsMaximos = job.opts?.attempts ?? 1;
      const quedanReintentos = job.attemptsMade + 1 < attemptsMaximos;

      if (transitorio && quedanReintentos) {
        await destino.save();
        this.emitirCambio(destino, trabajo);
        throw error;
      }

      destino.estado = 'error';
      await destino.save();
      this.emitirCambio(destino, trabajo);
      return;
    }

    await destino.save();
    this.emitirCambio(destino, trabajo);
  }

  private async publicarFacebook(
    destino: DestinoDocument,
    renderJob: RenderJobDocument,
    trabajo: TrabajoDocument,
    pagina: PaginaDocument,
    mensaje: string,
  ): Promise<void> {
    const pageToken = await this.metaGraphClient.obtenerTokenDePagina(
      pagina.fb_page_id,
    );
    const absolutePath = this.rutaAbsoluta(renderJob.output_path as string);

    const resultado =
      destino.tipo_publicacion === 'reel'
        ? await this.publicarReelFacebook(
            pagina.fb_page_id,
            pageToken,
            absolutePath,
            mensaje,
          )
        : trabajo.tipo === 'video'
          ? await this.metaGraphClient.publicarVideoFacebook(
              pagina.fb_page_id,
              pageToken,
              absolutePath,
              mensaje,
            )
          : await this.metaGraphClient.publicarImagenFacebook(
              pagina.fb_page_id,
              pageToken,
              absolutePath,
              mensaje,
            );

    destino.estado = 'publicado';
    destino.external_post_id = resultado.postId;
    destino.post_url = construirUrlFacebook(
      resultado.postId,
      pagina.fb_page_id,
      destino.tipo_publicacion,
      trabajo.tipo,
    );
  }

  private async publicarReelFacebook(
    fbPageId: string,
    pageToken: string,
    filePath: string,
    mensaje: string,
  ): Promise<{ postId: string }> {
    const { videoId, uploadUrl } = await this.metaGraphClient.iniciarReelFacebook(
      fbPageId,
      pageToken,
    );
    await this.metaGraphClient.subirArchivoReelFacebook(uploadUrl, pageToken, filePath);
    return this.metaGraphClient.finalizarReelFacebook(fbPageId, videoId, pageToken, mensaje);
  }

  private async publicarInstagram(
    destino: DestinoDocument,
    renderJob: RenderJobDocument,
    pagina: PaginaDocument,
    mensaje: string,
  ): Promise<void> {
    // ig_business_id es opcional en el schema (una página puede publicar
    // solo en Facebook) — prepararDestinos solo crea un Destino
    // 'instagram' cuando la página sí lo tiene, así que esto nunca
    // debería dispararse en producción. Sigue siendo la única garantía en
    // tiempo de ejecución de que el valor no es undefined antes de
    // pasarlo a la Graph API.
    if (!pagina.ig_business_id) {
      throw new MetaGraphClientError(
        `La página "${pagina.nombre}" no tiene Instagram configurado (ig_business_id)`,
        400,
      );
    }

    const pageToken = await this.metaGraphClient.obtenerTokenDePagina(
      pagina.fb_page_id,
    );
    const mediaUrl = this.publicacionesService.construirUrlPublica(
      renderJob.id as string,
    );
    const tipo: 'video' | 'imagen' =
      /\.(mp4|mov)$/i.test(renderJob.output_path as string) ? 'video' : 'imagen';

    const { containerId } = await this.metaGraphClient.crearContenedorInstagram(
      pagina.ig_business_id,
      pageToken,
      mediaUrl,
      mensaje,
      tipo,
      destino.tipo_publicacion,
    );

    let intentos = 0;
    let listo = false;
    while (intentos < this.pollMaxIntentos) {
      const { status } = await this.metaGraphClient.consultarEstadoContenedor(
        containerId,
        pageToken,
      );
      if (status === 'FINISHED' || status === 'PUBLISHED') {
        listo = true;
        break;
      }
      if (status === 'ERROR' || status === 'EXPIRED') {
        throw new MetaGraphClientError(
          `El contenedor de Instagram terminó en estado ${status}`,
          502,
        );
      }
      intentos += 1;
      await this.esperar(this.pollIntervalMs);
    }

    if (!listo) {
      throw new MetaGraphClientError(
        'Tiempo de espera agotado procesando el contenedor de Instagram',
        504,
      );
    }

    const resultado = await this.metaGraphClient.publicarContenedorInstagram(
      pagina.ig_business_id,
      pageToken,
      containerId,
    );

    destino.estado = 'publicado';
    destino.external_post_id = resultado.postId;
    // Best-effort: la publicación ya tuvo éxito en este punto, un fallo acá
    // no debe tumbar todo el intento ni marcar el destino como error — el
    // usuario se queda sin link para "ver publicación" pero la publicación
    // real en Instagram quedó hecha igual.
    try {
      destino.post_url = await this.metaGraphClient.obtenerPermalinkInstagram(
        resultado.postId,
        pageToken,
      );
    } catch (error) {
      this.logger.warn(
        `Publicado en Instagram pero no se pudo obtener el permalink para ${resultado.postId}: ${(error as Error).message}`,
      );
    }
  }

  private esperar(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private rutaAbsoluta(outputPath: string): string {
    const root = process.env.RENDER_SERVICE_ROOT ?? '';
    return join(root, outputPath);
  }

  private emitirCambio(destino: DestinoDocument, trabajo?: TrabajoDocument): void {
    void this.renderEventsGateway.emitirCambioPublicacion({
      trabajoId: trabajo ? trabajo.id : '',
      destinoId: destino.id as string,
      renderId: destino.render_id.toString(),
      paginaId: destino.pagina_id.toString(),
      plataforma: destino.plataforma,
      estado: destino.estado,
      usuarioId: trabajo?.usuario_id.toString(),
      externalPostId: destino.external_post_id,
      postUrl: destino.post_url,
      errorMessage: destino.error_message,
    });
  }
}
