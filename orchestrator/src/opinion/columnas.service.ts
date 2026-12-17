import { randomUUID } from 'node:crypto';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  ListadoPaginado,
  LISTADO_LIMIT_DEFAULT,
  LISTADO_LIMIT_MAX,
  PaginacionOpciones,
} from '../common/paginacion.util';
import { RenderEventsGateway } from '../events/render-events.gateway';
import { Pagina, PaginaDocument } from '../paginas/pagina.schema';
import { resolverSitioWordpress } from '../paginas/wordpress-credenciales.util';
import {
  asignarHorarios,
  cancelarProgramados,
  reclamarProgramado,
} from '../programacion/destinos-programables';
import { VentanaEntrada } from '../programacion/repartir-en-ventana';
import { repartirOBadRequest } from '../programacion/ventana-http';
import { WordpressClient, WordpressClientError } from '../wordpress-publish/wordpress-client';
import { OpinionPublishQueueService } from '../opinion-publish/opinion-publish-queue.service';
import { POST_TYPE_OPINION } from './columnista-sync.service';
import { Columna, ColumnaDocument } from './columna.schema';
import { Columnista, ColumnistaDocument } from './columnista.schema';
import { DestinoColumna, DestinoColumnaDocument } from './destino-columna.schema';
import { aTextoLlano, htmlATextoPlano, sanitizarCuerpoColumna } from './html/sanitizar-html';

export interface CrearColumnaDatos {
  usuarioId: string;
  columnistaId: string;
  titulo: string;
  cuerpoHtml: string;
  paginasIds: string[];
  extracto?: string;
  // Presente = los destinos nacen 'programado' y los suelta el liberador.
  ventana?: VentanaEntrada;
}

export interface DestinosResumenColumna {
  programado: number;
  pendiente: number;
  publicando: number;
  publicado: number;
  error: number;
  despublicado: number;
}

export interface ColumnaListadoItem {
  _id: Types.ObjectId;
  titulo: string;
  columnista_id: Types.ObjectId;
  paginas_ids: Types.ObjectId[];
  estado_general: string;
  createdAt?: Date;
  destinos_resumen: DestinosResumenColumna;
}

// Cuántos medios se borran a la vez. 22 de una sola vez es una ráfaga contra
// toda la red de sitios; de a uno, el total es la suma de todos.
const BORRADOS_EN_PARALELO = 5;

// WordPress responde 404 `rest_post_invalid_id` cuando el post ya no existe.
// Para un borrado eso es el objetivo cumplido, no un error.
function esPostYaInexistente(error: unknown): boolean {
  return error instanceof WordpressClientError && error.statusCode === 404;
}

async function enLotes<T>(
  items: T[],
  tope: number,
  tarea: (item: T) => Promise<void>,
): Promise<void> {
  for (let i = 0; i < items.length; i += tope) {
    await Promise.all(items.slice(i, i + tope).map(tarea));
  }
}

@Injectable()
export class ColumnasService {
  private readonly logger = new Logger(ColumnasService.name);

  constructor(
    @InjectModel(Columna.name)
    private readonly columnaModel: Model<ColumnaDocument>,
    @InjectModel(DestinoColumna.name)
    private readonly destinoColumnaModel: Model<DestinoColumnaDocument>,
    @InjectModel(Pagina.name)
    private readonly paginaModel: Model<PaginaDocument>,
    @InjectModel(Columnista.name)
    private readonly columnistaModel: Model<ColumnistaDocument>,
    private readonly opinionPublishQueueService: OpinionPublishQueueService,
    private readonly wordpressClient: WordpressClient,
    private readonly configService: ConfigService,
    private readonly renderEventsGateway: RenderEventsGateway,
  ) {}

  async crear(datos: CrearColumnaDatos): Promise<ColumnaDocument> {
    if (datos.paginasIds.length === 0) {
      throw new BadRequestException('Debe elegir al menos una página');
    }

    const columnista = await this.obtenerColumnistaPublicable(datos.columnistaId);
    const paginas = await this.resolverPaginasConWordpress(datos.paginasIds);

    const cuerpoHtml = sanitizarCuerpoColumna(datos.cuerpoHtml);
    const cuerpoTexto = htmlATextoPlano(cuerpoHtml);
    if (cuerpoTexto.length === 0) {
      throw new BadRequestException('El cuerpo de la columna quedó vacío');
    }

    const horarios = datos.ventana
      ? repartirOBadRequest(
          paginas.map((p) => ({ id: p._id.toString(), paginaId: p._id.toString() })),
          datos.ventana,
          this.configService,
        )
      : undefined;
    const programacionId = horarios ? randomUUID() : undefined;

    const columna = await this.columnaModel.create({
      usuario_id: new Types.ObjectId(datos.usuarioId),
      columnista_id: columnista._id,
      // Titular y bajada NO pasan por la allowlist del cuerpo, así que se
      // limpian acá: el tema de cada sitio imprime el título sin escapar.
      titulo: aTextoLlano(datos.titulo),
      cuerpo_html: cuerpoHtml,
      cuerpo_texto: cuerpoTexto,
      extracto: datos.extracto ? aTextoLlano(datos.extracto) : undefined,
      paginas_ids: paginas.map((p) => p._id),
      estado_general: 'procesando',
    });

    for (const pagina of paginas) {
      const programadoPara = horarios?.get(pagina._id.toString());
      const destino = await this.destinoColumnaModel.create({
        columna_id: columna._id,
        pagina_id: pagina._id,
        estado: programadoPara ? 'programado' : 'pendiente',
        intentos: 0,
        ...(programadoPara
          ? { programado_para: programadoPara, programacion_id: programacionId }
          : {}),
      });
      if (!programadoPara) {
        await this.opinionPublishQueueService.enqueue(destino.id);
      }
    }

    return columna;
  }

  async listar(
    opciones: PaginacionOpciones = {},
  ): Promise<ColumnaListadoItem[] | ListadoPaginado<ColumnaListadoItem>> {
    // Listado compartido: todos los usuarios con permiso `prensa` ven todas.
    const filtro = {};

    const query = this.columnaModel
      .find(filtro)
      .select('titulo columnista_id paginas_ids estado_general createdAt')
      .sort({ createdAt: -1 });

    const paginado = opciones.page !== undefined;
    let page = 1;
    let limit = LISTADO_LIMIT_DEFAULT;
    let total = 0;
    if (paginado) {
      page = Math.max(1, opciones.page!);
      limit = Math.min(LISTADO_LIMIT_MAX, Math.max(1, opciones.limit ?? LISTADO_LIMIT_DEFAULT));
      total = await this.columnaModel.countDocuments(filtro).exec();
      query.skip((page - 1) * limit).limit(limit);
    }

    const columnas = await query
      .lean<Array<Omit<ColumnaListadoItem, 'destinos_resumen'>>>()
      .exec();

    const resumenes = await this.resumenDestinosPorColumna(columnas.map((c) => c._id));
    const items: ColumnaListadoItem[] = columnas.map((columna) => ({
      ...columna,
      destinos_resumen: resumenes.get(columna._id.toString()) ?? this.resumenVacio(),
    }));

    return paginado ? { items, total, page, limit } : items;
  }

  async obtener(
    id: string,
  ): Promise<{ columna: ColumnaDocument; destinos: DestinoColumnaDocument[] }> {
    const columna = await this.obtenerColumna(id);
    const destinos = await this.destinoColumnaModel.find({ columna_id: columna._id }).exec();
    return { columna, destinos };
  }

  private resumenVacio(): DestinosResumenColumna {
    return { programado: 0, pendiente: 0, publicando: 0, publicado: 0, error: 0, despublicado: 0 };
  }

  // Un solo aggregate para todas las columnas del listado, nunca una query
  // por columna (mismo criterio que resumenDestinosPorNota).
  private async resumenDestinosPorColumna(
    columnaIds: Types.ObjectId[],
  ): Promise<Map<string, DestinosResumenColumna>> {
    const resumenes = new Map<string, DestinosResumenColumna>();
    if (columnaIds.length === 0) {
      return resumenes;
    }
    const grupos: Array<{
      _id: { columna_id: Types.ObjectId; estado: keyof DestinosResumenColumna };
      n: number;
    }> = await this.destinoColumnaModel.aggregate([
      { $match: { columna_id: { $in: columnaIds } } },
      { $group: { _id: { columna_id: '$columna_id', estado: '$estado' }, n: { $sum: 1 } } },
    ]);
    for (const grupo of grupos) {
      const clave = grupo._id.columna_id.toString();
      if (!resumenes.has(clave)) {
        resumenes.set(clave, this.resumenVacio());
      }
      resumenes.get(clave)![grupo._id.estado] += grupo.n;
    }
    return resumenes;
  }

  private async obtenerColumna(id: string): Promise<ColumnaDocument> {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException(`Columna ${id} no encontrada`);
    }
    const columna = await this.columnaModel.findById(id).exec();
    if (!columna) {
      throw new NotFoundException(`Columna ${id} no encontrada`);
    }
    return columna;
  }

  // WordPress acepta un `opinion` sin columnista y devuelve 201: ese artículo
  // se publica sin firma. La validación tiene que estar de este lado.
  private async obtenerColumnistaPublicable(id: string): Promise<ColumnistaDocument> {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException(`Columnista ${id} no encontrado`);
    }
    const columnista = await this.columnistaModel.findById(id).exec();
    if (!columnista) {
      throw new NotFoundException(`Columnista ${id} no encontrado`);
    }
    if (!columnista.activo) {
      throw new BadRequestException('El columnista está dado de baja');
    }
    return columnista;
  }

  private async resolverPaginasConWordpress(paginasIds: string[]): Promise<PaginaDocument[]> {
    const paginas = await this.paginaModel
      .find({ _id: { $in: paginasIds.map((id) => new Types.ObjectId(id)) } })
      .exec();

    if (paginas.length !== paginasIds.length) {
      throw new NotFoundException('Alguna de las páginas elegidas no existe');
    }

    const sinWordpress = paginas.filter((p) => !p.wordpress_url);
    if (sinWordpress.length > 0) {
      throw new BadRequestException(
        `Las siguientes páginas no tienen sitio WordPress configurado: ${sinWordpress
          .map((p) => p.nombre)
          .join(', ')}`,
      );
    }

    return paginas;
  }

  // Mismo criterio que el resto del módulo: permiso, no propiedad.
  async programar(id: string, ventana: VentanaEntrada): Promise<DestinoColumnaDocument[]> {
    const columna = await this.obtenerColumna(id);
    const destinos = await this.destinoColumnaModel
      .find({ columna_id: columna._id, estado: 'programado' })
      .exec();
    if (destinos.length === 0) {
      throw new ConflictException('La columna no tiene destinos programados');
    }
    const horarios = repartirOBadRequest(
      destinos.map((d) => ({ id: d.id, paginaId: d.pagina_id.toString() })),
      ventana,
      this.configService,
    );
    const programados = await asignarHorarios<DestinoColumnaDocument>(
      this.destinoColumnaModel,
      horarios,
      ['programado'],
    );
    for (const destino of programados) {
      this.emitirCambioDestino(destino, columna);
    }
    return programados;
  }

  // Cancelar deja 'despublicado': ya existe, y reintentar de siempre lo vuelve
  // a publicar — no hace falta un estado propio.
  async cancelarProgramacion(id: string): Promise<DestinoColumnaDocument[]> {
    const columna = await this.obtenerColumna(id);
    const cancelados = await cancelarProgramados<DestinoColumnaDocument>(
      this.destinoColumnaModel,
      { columna_id: columna._id },
      'despublicado',
    );
    if (cancelados.length === 0) {
      throw new ConflictException('La columna no tiene destinos programados');
    }
    for (const destino of cancelados) {
      this.emitirCambioDestino(destino, columna);
    }
    // El estado_general solo lo recalculan los processors al publicar: si lo
    // último en vuelo eran los programados, sin esto la columna queda
    // 'procesando' para siempre. Mismo criterio que opinion-publish.processor.
    const enVuelo = await this.destinoColumnaModel
      .countDocuments({
        columna_id: columna._id,
        estado: { $in: ['pendiente', 'publicando', 'programado'] },
      })
      .exec();
    if (enVuelo === 0) {
      await this.columnaModel
        .updateOne({ _id: columna._id }, { estado_general: 'completo' })
        .exec();
    }
    return cancelados;
  }

  async publicarAhora(id: string, destinoId: string): Promise<DestinoColumnaDocument> {
    const columna = await this.obtenerColumna(id);
    if (!Types.ObjectId.isValid(destinoId)) {
      throw new NotFoundException(`Destino ${destinoId} no encontrado`);
    }
    const reclamado = await reclamarProgramado<DestinoColumnaDocument>(this.destinoColumnaModel, {
      _id: new Types.ObjectId(destinoId),
      columna_id: columna._id,
    });
    if (!reclamado) {
      throw new ConflictException(`El destino ${destinoId} no está programado`);
    }
    await this.opinionPublishQueueService.enqueue(reclamado.id);
    this.emitirCambioDestino(reclamado, columna);
    return reclamado;
  }

  private emitirCambioDestino(destino: DestinoColumnaDocument, columna: ColumnaDocument): void {
    this.renderEventsGateway.emitirCambioColumna({
      columnaId: columna.id,
      destinoId: destino.id,
      paginaId: destino.pagina_id.toString(),
      estado: destino.estado,
      usuarioId: columna.usuario_id.toString(),
      // Solo mientras sigue programado: programado_para se conserva tras
      // liberar y un evento posterior llevaría una hora vieja.
      programadoPara:
        destino.estado === 'programado' ? destino.programado_para?.toISOString() : undefined,
    });
  }

  async actualizar(
    id: string,
    cambios: {
      titulo?: string;
      cuerpoHtml?: string;
      extracto?: string;
      columnistaId?: string;
    },
  ): Promise<ColumnaDocument> {
    const columna = await this.obtenerColumna(id);
    const destinos = await this.destinoColumnaModel.find({ columna_id: columna._id }).exec();

    if (destinos.some((d) => d.estado === 'publicando')) {
      throw new ConflictException('No se puede editar mientras hay una publicación en curso');
    }

    if (cambios.columnistaId !== undefined) {
      const columnista = await this.obtenerColumnistaPublicable(cambios.columnistaId);
      columna.columnista_id = columnista._id as Types.ObjectId;
    }
    if (cambios.titulo !== undefined) {
      columna.titulo = aTextoLlano(cambios.titulo);
    }
    if (cambios.extracto !== undefined) {
      columna.extracto = aTextoLlano(cambios.extracto);
    }
    if (cambios.cuerpoHtml !== undefined) {
      const cuerpoHtml = sanitizarCuerpoColumna(cambios.cuerpoHtml);
      const cuerpoTexto = htmlATextoPlano(cuerpoHtml);
      if (cuerpoTexto.length === 0) {
        throw new BadRequestException('El cuerpo de la columna quedó vacío');
      }
      columna.cuerpo_html = cuerpoHtml;
      columna.cuerpo_texto = cuerpoTexto;
    }

    await columna.save();

    // Solo los ya publicados: un destino en error se re-publica con
    // reintentar explícito, y uno despublicado no vuelve solo.
    for (const destino of destinos) {
      if (destino.estado === 'publicado') {
        await this.opinionPublishQueueService.enqueue(destino.id);
      }
    }

    return columna;
  }

  async reintentarDestino(
    columnaId: string,
    destinoId: string,
  ): Promise<DestinoColumnaDocument> {
    const columna = await this.obtenerColumna(columnaId);
    const destino = await this.obtenerDestino(columna._id as Types.ObjectId, destinoId);

    if (destino.estado !== 'error' && destino.estado !== 'despublicado') {
      throw new BadRequestException(`El destino ${destinoId} no está en error ni despublicado`);
    }

    destino.estado = 'pendiente';
    await destino.save();
    await this.opinionPublishQueueService.enqueue(destino.id);
    return destino;
  }

  async despublicarDestino(
    columnaId: string,
    destinoId: string,
  ): Promise<DestinoColumnaDocument> {
    const columna = await this.obtenerColumna(columnaId);
    const destino = await this.obtenerDestino(columna._id as Types.ObjectId, destinoId);

    if (destino.estado === 'publicando') {
      throw new ConflictException('No se puede despublicar mientras hay una publicación en curso');
    }
    if (destino.estado !== 'publicado' || !destino.wp_post_id) {
      throw new BadRequestException(`El destino ${destinoId} no está publicado`);
    }

    const pagina = await this.paginaModel.findById(destino.pagina_id).exec();
    if (!pagina) {
      throw new NotFoundException('Página no encontrada');
    }

    // El post real se borra PRIMERO: si WordPress falla, el destino queda
    // intacto (mismo criterio que el DELETE de publicación del módulo Meta).
    try {
      const clave = this.configService.get<string>('WORDPRESS_CREDENTIALS_ENCRYPTION_KEY') ?? '';
      await this.wordpressClient.borrarPostDeTipo(
        resolverSitioWordpress(pagina, clave),
        POST_TYPE_OPINION,
        destino.wp_post_id,
      );
    } catch (error) {
      if (!esPostYaInexistente(error)) {
        throw new BadGatewayException(
          error instanceof WordpressClientError
            ? error.message
            : 'No se pudo borrar la publicación por un error interno.',
        );
      }
      this.logger.warn(
        `El post ${destino.wp_post_id} ya no existía en ${pagina.wordpress_url}: se despublica igual.`,
      );
    }

    destino.estado = 'despublicado';
    destino.wp_post_id = undefined;
    destino.wp_post_url = undefined;
    await destino.save();

    this.renderEventsGateway.emitirCambioColumna({
      columnaId: columna.id,
      destinoId: destino.id,
      paginaId: destino.pagina_id.toString(),
      estado: destino.estado,
      usuarioId: columna.usuario_id.toString(),
    });

    return destino;
  }

  async eliminar(id: string): Promise<{
    resultadosPorPagina: Array<{ paginaId: string; borrado: boolean; error?: string }>;
    columnaEliminada: boolean;
  }> {
    const columna = await this.obtenerColumna(id);
    // ANTES del fan-out de borrado remoto (que puede tardar minutos): si el
    // liberador reclamara un programado en ese lapso, lo publicaría después
    // de que ya decidimos qué borrar, y el deleteMany final dejaría ese post
    // vivo y sin registro. Atómico: el que ya salió no se toca.
    await cancelarProgramados<DestinoColumnaDocument>(
      this.destinoColumnaModel,
      { columna_id: columna._id },
      'despublicado',
    );
    const destinos = await this.destinoColumnaModel.find({ columna_id: columna._id }).exec();

    const resultadosPorPagina: Array<{
      paginaId: string;
      borrado: boolean;
      error?: string;
    }> = [];
    // Un post que no se pudo borrar en WordPress tiene que conservar su
    // `Destino` local: si lo borráramos igual (o borráramos la columna)
    // quedaría publicado y vivo, sin ningún registro desde donde encontrarlo
    // ni reintentar. El borrado local es condicional a que TODOS los posts
    // remotos se hayan borrado — parcial o total, nunca "mejor esfuerzo".
    const destinosFallidosIds: Types.ObjectId[] = [];

    const conPostVivo = destinos.filter((d) => d.estado === 'publicado' && d.wp_post_id);
    // En paralelo con tope: secuencial, el total era la SUMA de hasta 22 sitios
    // y el DELETE se pasaba de los 300s de nginx (504 en el browser, con el
    // backend todavía trabajando). Con tope, y no `Promise.all` a secas, para
    // no abrir 22 conexiones de una contra la red de sitios.
    await enLotes(conPostVivo, BORRADOS_EN_PARALELO, async (destino) => {
      const paginaId = destino.pagina_id.toString();
      const pagina = await this.paginaModel.findById(destino.pagina_id).exec();
      if (!pagina) {
        resultadosPorPagina.push({ paginaId, borrado: false, error: 'Página no encontrada' });
        destinosFallidosIds.push(destino._id as Types.ObjectId);
        return;
      }

      try {
        const clave = this.configService.get<string>('WORDPRESS_CREDENTIALS_ENCRYPTION_KEY') ?? '';
        await this.wordpressClient.borrarPostDeTipo(
          resolverSitioWordpress(pagina, clave),
          POST_TYPE_OPINION,
          destino.wp_post_id as number,
        );
        resultadosPorPagina.push({ paginaId, borrado: true });
      } catch (error) {
        // Un post que ya no está es el objetivo cumplido, no un fallo: si se
        // contara como error, un primer intento cuya respuesta se perdió
        // (Cloudflare) dejaría la columna trabada para siempre.
        if (esPostYaInexistente(error)) {
          this.logger.warn(
            `El post ${destino.wp_post_id} ya no existía en ${pagina.wordpress_url}: cuenta como borrado.`,
          );
          resultadosPorPagina.push({ paginaId, borrado: true });
          return;
        }
        resultadosPorPagina.push({
          paginaId,
          borrado: false,
          error: error instanceof WordpressClientError ? error.message : 'Error interno',
        });
        destinosFallidosIds.push(destino._id as Types.ObjectId);
      }
    });

    if (destinosFallidosIds.length === 0) {
      await this.destinoColumnaModel.deleteMany({ columna_id: columna._id }).exec();
      await this.columnaModel.deleteOne({ _id: columna._id }).exec();
      return { resultadosPorPagina, columnaEliminada: true };
    }

    // Fallo parcial (o total): se borran los destinos sin post vivo —
    // incluye los que el loop saltea por no estar `publicado`, esos nunca
    // tuvieron nada que perder — y la columna sobrevive junto con los
    // destinos fallidos, para que un DELETE posterior reintente solo eso.
    await this.destinoColumnaModel
      .deleteMany({ columna_id: columna._id, _id: { $nin: destinosFallidosIds } })
      .exec();
    return { resultadosPorPagina, columnaEliminada: false };
  }

  private async obtenerDestino(
    columnaId: Types.ObjectId,
    destinoId: string,
  ): Promise<DestinoColumnaDocument> {
    if (!Types.ObjectId.isValid(destinoId)) {
      throw new NotFoundException(`Destino ${destinoId} no encontrado`);
    }
    const destino = await this.destinoColumnaModel
      .findOne({ _id: destinoId, columna_id: columnaId })
      .exec();
    if (!destino) {
      throw new NotFoundException(`Destino ${destinoId} no encontrado en esta columna`);
    }
    return destino;
  }
}
