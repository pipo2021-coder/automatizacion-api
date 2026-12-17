import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Job } from 'bullmq';
import { Model, Types } from 'mongoose';
import { RenderEventsGateway } from '../events/render-events.gateway';
import { Pagina, PaginaDocument } from '../paginas/pagina.schema';
import { resolverSitioWordpress } from '../paginas/wordpress-credenciales.util';
import {
  WordpressClient,
  WordpressClientError,
  esErrorTransitorio,
} from '../wordpress-publish/wordpress-client';
import { Columna, ColumnaDocument } from '../opinion/columna.schema';
import { Columnista, ColumnistaDocument } from '../opinion/columnista.schema';
import { DestinoColumna, DestinoColumnaDocument } from '../opinion/destino-columna.schema';
import {
  ColumnistaSyncService,
  POST_TYPE_OPINION,
  TAXONOMIA_COLUMNISTA,
} from '../opinion/columnista-sync.service';
import {
  OPINION_PUBLISH_QUEUE_NAME,
  OpinionPublishJobPayload,
} from './opinion-publish-queue.service';

@Processor(OPINION_PUBLISH_QUEUE_NAME, { concurrency: 3 })
export class OpinionPublishProcessor extends WorkerHost {
  private readonly logger = new Logger(OpinionPublishProcessor.name);

  constructor(
    @InjectModel(DestinoColumna.name)
    private readonly destinoColumnaModel: Model<DestinoColumnaDocument>,
    @InjectModel(Columna.name)
    private readonly columnaModel: Model<ColumnaDocument>,
    @InjectModel(Columnista.name)
    private readonly columnistaModel: Model<ColumnistaDocument>,
    @InjectModel(Pagina.name)
    private readonly paginaModel: Model<PaginaDocument>,
    private readonly wordpressClient: WordpressClient,
    private readonly columnistaSyncService: ColumnistaSyncService,
    private readonly renderEventsGateway: RenderEventsGateway,
    private readonly configService: ConfigService,
  ) {
    super();
  }

  async process(job: Job<OpinionPublishJobPayload>): Promise<void> {
    const destino = await this.destinoColumnaModel.findById(job.data.destinoColumnaId).exec();
    if (!destino) {
      this.logger.error(`DestinoColumna ${job.data.destinoColumnaId} no encontrado`);
      return;
    }

    // Un destino despublicado a mano nunca se re-publica desde un job viejo de
    // la cola (p.ej. el re-enqueue de actualizar() encolado ANTES del
    // despublicar). El camino legítimo es reintentar, que lo deja 'pendiente'.
    if (destino.estado === 'despublicado') {
      return;
    }

    const columna = await this.columnaModel.findById(destino.columna_id).exec();
    const pagina = await this.paginaModel.findById(destino.pagina_id).exec();

    if (!columna || !pagina) {
      // Si la columna existe y lo que falta es la página, sus datos SÍ están:
      // pasarlos es lo que deja marcar la columna como completa y mandar el
      // evento a la sala del usuario. Sin esto, un destino cuya página fue
      // borrada deja la columna en 'procesando' para siempre — reintentar
      // vuelve a caer acá y se queda igual de trabada.
      await this.marcarError(
        destino,
        'No se encontró la columna o la página asociada.',
        columna?.usuario_id.toString(),
        columna?._id as Types.ObjectId | undefined,
      );
      return;
    }

    const usuarioId = columna.usuario_id.toString();

    destino.estado = 'publicando';
    await destino.save();
    this.emitirCambio(destino, usuarioId);

    try {
      const clave =
        this.configService.get<string>('WORDPRESS_CREDENTIALS_ENCRYPTION_KEY') ?? '';
      const sitio = resolverSitioWordpress(pagina, clave);

      // WordPress acepta un `opinion` SIN columnista y devuelve 201: ese
      // artículo se publica sin firma, sin error ni advertencia. Es la segunda
      // barrera (la primera está en el DTO al crear la columna).
      const columnista = await this.columnistaModel.findById(columna.columnista_id).exec();
      if (!columnista) {
        await this.marcarError(
          destino,
          'La columna no tiene un columnista válido: no se publica sin firma.',
          usuarioId,
          columna._id as Types.ObjectId,
        );
        return;
      }

      const resuelto = await this.columnistaSyncService.resolverEnSitio(
        sitio,
        columnista,
        destino.pagina_id,
      );

      const datos = {
        title: columna.titulo,
        content: columna.cuerpo_html,
        excerpt: columna.extracto,
        // La foto del columnista en ESE sitio; omitida si no tiene.
        featuredMedia: resuelto.mediaId,
        taxonomias: { [TAXONOMIA_COLUMNISTA]: [resuelto.termId] },
      };

      const resultado = destino.wp_post_id
        ? await this.wordpressClient.actualizarPostDeTipo(
            sitio,
            POST_TYPE_OPINION,
            destino.wp_post_id,
            datos,
          )
        : await this.wordpressClient.crearPostDeTipo(sitio, POST_TYPE_OPINION, datos);

      destino.wp_post_id = resultado.id;
      destino.wp_post_url = resultado.link;
      destino.error_message = undefined;
      destino.estado = 'publicado';
    } catch (error) {
      destino.intentos += 1;
      destino.error_message =
        error instanceof WordpressClientError
          ? error.message
          : 'No se pudo publicar por un error interno.';

      const transitorio = error instanceof WordpressClientError && esErrorTransitorio(error);
      const attemptsMaximos = job.opts?.attempts ?? 1;
      const quedanReintentos = job.attemptsMade + 1 < attemptsMaximos;

      // Relanzar es lo que activa el backoff de BullMQ. Un permanente (token
      // inválido, permisos) se marca directo: reintentarlo solo quema intentos.
      if (transitorio && quedanReintentos) {
        await destino.save();
        this.emitirCambio(destino, usuarioId);
        throw error;
      }

      destino.estado = 'error';
      await destino.save();
      this.emitirCambio(destino, usuarioId);
      await this.completarSiNoQuedanEnVuelo(columna._id as Types.ObjectId);
      return;
    }

    await destino.save();
    this.emitirCambio(destino, usuarioId);
    await this.completarSiNoQuedanEnVuelo(columna._id as Types.ObjectId);
  }

  private async marcarError(
    destino: DestinoColumnaDocument,
    mensaje: string,
    usuarioId?: string,
    columnaId?: Types.ObjectId,
  ): Promise<void> {
    destino.estado = 'error';
    destino.error_message = mensaje;
    destino.intentos += 1;
    await destino.save();
    this.emitirCambio(destino, usuarioId);
    if (columnaId) {
      await this.completarSiNoQuedanEnVuelo(columnaId);
    }
  }

  private async completarSiNoQuedanEnVuelo(columnaId: Types.ObjectId): Promise<void> {
    // 'programado' también está en vuelo: sin él, una columna con la mitad de
    // sus destinos esperando su hora quedaría 'completo' al publicarse el
    // primero.
    const enVuelo = await this.destinoColumnaModel
      .countDocuments({ columna_id: columnaId, estado: { $in: ['pendiente', 'publicando', 'programado'] } })
      .exec();
    if (enVuelo === 0) {
      await this.columnaModel
        .updateOne({ _id: columnaId }, { estado_general: 'completo' })
        .exec();
    }
  }

  private emitirCambio(destino: DestinoColumnaDocument, usuarioId?: string): void {
    this.renderEventsGateway.emitirCambioColumna({
      columnaId: destino.columna_id.toString(),
      destinoId: destino.id,
      paginaId: destino.pagina_id.toString(),
      estado: destino.estado,
      usuarioId,
      wpPostId: destino.wp_post_id,
      wpPostUrl: destino.wp_post_url,
      errorMessage: destino.error_message,
    });
  }
}
