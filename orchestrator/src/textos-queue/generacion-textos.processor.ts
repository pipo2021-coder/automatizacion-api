import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Job } from 'bullmq';
import { Model } from 'mongoose';
import { RenderEventsGateway } from '../events/render-events.gateway';
import { Pagina, PaginaDocument } from '../paginas/pagina.schema';
import { RenderQueueService } from '../queue/render-queue.service';
import { RenderJob, RenderJobDocument } from '../trabajos/render-job.schema';
import { Trabajo, TrabajoDocument } from '../trabajos/trabajo.schema';
import { PaginaParaGenerar, TextosIaService } from '../textos-ia/textos-ia.service';
import { TEXTOS_QUEUE_NAME, TextosJobPayload } from './textos-queue.service';

// Acotado por el rate limit de OpenAI, no por CPU — a diferencia de RenderProcessor
// (concurrency 6, CPU-bound) o PublishProcessor (concurrency 3, acotado por Meta).
@Processor(TEXTOS_QUEUE_NAME, { concurrency: 3 })
export class GeneracionTextosProcessor extends WorkerHost {
  private readonly logger = new Logger(GeneracionTextosProcessor.name);

  constructor(
    @InjectModel(Trabajo.name)
    private readonly trabajoModel: Model<TrabajoDocument>,
    @InjectModel(Pagina.name)
    private readonly paginaModel: Model<PaginaDocument>,
    @InjectModel(RenderJob.name)
    private readonly renderJobModel: Model<RenderJobDocument>,
    private readonly textosIaService: TextosIaService,
    private readonly renderQueueService: RenderQueueService,
    private readonly renderEventsGateway: RenderEventsGateway,
  ) {
    super();
  }

  async process(job: Job<TextosJobPayload>): Promise<void> {
    const trabajo = await this.trabajoModel.findById(job.data.trabajoId).exec();
    if (!trabajo) {
      this.logger.error(`Trabajo ${job.data.trabajoId} no encontrado`);
      return;
    }

    const paginas = await this.paginaModel
      .find({ _id: { $in: trabajo.paginas_ids } })
      .exec();
    const paginasParaGenerar: PaginaParaGenerar[] = paginas.map((pagina) => ({
      paginaId: pagina._id.toString(),
      nombre: pagina.nombre,
      linea_editorial: pagina.linea_editorial,
      publico: pagina.publico,
      region: pagina.region,
      plataformas: pagina.ig_business_id ? ['facebook', 'instagram'] : ['facebook'],
    }));

    try {
      const resultado = await this.textosIaService.generar(
        trabajo.contexto,
        paginasParaGenerar,
        trabajo.tono,
      );
      if (resultado.faltantes.length > 0) {
        this.logger.warn(
          `Trabajo ${trabajo.id}: ${resultado.faltantes.length} combinación(es) página+red sin texto generado, quedan fuera del trabajo: ${JSON.stringify(resultado.faltantes)}`,
        );
      }

      const paginasPorId = new Map(
        paginas.map((pagina) => [pagina._id.toString(), pagina]),
      );
      const renders = await this.renderJobModel.insertMany(
        resultado.generados.map((texto) => ({
          trabajo_id: trabajo._id,
          pagina_id: paginasPorId.get(texto.paginaId)!._id,
          plataforma: texto.plataforma,
          titulo: texto.titulo,
          subtitulo: texto.subtitulo,
          estado: 'pendiente',
        })),
      );

      for (const render of renders) {
        await this.renderQueueService.enqueue(render.id);
      }

      if (resultado.categoria) {
        trabajo.categoria = resultado.categoria;
      }

      trabajo.estado_general = 'procesando';
      await trabajo.save();
      void this.emitirCambio(trabajo);
    } catch (error) {
      trabajo.estado_general = 'error_generando_textos';
      trabajo.error_mensaje = (error as Error).message;
      await trabajo.save();
      void this.emitirCambio(trabajo);
    }
  }

  private async emitirCambio(trabajo: TrabajoDocument): Promise<void> {
    // Reusa emitirCambioEstado (ya dispara el recálculo de progresoTrabajo) con un
    // RenderEstadoCambio "vacío" — no hay un renderId real en juego todavía en la
    // transición generando_textos → procesando/error, así que se manda un valor
    // sentinel; el campo renderId de este evento en particular no se usa río abajo
    // para esta transición, solo dispara el recálculo de progreso vía trabajoId.
    await this.renderEventsGateway.emitirCambioEstado({
      trabajoId: trabajo.id,
      renderId: '',
      estado: trabajo.estado_general,
    });
  }
}
