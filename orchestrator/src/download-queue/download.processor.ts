import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Job } from 'bullmq';
import { Model } from 'mongoose';
import { RenderEventsGateway } from '../events/render-events.gateway';
import { PublicacionesService } from '../publicaciones/publicaciones.service';
import { RenderJob, RenderJobDocument } from '../trabajos/render-job.schema';
import { Trabajo, TrabajoDocument } from '../trabajos/trabajo.schema';
import { TextosQueueService } from '../textos-queue/textos-queue.service';
import {
  DOWNLOAD_QUEUE_NAME,
  DownloadJobPayload,
} from './download-queue.service';
import { YtDlpClient, YtDlpError } from './yt-dlp-client';

// Acotado por red/latencia de la plataforma origen, no por CPU. concurrency 3
// alcanza y evita ráfagas de descargas simultáneas contra TikTok/FB/IG.
@Processor(DOWNLOAD_QUEUE_NAME, { concurrency: 3 })
export class DownloadProcessor extends WorkerHost {
  private readonly logger = new Logger(DownloadProcessor.name);

  constructor(
    @InjectModel(Trabajo.name)
    private readonly trabajoModel: Model<TrabajoDocument>,
    @InjectModel(RenderJob.name)
    private readonly renderJobModel: Model<RenderJobDocument>,
    private readonly ytDlpClient: YtDlpClient,
    private readonly textosQueueService: TextosQueueService,
    private readonly publicacionesService: PublicacionesService,
    private readonly renderEventsGateway: RenderEventsGateway,
  ) {
    super();
  }

  async process(job: Job<DownloadJobPayload>): Promise<void> {
    const trabajo = await this.trabajoModel
      .findById(job.data.trabajoId)
      .exec();
    if (!trabajo) {
      this.logger.error(`Trabajo ${job.data.trabajoId} no encontrado`);
      return;
    }

    let outputPath: string;
    try {
      const resultado = await this.ytDlpClient.descargar(job.data.url);
      outputPath = resultado.outputPath;
    } catch (error) {
      const err = error as YtDlpError;
      const transitorio = err instanceof YtDlpError && err.kind === 'transitorio';
      const attemptsMaximos = job.opts?.attempts ?? 1;
      const quedanReintentos = job.attemptsMade + 1 < attemptsMaximos;

      // Un transitorio que va a reintentarse solo NO pisa el estado con
      // 'error_descarga': la UI mostraba un flash de "error" que 20s después
      // "se arreglaba solo" (confusión real de usuario, 2026-07-30, TikTok
      // intermitente). El estado sigue 'descargando' y el mensaje viaja como
      // aviso; 'error_descarga' recién cuando el fallo es definitivo.
      if (transitorio && quedanReintentos) {
        trabajo.error_mensaje = err.message;
        await trabajo.save();
        void this.emitirCambio(trabajo);
        throw err;
      }

      trabajo.estado_general = 'error_descarga';
      trabajo.error_mensaje = err.message;
      await trabajo.save();
      void this.emitirCambio(trabajo);
      // Solo los transitorios relanzan (bookkeeping de BullMQ del job fallido).
      if (transitorio) {
        throw err;
      }
      return;
    }

    trabajo.input_path = outputPath;
    trabajo.tipo = 'video';
    // No arrastrar el aviso de un reintento previo a un trabajo que se recuperó.
    trabajo.error_mensaje = undefined;

    // La descarga ya tuvo éxito acá: re-lanzar cualquier error de acá en
    // adelante haría que BullMQ reintente el job entero (attempts: 5), lo
    // que dispara una segunda descarga y, en modo 'directo', un segundo
    // insertMany de RenderJobs con _id nuevos — el índice único
    // (render_id, plataforma) de destinos no dedupea eso, así que el
    // video podría terminar publicado 2 veces en Meta. Por eso esta rama
    // atrapa cualquier fallo y NO relanza.
    try {
      if (job.data.modo === 'directo') {
        // 'completo', no 'procesando': en modo directo no se encola ningún
        // render, y `estado_general` solo avanza a 'completo' dentro del
        // processor de render — un trabajo directo marcado 'procesando' se
        // queda ahí para siempre. Ver el mismo fix en
        // TrabajosService.crearDirecto.
        trabajo.estado_general = 'completo';
        await trabajo.save();
        const renders = await this.renderJobModel.insertMany(
          trabajo.paginas_ids.map((paginaId) => ({
            trabajo_id: trabajo._id,
            pagina_id: paginaId,
            estado: 'aceptado',
            output_path: outputPath,
          })),
        );
        const { programacion } = job.data;
        await this.publicacionesService.prepararYPublicarDirecto(
          trabajo,
          renders,
          job.data.captionCompartido ?? '',
          job.data.hashtagsCompartidos ?? [],
          job.data.overridesPorPagina ?? {},
          // Se reparte contra el instante del pedido, no contra ahora: la
          // descarga pudo tardar, y lo que ya pasó sale enseguida (liberador).
          programacion && {
            ventana: {
              inicio: new Date(programacion.inicio),
              fin: new Date(programacion.fin),
            },
            solicitadaEn: new Date(programacion.solicitadaEn),
          },
        );
        void this.emitirCambio(trabajo);
        return;
      }

      // modo linea_grafica
      trabajo.estado_general = 'generando_textos';
      await trabajo.save();
      await this.textosQueueService.enqueue(trabajo.id);
      void this.emitirCambio(trabajo);
    } catch (error) {
      this.logger.error(
        `Fallo la continuación tras descargar el video para el trabajo ${trabajo.id}`,
        error instanceof Error ? error.stack : undefined,
      );
      trabajo.estado_general = 'error_descarga';
      trabajo.error_mensaje =
        'No se pudo continuar el trabajo tras descargar el video.';
      await trabajo.save();
      void this.emitirCambio(trabajo);
    }
  }

  private async emitirCambio(trabajo: TrabajoDocument): Promise<void> {
    await this.renderEventsGateway.emitirCambioEstado({
      trabajoId: trabajo.id,
      renderId: '',
      estado: trabajo.estado_general,
    });
  }
}
