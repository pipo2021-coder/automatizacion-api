import { Processor, WorkerHost } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Job } from 'bullmq';
import { Model, Types } from 'mongoose';
import { RenderEventsGateway } from '../events/render-events.gateway';
import { Pagina, PaginaDocument } from '../paginas/pagina.schema';
import { resolverSitioWordpress } from '../paginas/wordpress-credenciales.util';
import {
  NotaPrensa,
  NotaPrensaDocument,
} from '../notas-prensa/nota-prensa.schema';
import {
  DestinoWordpress,
  DestinoWordpressDocument,
} from '../notas-prensa/destino-wordpress.schema';
import { WordpressClient, WordpressClientError, esErrorTransitorio } from './wordpress-client';
import {
  WORDPRESS_PUBLISH_QUEUE_NAME,
  WordpressPublishJobPayload,
} from './wordpress-publish-queue.service';
import { NoticiasIaService } from '../noticias/noticias-ia.service';
import { escaparHtml } from '../notas-prensa/bloques/bloques-a-html';

@Processor(WORDPRESS_PUBLISH_QUEUE_NAME, { concurrency: 3 })
export class WordpressPublishProcessor extends WorkerHost {
  private readonly logger = new Logger(WordpressPublishProcessor.name);

  constructor(
    @InjectModel(DestinoWordpress.name)
    private readonly destinoWordpressModel: Model<DestinoWordpressDocument>,
    @InjectModel(NotaPrensa.name)
    private readonly notaPrensaModel: Model<NotaPrensaDocument>,
    @InjectModel(Pagina.name)
    private readonly paginaModel: Model<PaginaDocument>,
    private readonly wordpressClient: WordpressClient,
    private readonly renderEventsGateway: RenderEventsGateway,
    private readonly configService: ConfigService,
    private readonly noticiasIaService: NoticiasIaService,
  ) {
    super();
  }

  async process(job: Job<WordpressPublishJobPayload>): Promise<void> {
    const destino = await this.destinoWordpressModel
      .findById(job.data.destinoWordpressId)
      .exec();
    if (!destino) {
      this.logger.error(`DestinoWordpress ${job.data.destinoWordpressId} no encontrado`);
      return;
    }

    // Un destino despublicado a mano nunca se re-publica desde un job viejo de
    // la cola (p.ej. el re-enqueue masivo de actualizar() encolado ANTES del
    // despublicar). El camino legítimo de republicación es reintentar, que lo
    // pone en 'pendiente' antes de encolar.
    if (destino.estado === 'despublicado') {
      return;
    }

    const nota = await this.notaPrensaModel.findById(destino.nota_id).exec();
    const pagina = await this.paginaModel.findById(destino.pagina_id).exec();

    if (!nota || !pagina) {
      destino.estado = 'error';
      destino.error_message = 'No se encontró la nota o la página asociada.';
      destino.intentos += 1;
      await destino.save();
      this.emitirCambio(destino);
      return;
    }

    const imagenPath =
      destino.imagen_path ?? nota.imagenes_paths?.[0] ?? nota.imagen_path;
    if (!imagenPath) {
      destino.estado = 'error';
      destino.error_message = 'La nota no tiene ninguna imagen asignada.';
      destino.intentos += 1;
      await destino.save();
      this.emitirCambio(destino, nota.usuario_id.toString());
      await this.actualizarEstadoGeneralSiCompleto(nota._id as Types.ObjectId);
      return;
    }

    destino.estado = 'publicando';
    await destino.save();
    this.emitirCambio(destino, nota.usuario_id.toString());

    if (nota.reescribir_ia && !destino.titulo_ia) {
      try {
        const propia = await this.noticiasIaService.redactarParaPagina(
          nota.titulo,
          nota.cuerpo,
          {
            nombre: pagina.nombre,
            linea_editorial: pagina.linea_editorial,
            publico: pagina.publico,
          },
        );
        destino.titulo_ia = propia.titulo;
        destino.extracto_ia = propia.bajada || undefined;
        destino.extracto_ia_html = propia.bajadaHtml || undefined;
        destino.cuerpo_ia = propia.cuerpo;
        destino.cuerpo_ia_html = propia.cuerpoHtml || undefined;
        // Guardado ANTES de publicar: si WordPress falla, el reintento reusa
        // esta redacción en vez de re-pagar la llamada a OpenAI.
        await destino.save();
      } catch (error: any) {
        this.logger.warn(
          `Redacción IA para "${pagina.nombre}" falló, se publica el texto base: ${error?.message ?? error}`,
        );
      }
    }

    try {
      const clave = this.configService.get<string>('WORDPRESS_CREDENTIALS_ENCRYPTION_KEY') ?? '';
      const sitio = resolverSitioWordpress(pagina, clave);

      const mediaId = await this.wordpressClient.subirMedia(sitio, imagenPath);
      const categoriaId = await this.wordpressClient.resolverCategoriaId(
        sitio,
        nota.categoria_slug,
      );
      // Prioridad explícita: si la IA redactó una versión PARA ESTA PÁGINA, esa
      // gana entera (su HTML si lo tiene, o sus <p> escapados si no). Recién si
      // no hay versión propia se mira lo de la nota. Mezclar el HTML de la nota
      // con el texto del destino publicaría el formato de otro texto.
      const content = destino.cuerpo_ia
        ? destino.cuerpo_ia_html ?? this.armarContenido(destino.cuerpo_ia)
        : nota.cuerpo_html ?? this.armarContenido(nota.cuerpo);

      const excerpt = destino.extracto_ia
        ? destino.extracto_ia_html ?? escaparHtml(destino.extracto_ia)
        : nota.extracto_html ?? (nota.extracto ? escaparHtml(nota.extracto) : undefined);

      const datosPost = {
        // El título nunca lleva formato: negrita en el <title> de WordPress
        // ensucia SEO y feeds.
        // Acá va `??` y no un test de verdad como en el cuerpo, a propósito: un
        // titular vacío no existe (`redactarParaPagina` lanza antes), mientras
        // que caer al cuerpo de la nota sí es mejor que publicar un post vacío.
        title: escaparHtml(destino.titulo_ia ?? nota.titulo),
        content,
        featuredMedia: mediaId,
        categoryId: categoriaId,
        excerpt,
      };

      const resultado = destino.wp_post_id
        ? await this.wordpressClient.actualizarPost(sitio, destino.wp_post_id, datosPost)
        : await this.wordpressClient.crearPost(sitio, datosPost);

      destino.wp_post_id = resultado.id;
      destino.wp_post_url = resultado.link;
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

      if (transitorio && quedanReintentos) {
        await destino.save();
        this.emitirCambio(destino, nota.usuario_id.toString());
        throw error;
      }

      destino.estado = 'error';
      await destino.save();
      this.emitirCambio(destino, nota.usuario_id.toString());
      await this.actualizarEstadoGeneralSiCompleto(nota._id as Types.ObjectId);
      return;
    }

    await destino.save();
    this.emitirCambio(destino, nota.usuario_id.toString());
    await this.actualizarEstadoGeneralSiCompleto(nota._id as Types.ObjectId);
  }

  private armarContenido(cuerpo: string): string {
    return cuerpo
      .split(/\n\s*\n/)
      .map((parrafo) => parrafo.trim())
      .filter((parrafo) => parrafo.length > 0)
      .map((parrafo) => `<p>${escaparHtml(parrafo)}</p>`)
      .join('');
  }

  private async actualizarEstadoGeneralSiCompleto(notaId: Types.ObjectId): Promise<void> {
    // 'programado' también está en vuelo: sin él, una nota con la mitad de
    // sus destinos esperando su hora quedaría 'completo' al publicarse el
    // primero.
    const pendientes = await this.destinoWordpressModel
      .countDocuments({ nota_id: notaId, estado: { $in: ['pendiente', 'publicando', 'programado'] } })
      .exec();
    if (pendientes === 0) {
      await this.notaPrensaModel
        .updateOne({ _id: notaId }, { estado_general: 'completo' })
        .exec();
    }
  }

  private emitirCambio(destino: DestinoWordpressDocument, usuarioId?: string): void {
    this.renderEventsGateway.emitirCambioNotaWordpress({
      notaId: destino.nota_id.toString(),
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
