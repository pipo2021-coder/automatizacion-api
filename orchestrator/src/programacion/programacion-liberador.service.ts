import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Model, Types } from 'mongoose';
import { RenderEventsGateway } from '../events/render-events.gateway';
import { Columna, ColumnaDocument } from '../opinion/columna.schema';
import { DestinoColumna, DestinoColumnaDocument } from '../opinion/destino-columna.schema';
import { OpinionPublishQueueService } from '../opinion-publish/opinion-publish-queue.service';
import {
  DestinoWordpress,
  DestinoWordpressDocument,
} from '../notas-prensa/destino-wordpress.schema';
import { NotaPrensa, NotaPrensaDocument } from '../notas-prensa/nota-prensa.schema';
import { Destino, DestinoDocument } from '../publicaciones/destino.schema';
import { PublishQueueService } from '../publish-queue/publish-queue.service';
import { RenderJob, RenderJobDocument } from '../trabajos/render-job.schema';
import { Trabajo, TrabajoDocument } from '../trabajos/trabajo.schema';
import { WordpressPublishQueueService } from '../wordpress-publish/wordpress-publish-queue.service';
import { devolverAProgramado, reclamarVencido } from './destinos-programables';
import { espaciadoMinimoMs } from './ventana-http';

const MAX_POR_TICK = 50;
const UMBRAL_ESCALONADO_MS = 60_000;
const UMBRAL_AVISO_MS = 10 * 60_000;

interface DestinoLiberado {
  _id: Types.ObjectId;
  id: string;
  programado_para?: Date;
}

interface FuenteProgramada {
  nombre: string;
  // Los tres modelos de destino tienen tipos distintos; acá solo importan los
  // campos de DestinoLiberado. Sin tipar a propósito, no es un contrato público.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  model: Model<any>;
  encolar(id: string, delayMs: number): Promise<void>;
  emitir(destino: DestinoLiberado): Promise<void>;
}

// Suelta a su cola de siempre los destinos programados cuya hora ya llegó. La
// programación vive en Mongo, no en Redis: si el server estuvo caído, lo
// vencido sale igual al volver — escalonado, para no disparar 49 páginas
// juntas (ver repartir-en-ventana.ts y §6 del CLAUDE.md).
@Injectable()
export class ProgramacionLiberadorService {
  private readonly logger = new Logger(ProgramacionLiberadorService.name);
  private corriendo = false;
  private readonly fuentes: FuenteProgramada[];
  // Próximo instante libre del escalonado, por colección, y PERSISTE entre
  // ticks: tras una caída con más de MAX_POR_TICK atrasados, reiniciar la
  // racha en 0 en cada tick soltaría dos rachas superpuestas (doble ritmo,
  // el patrón de spam que el escalonado existe para evitar — §6 CLAUDE.md).
  private readonly proximoSlotMs = new Map<string, number>();

  constructor(
    @InjectModel(Destino.name) destinoModel: Model<DestinoDocument>,
    @InjectModel(DestinoWordpress.name) destinoWordpressModel: Model<DestinoWordpressDocument>,
    @InjectModel(DestinoColumna.name) destinoColumnaModel: Model<DestinoColumnaDocument>,
    @InjectModel(RenderJob.name) private readonly renderJobModel: Model<RenderJobDocument>,
    @InjectModel(Trabajo.name) private readonly trabajoModel: Model<TrabajoDocument>,
    @InjectModel(NotaPrensa.name) private readonly notaPrensaModel: Model<NotaPrensaDocument>,
    @InjectModel(Columna.name) private readonly columnaModel: Model<ColumnaDocument>,
    publishQueue: PublishQueueService,
    wordpressQueue: WordpressPublishQueueService,
    opinionQueue: OpinionPublishQueueService,
    private readonly gateway: RenderEventsGateway,
    private readonly configService: ConfigService,
  ) {
    this.fuentes = [
      {
        nombre: 'destinos',
        model: destinoModel,
        encolar: (id, delay) => publishQueue.enqueue(id, delay),
        emitir: (d) => this.emitirMeta(d as unknown as DestinoDocument),
      },
      {
        nombre: 'destinos_wordpress',
        model: destinoWordpressModel,
        encolar: (id, delay) => wordpressQueue.enqueue(id, delay),
        emitir: (d) => this.emitirNota(d as unknown as DestinoWordpressDocument),
      },
      {
        nombre: 'destinos_columna',
        model: destinoColumnaModel,
        encolar: (id, delay) => opinionQueue.enqueue(id, delay),
        emitir: (d) => this.emitirColumna(d as unknown as DestinoColumnaDocument),
      },
    ];
  }

  // Wrapper fino sobre el método testeable — patrón noticias-pipeline.service.ts.
  @Cron(CronExpression.EVERY_MINUTE)
  async manejarTick(): Promise<void> {
    if (this.corriendo) return;
    this.corriendo = true;
    try {
      await this.liberarVencidos(new Date());
    } catch (error) {
      this.logger.error(
        `Tick del liberador falló: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.corriendo = false;
    }
  }

  async liberarVencidos(ahora: Date): Promise<number> {
    let total = 0;
    for (const fuente of this.fuentes) {
      total += await this.liberarFuente(fuente, ahora);
    }
    return total;
  }

  private async liberarFuente(fuente: FuenteProgramada, ahora: Date): Promise<number> {
    let liberados = 0;
    const ahoraMs = ahora.getTime();
    for (let i = 0; i < MAX_POR_TICK; i++) {
      const destino = (await reclamarVencido(fuente.model, ahora)) as DestinoLiberado | null;
      if (!destino) break;

      const atrasoMs = ahoraMs - (destino.programado_para?.getTime() ?? ahoraMs);
      // Los que están a tiempo salen sin delay y no tocan el slot.
      const atrasado = atrasoMs > UMBRAL_ESCALONADO_MS;
      const slotMs = atrasado
        ? Math.max(ahoraMs, this.proximoSlotMs.get(fuente.nombre) ?? ahoraMs)
        : ahoraMs;
      const delayMs = atrasado ? slotMs - ahoraMs + this.jitterMs() : 0;

      try {
        await fuente.encolar(destino.id, delayMs);
      } catch (error) {
        await devolverAProgramado(fuente.model, destino._id);
        this.logger.error(
          `No se pudo encolar ${fuente.nombre} ${destino.id}, vuelve a programado: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        // Sin cortar, el findOneAndUpdate siguiente reclamaría el mismo destino.
        break;
      }
      liberados++;
      if (atrasado) {
        this.proximoSlotMs.set(fuente.nombre, slotMs + espaciadoMinimoMs(this.configService));
      }

      if (atrasoMs > UMBRAL_AVISO_MS) {
        this.logger.warn(
          `${fuente.nombre} ${destino.id} liberado con ${Math.round(atrasoMs / 60_000)} min de atraso`,
        );
      }
      try {
        await fuente.emitir(destino);
      } catch (error) {
        this.logger.error(
          `No se pudo emitir el cambio de ${fuente.nombre} ${destino.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    return liberados;
  }

  // Mismo jitter que calcularDelayEscalonado de PublicacionesService.
  private jitterMs(): number {
    return Math.floor(Math.random() * espaciadoMinimoMs(this.configService) * 0.5);
  }

  private async emitirMeta(destino: DestinoDocument): Promise<void> {
    const render = await this.renderJobModel.findById(destino.render_id).exec();
    const trabajo = render ? await this.trabajoModel.findById(render.trabajo_id).exec() : null;
    if (!trabajo) return;
    await this.gateway.emitirCambioPublicacion({
      trabajoId: trabajo.id,
      destinoId: destino.id,
      renderId: destino.render_id.toString(),
      paginaId: destino.pagina_id.toString(),
      plataforma: destino.plataforma,
      estado: destino.estado,
      usuarioId: trabajo.usuario_id.toString(),
      programadoPara: destino.programado_para?.toISOString(),
    });
  }

  private async emitirNota(destino: DestinoWordpressDocument): Promise<void> {
    const nota = await this.notaPrensaModel.findById(destino.nota_id).select('usuario_id').exec();
    this.gateway.emitirCambioNotaWordpress({
      notaId: destino.nota_id.toString(),
      destinoId: destino.id,
      paginaId: destino.pagina_id.toString(),
      estado: destino.estado,
      usuarioId: nota?.usuario_id?.toString(),
      programadoPara: destino.programado_para?.toISOString(),
    });
  }

  private async emitirColumna(destino: DestinoColumnaDocument): Promise<void> {
    const columna = await this.columnaModel
      .findById(destino.columna_id)
      .select('usuario_id')
      .exec();
    this.gateway.emitirCambioColumna({
      columnaId: destino.columna_id.toString(),
      destinoId: destino.id,
      paginaId: destino.pagina_id.toString(),
      estado: destino.estado,
      usuarioId: columna?.usuario_id?.toString(),
      programadoPara: destino.programado_para?.toISOString(),
    });
  }
}
