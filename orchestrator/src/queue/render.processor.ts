import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Job } from 'bullmq';
import { Model } from 'mongoose';
import { RenderEventsGateway } from '../events/render-events.gateway';
import { RenderJob, RenderJobDocument } from '../trabajos/render-job.schema';
import { Trabajo, TrabajoDocument } from '../trabajos/trabajo.schema';
import { RenderClient, RenderClientError } from './render-client';
import { RENDER_QUEUE_NAME, RenderJobPayload } from './render-queue.service';

// Benchmark real contra render-service con GPU (NVENC) el 2026-07-10: el
// throughput escala de 1 a 6 concurrentes y se estanca a partir de ahí
// (9 y 12 no mejoran el promedio por render, GPU casi ociosa — el cuello
// de botella es CPU: filtergraph + rasterizado de SVG + decode, no el
// encode). 6 es el punto real donde se estanca, no un número arbitrario —
// pero ese benchmark asume el encode acelerado por GPU de producción. Sin
// GPU (dev local, libx264 por software con auto-threading) 6 procesos
// concurrentes sobre-suscriben los cores reales y cada render se vuelve
// más lento, no más rápido. RENDER_CONCURRENCY permite bajarlo por entorno
// sin tocar el default de producción.
const RENDER_CONCURRENCY = Number(process.env.RENDER_CONCURRENCY) || 6;

@Processor(RENDER_QUEUE_NAME, { concurrency: RENDER_CONCURRENCY })
export class RenderProcessor extends WorkerHost {
  private readonly logger = new Logger(RenderProcessor.name);

  constructor(
    @InjectModel(RenderJob.name)
    private readonly renderJobModel: Model<RenderJobDocument>,
    @InjectModel(Trabajo.name)
    private readonly trabajoModel: Model<TrabajoDocument>,
    private readonly renderClient: RenderClient,
    private readonly renderEventsGateway: RenderEventsGateway,
  ) {
    super();
  }

  async process(job: Job<RenderJobPayload>): Promise<void> {
    const renderJob = await this.renderJobModel
      .findById(job.data.renderId)
      .exec();
    if (!renderJob) {
      this.logger.error(`RenderJob ${job.data.renderId} no encontrado`);
      return;
    }

    renderJob.estado = 'renderizando';
    renderJob.render_started_at = new Date();
    await renderJob.save();
    this.emitirCambio(renderJob);

    const trabajo = await this.trabajoModel
      .findById(renderJob.trabajo_id)
      .exec();
    if (!trabajo) {
      renderJob.estado = 'error';
      renderJob.error_message = `Trabajo ${renderJob.trabajo_id.toString()} no encontrado`;
      await renderJob.save();
      this.emitirCambio(renderJob);
      return;
    }

    const isImage = trabajo.tipo === 'imagen';

    try {
      const result = await this.renderClient.render({
        videoPath: isImage ? undefined : trabajo.input_path,
        imagePath: isImage ? trabajo.input_path : undefined,
        pageId: renderJob.pagina_id.toString(),
        text: renderJob.titulo ?? trabajo.contexto,
        subtitle: renderJob.subtitulo,
        categoria: trabajo.categoria,
        modoRender: trabajo.modo_render,
      });

      renderJob.estado = 'listo';
      renderJob.output_path = result.outputPath;
    } catch (error) {
      renderJob.estado = 'error';
      renderJob.error_message =
        error instanceof RenderClientError && error.statusCode < 500
          ? error.message
          : 'No se pudo generar el render por un error interno.';
    }

    await renderJob.save();
    this.emitirCambio(renderJob);
    await this.actualizarEstadoGeneral(trabajo.id);
  }

  private emitirCambio(renderJob: RenderJobDocument): void {
    void this.renderEventsGateway.emitirCambioEstado({
      trabajoId: renderJob.trabajo_id.toString(),
      renderId: renderJob.id,
      estado: renderJob.estado,
    });
  }

  private async actualizarEstadoGeneral(trabajoId: string): Promise<void> {
    const pendientes = await this.renderJobModel
      .countDocuments({
        trabajo_id: trabajoId,
        estado: { $in: ['pendiente', 'renderizando'] },
      })
      .exec();

    if (pendientes === 0) {
      await this.trabajoModel
        .findByIdAndUpdate(trabajoId, { estado_general: 'completo' })
        .exec();
    }
  }
}
