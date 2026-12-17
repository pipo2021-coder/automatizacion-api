import { randomUUID } from 'node:crypto';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { JwtPayload } from '../auth/jwt.strategy';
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
import { WordpressPublishQueueService } from '../wordpress-publish/wordpress-publish-queue.service';
import { DestinoWordpress, DestinoWordpressDocument } from './destino-wordpress.schema';
import { NotaPrensa, NotaPrensaDocument, NotaPrensaOrigen } from './nota-prensa.schema';

export interface CrearNotaPrensaDatos {
  usuarioId: string;
  titulo: string;
  cuerpo: string;
  imagenesPaths: string[];
  categoriaSlug: string;
  paginasIds: string[];
  extracto?: string;
  // OJO: estos dos se publican TAL CUAL en WordPress, y los 20 sitios corren
  // con `unfiltered_html` — no filtran nada. Solo pueden venir de
  // `bloquesAHtml`/`textoInlineAHtml`, que escapan el texto antes de emitir
  // etiquetas. Mapear acá un campo que venga de un DTO publica HTML arbitrario
  // en los 20 sitios sin ninguna contención.
  cuerpoHtml?: string;
  extractoHtml?: string;
  reescribirIa?: boolean;
  origen?: NotaPrensaOrigen;
  destacarPortada?: boolean;
  posicionPortada?: number;
  // Presente = los destinos nacen 'programado' y los suelta el liberador.
  ventana?: VentanaEntrada;
}

export interface DestinosResumenNota {
  programado: number;
  pendiente: number;
  publicando: number;
  publicado: number;
  error: number;
  despublicado: number;
}

// Item del listado: proyección liviana (sin `cuerpo`, que es ~85% del BSON
// de la colección medido en prod — 1.5 de 1.8 MB sobre 741 notas) + el
// resumen de destinos que la tabla necesita para mostrar estado por página.
export interface NotaPrensaListadoItem {
  _id: Types.ObjectId;
  titulo: string;
  categoria_slug: string;
  paginas_ids: Types.ObjectId[];
  estado_general: string;
  createdAt?: Date;
  origen: NotaPrensaOrigen;
  destinos_resumen: DestinosResumenNota;
}


@Injectable()
export class NotasPrensaService {
  constructor(
    @InjectModel(NotaPrensa.name)
    private readonly notaPrensaModel: Model<NotaPrensaDocument>,
    @InjectModel(DestinoWordpress.name)
    private readonly destinoWordpressModel: Model<DestinoWordpressDocument>,
    @InjectModel(Pagina.name)
    private readonly paginaModel: Model<PaginaDocument>,
    private readonly wordpressPublishQueueService: WordpressPublishQueueService,
    private readonly wordpressClient: WordpressClient,
    private readonly configService: ConfigService,
    private readonly renderEventsGateway: RenderEventsGateway,
  ) {}

  async crear(datos: CrearNotaPrensaDatos): Promise<NotaPrensaDocument> {
    if (datos.paginasIds.length === 0) {
      throw new BadRequestException('Debe elegir al menos una página');
    }

    if (datos.imagenesPaths.length === 0) {
      throw new BadRequestException('Debe adjuntar al menos una imagen');
    }

    const paginas = await this.paginaModel
      .find({ _id: { $in: datos.paginasIds.map((id) => new Types.ObjectId(id)) } })
      .exec();

    if (paginas.length !== datos.paginasIds.length) {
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

    const horarios = datos.ventana
      ? repartirOBadRequest(
          paginas.map((p) => ({ id: p._id.toString(), paginaId: p._id.toString() })),
          datos.ventana,
          this.configService,
        )
      : undefined;
    const programacionId = horarios ? randomUUID() : undefined;

    const nota = await this.notaPrensaModel.create({
      usuario_id: new Types.ObjectId(datos.usuarioId),
      titulo: datos.titulo,
      cuerpo: datos.cuerpo,
      imagen_path: datos.imagenesPaths[0],
      imagenes_paths: datos.imagenesPaths,
      reescribir_ia: datos.reescribirIa ?? false,
      origen: datos.origen ?? 'usuario',
      categoria_slug: datos.categoriaSlug,
      paginas_ids: paginas.map((p) => p._id),
      estado_general: 'procesando',
      extracto: datos.extracto,
      cuerpo_html: datos.cuerpoHtml,
      extracto_html: datos.extractoHtml,
      destacar_portada: datos.destacarPortada ?? false,
      posicion_portada: datos.posicionPortada,
    });

    for (const [indice, pagina] of paginas.entries()) {
      const programadoPara = horarios?.get(pagina._id.toString());
      const destino = await this.destinoWordpressModel.create({
        nota_id: nota._id,
        pagina_id: pagina._id,
        estado: programadoPara ? 'programado' : 'pendiente',
        intentos: 0,
        imagen_path: datos.imagenesPaths[indice % datos.imagenesPaths.length],
        ...(programadoPara
          ? { programado_para: programadoPara, programacion_id: programacionId }
          : {}),
      });
      if (!programadoPara) {
        await this.wordpressPublishQueueService.enqueue(destino.id);
      }
    }

    return nota;
  }

  // Retro-compatibilidad (pedido explícito del frontend): sin `page` en la
  // query responde el array plano de siempre; el objeto paginado
  // { items, total, page, limit } solo cuando el cliente lo pide.
  async listar(
    _usuario: JwtPayload,
    opciones: PaginacionOpciones = {},
  ): Promise<NotaPrensaListadoItem[] | ListadoPaginado<NotaPrensaListadoItem>> {
    // Listado compartido (pedido de producto 2026-07-30): todos los usuarios
    // ven todas las notas — antes cada regular veía solo las suyas. Editar/
    // eliminar/reintentar siguen siendo del dueño o admin (verificarOwnership).
    const filtro = {};

    // reescribir_ia viaja solo para derivar `origen` en las notas de prod
    // anteriores al campo — no se expone en el item del listado.
    const query = this.notaPrensaModel
      .find(filtro)
      .select('titulo categoria_slug paginas_ids estado_general createdAt origen reescribir_ia')
      .sort({ createdAt: -1 });

    const paginado = opciones.page !== undefined;
    let page = 1;
    let limit = LISTADO_LIMIT_DEFAULT;
    let total = 0;
    if (paginado) {
      page = Math.max(1, opciones.page!);
      limit = Math.min(LISTADO_LIMIT_MAX, Math.max(1, opciones.limit ?? LISTADO_LIMIT_DEFAULT));
      total = await this.notaPrensaModel.countDocuments(filtro).exec();
      query.skip((page - 1) * limit).limit(limit);
    }

    const notas = await query
      .lean<
        Array<
          Omit<NotaPrensaListadoItem, 'destinos_resumen' | 'origen'> & {
            origen?: NotaPrensaOrigen;
            reescribir_ia?: boolean;
          }
        >
      >()
      .exec();

    const resumenes = await this.resumenDestinosPorNota(notas.map((n) => n._id));
    const items: NotaPrensaListadoItem[] = notas.map(({ reescribir_ia, ...nota }) => ({
      ...nota,
      // Legacy sin `origen`: hasta este campo, la UI siempre creaba con
      // reescribir_ia true y el scraper con false — para esos documentos la
      // correlación es exacta.
      origen: nota.origen ?? (reescribir_ia ? 'usuario' : 'scraper'),
      destinos_resumen:
        resumenes.get(nota._id.toString()) ?? this.resumenDestinosWordpressVacio(),
    }));

    return paginado ? { items, total, page, limit } : items;
  }

  private resumenDestinosWordpressVacio(): DestinosResumenNota {
    return { programado: 0, pendiente: 0, publicando: 0, publicado: 0, error: 0, despublicado: 0 };
  }

  // Un solo aggregate para todas las notas del listado — nunca una query por
  // nota (el listado admin ve cientos).
  private async resumenDestinosPorNota(
    notaIds: Types.ObjectId[],
  ): Promise<Map<string, DestinosResumenNota>> {
    const resumenes = new Map<string, DestinosResumenNota>();
    if (notaIds.length === 0) {
      return resumenes;
    }
    const grupos: Array<{
      _id: { nota_id: Types.ObjectId; estado: keyof DestinosResumenNota };
      n: number;
    }> = await this.destinoWordpressModel.aggregate([
      { $match: { nota_id: { $in: notaIds } } },
      {
        $group: {
          _id: { nota_id: '$nota_id', estado: '$estado' },
          n: { $sum: 1 },
        },
      },
    ]);
    for (const grupo of grupos) {
      const clave = grupo._id.nota_id.toString();
      if (!resumenes.has(clave)) {
        resumenes.set(clave, this.resumenDestinosWordpressVacio());
      }
      resumenes.get(clave)![grupo._id.estado] += grupo.n;
    }
    return resumenes;
  }

  async obtener(
    id: string,
    _usuario: JwtPayload,
  ): Promise<{ nota: NotaPrensaDocument; destinos: DestinoWordpressDocument[] }> {
    // Lectura abierta a cualquier usuario logueado, coherente con el listado
    // compartido — sin esto, la lista mostraría filas que dan 403 al abrirse.
    const nota = await this.obtenerNota(id);
    const destinos = await this.destinoWordpressModel.find({ nota_id: nota._id }).exec();
    return { nota, destinos };
  }

  // Escribir una nota NO exige ser su dueño: alcanza con el permiso `prensa`
  // que ya pide el controller (o ser admin, que lo saltea). Decisión de
  // producto del 2026-08-03: la redacción es compartida, no personal. El
  // listado y el detalle ya se habían abierto el 2026-07-30 y editar/borrar se
  // quedaron atrás — eso dejaba las 5.920 notas automáticas del Módulo D (todas
  // del usuario sistema) visibles con botón de borrar y devolviendo 403 al
  // usarlo. `usuario_id` queda como autoría, no como control de acceso.
  async reintentarDestino(
    notaId: string,
    destinoId: string,
    _usuario: JwtPayload,
  ): Promise<DestinoWordpressDocument> {
    const nota = await this.obtenerNota(notaId);

    if (!Types.ObjectId.isValid(destinoId)) {
      throw new NotFoundException(`Destino ${destinoId} no encontrado`);
    }
    const destino = await this.destinoWordpressModel
      .findOne({ _id: destinoId, nota_id: nota._id })
      .exec();
    if (!destino) {
      throw new NotFoundException(`Destino ${destinoId} no encontrado en esta nota`);
    }
    if (destino.estado !== 'error' && destino.estado !== 'despublicado') {
      throw new BadRequestException(
        `El destino ${destinoId} no está en error ni despublicado`,
      );
    }

    destino.estado = 'pendiente';
    await destino.save();
    await this.wordpressPublishQueueService.enqueue(destino.id);
    return destino;
  }

  async despublicarDestino(
    notaId: string,
    destinoId: string,
    _usuario: JwtPayload,
  ): Promise<DestinoWordpressDocument> {
    const nota = await this.obtenerNota(notaId);

    if (!Types.ObjectId.isValid(destinoId)) {
      throw new NotFoundException(`Destino ${destinoId} no encontrado`);
    }
    const destino = await this.destinoWordpressModel
      .findOne({ _id: destinoId, nota_id: nota._id })
      .exec();
    if (!destino) {
      throw new NotFoundException(`Destino ${destinoId} no encontrado en esta nota`);
    }
    if (destino.estado === 'publicando') {
      throw new ConflictException(
        'No se puede despublicar mientras hay una publicación en curso',
      );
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
      const clave =
        this.configService.get<string>('WORDPRESS_CREDENTIALS_ENCRYPTION_KEY') ?? '';
      const sitio = resolverSitioWordpress(pagina, clave);
      await this.wordpressClient.borrarPost(sitio, destino.wp_post_id);
    } catch (error) {
      throw new BadGatewayException(
        error instanceof WordpressClientError
          ? error.message
          : 'No se pudo borrar la publicación por un error interno.',
      );
    }

    destino.estado = 'despublicado';
    destino.wp_post_id = undefined;
    destino.wp_post_url = undefined;
    await destino.save();
    this.renderEventsGateway.emitirCambioNotaWordpress({
      notaId: nota.id,
      destinoId: destino.id,
      paginaId: destino.pagina_id.toString(),
      estado: destino.estado,
      usuarioId: nota.usuario_id.toString(),
    });
    return destino;
  }

  // Mismo criterio que el resto del módulo: permiso, no propiedad.
  async programar(
    id: string,
    _usuario: JwtPayload,
    ventana: VentanaEntrada,
  ): Promise<DestinoWordpressDocument[]> {
    const nota = await this.obtenerNota(id);
    const destinos = await this.destinoWordpressModel
      .find({ nota_id: nota._id, estado: 'programado' })
      .exec();
    if (destinos.length === 0) {
      throw new ConflictException('La nota no tiene destinos programados');
    }
    const horarios = repartirOBadRequest(
      destinos.map((d) => ({ id: d.id, paginaId: d.pagina_id.toString() })),
      ventana,
      this.configService,
    );
    const programados = await asignarHorarios<DestinoWordpressDocument>(
      this.destinoWordpressModel,
      horarios,
      ['programado'],
    );
    for (const destino of programados) {
      this.emitirCambioDestino(destino, nota);
    }
    return programados;
  }

  // Cancelar deja 'despublicado': ya existe, y el reintentar de siempre lo
  // vuelve a publicar — no hace falta un estado propio.
  async cancelarProgramacion(
    id: string,
    _usuario: JwtPayload,
  ): Promise<DestinoWordpressDocument[]> {
    const nota = await this.obtenerNota(id);
    const cancelados = await cancelarProgramados<DestinoWordpressDocument>(
      this.destinoWordpressModel,
      { nota_id: nota._id },
      'despublicado',
    );
    if (cancelados.length === 0) {
      throw new ConflictException('La nota no tiene destinos programados');
    }
    for (const destino of cancelados) {
      this.emitirCambioDestino(destino, nota);
    }
    // El estado_general solo lo recalculan los processors al publicar: si lo
    // último en vuelo eran los programados, sin esto la nota queda
    // 'procesando' para siempre. Mismo criterio que wordpress-publish.processor.
    const enVuelo = await this.destinoWordpressModel
      .countDocuments({ nota_id: nota._id, estado: { $in: ['pendiente', 'publicando', 'programado'] } })
      .exec();
    if (enVuelo === 0) {
      await this.notaPrensaModel
        .updateOne({ _id: nota._id }, { estado_general: 'completo' })
        .exec();
    }
    return cancelados;
  }

  async publicarAhora(
    id: string,
    destinoId: string,
    _usuario: JwtPayload,
  ): Promise<DestinoWordpressDocument> {
    const nota = await this.obtenerNota(id);
    if (!Types.ObjectId.isValid(destinoId)) {
      throw new NotFoundException(`Destino ${destinoId} no encontrado`);
    }
    const reclamado = await reclamarProgramado<DestinoWordpressDocument>(
      this.destinoWordpressModel,
      {
        _id: new Types.ObjectId(destinoId),
        nota_id: nota._id,
      },
    );
    if (!reclamado) {
      throw new ConflictException(`El destino ${destinoId} no está programado`);
    }
    await this.wordpressPublishQueueService.enqueue(reclamado.id);
    this.emitirCambioDestino(reclamado, nota);
    return reclamado;
  }

  private emitirCambioDestino(destino: DestinoWordpressDocument, nota: NotaPrensaDocument): void {
    this.renderEventsGateway.emitirCambioNotaWordpress({
      notaId: nota.id,
      destinoId: destino.id,
      paginaId: destino.pagina_id.toString(),
      estado: destino.estado,
      usuarioId: nota.usuario_id.toString(),
      // Solo mientras sigue programado: programado_para se conserva tras
      // liberar y un evento posterior llevaría una hora vieja.
      programadoPara:
        destino.estado === 'programado' ? destino.programado_para?.toISOString() : undefined,
    });
  }

  async actualizar(
    id: string,
    _usuario: JwtPayload,
    cambios: {
      titulo?: string;
      cuerpo?: string;
      categoriaSlug?: string;
      imagenesPaths?: string[];
      extracto?: string;
      destacarPortada?: boolean;
      posicionPortada?: number | null;
    },
  ): Promise<NotaPrensaDocument> {
    const nota = await this.obtenerNota(id);
    const destinos = await this.destinoWordpressModel.find({ nota_id: nota._id }).exec();

    if (destinos.some((d) => d.estado === 'publicando')) {
      throw new ConflictException(
        'No se puede editar mientras hay una publicación en curso',
      );
    }

    if (cambios.titulo !== undefined) {
      nota.titulo = cambios.titulo;
    }
    if (cambios.cuerpo !== undefined) {
      nota.cuerpo = cambios.cuerpo;
      // El HTML se derivó del cuerpo viejo: si sobrevive, se publica el formato
      // de un texto que ya no existe. Vale para las notas del Módulo D, que son
      // las únicas que traen cuerpo_html propio.
      nota.cuerpo_html = undefined;
    }
    if (cambios.categoriaSlug !== undefined) {
      nota.categoria_slug = cambios.categoriaSlug;
    }
    if (cambios.extracto !== undefined) {
      nota.extracto = cambios.extracto;
      nota.extracto_html = undefined;
    }
    if (cambios.destacarPortada !== undefined) {
      nota.destacar_portada = cambios.destacarPortada;
    }
    if (cambios.posicionPortada !== undefined) {
      nota.posicion_portada = cambios.posicionPortada ?? undefined;
    }

    const textoCambio =
      cambios.titulo !== undefined ||
      cambios.cuerpo !== undefined ||
      cambios.extracto !== undefined;

    if (cambios.imagenesPaths !== undefined && cambios.imagenesPaths.length > 0) {
      nota.imagenes_paths = cambios.imagenesPaths;
      nota.imagen_path = cambios.imagenesPaths[0];
      // Mismo orden estable que al crear (los destinos se crearon en orden):
      const ordenados = [...destinos].sort((a, b) =>
        String(a._id).localeCompare(String(b._id)),
      );
      for (const [indice, destino] of ordenados.entries()) {
        destino.imagen_path =
          cambios.imagenesPaths[indice % cambios.imagenesPaths.length];
        await destino.save();
      }
    }

    if (textoCambio) {
      // El texto base cambió: las versiones IA por página quedaron viejas. La
      // re-publicación (el enqueue de los 'publicado' de abajo) las regenera.
      await this.destinoWordpressModel
        .updateMany(
          { nota_id: nota._id },
          {
            $unset: {
              titulo_ia: '',
              extracto_ia: '',
              cuerpo_ia: '',
              extracto_ia_html: '',
              cuerpo_ia_html: '',
            },
          },
        )
        .exec();
    }

    await nota.save();

    for (const destino of destinos) {
      if (destino.estado === 'publicado') {
        await this.wordpressPublishQueueService.enqueue(destino.id);
      }
    }

    return nota;
  }

  async eliminar(
    id: string,
    _usuario: JwtPayload,
  ): Promise<{ resultadosPorPagina: Array<{ paginaId: string; borrado: boolean; error?: string }> }> {
    const nota = await this.obtenerNota(id);
    // ANTES del fan-out de borrado remoto (que puede tardar minutos): si el
    // liberador reclamara un programado en ese lapso, lo publicaría después
    // de que ya decidimos qué borrar, y el deleteMany final dejaría ese post
    // vivo y sin registro. Atómico: el que ya salió no se toca.
    await cancelarProgramados<DestinoWordpressDocument>(
      this.destinoWordpressModel,
      { nota_id: nota._id },
      'despublicado',
    );
    const destinos = await this.destinoWordpressModel.find({ nota_id: nota._id }).exec();

    const resultadosPorPagina: Array<{ paginaId: string; borrado: boolean; error?: string }> = [];

    for (const destino of destinos) {
      if (destino.estado !== 'publicado' || !destino.wp_post_id) {
        continue;
      }

      const paginaId = destino.pagina_id.toString();
      const pagina = await this.paginaModel.findById(destino.pagina_id).exec();
      if (!pagina) {
        resultadosPorPagina.push({ paginaId, borrado: false, error: 'Página no encontrada' });
        continue;
      }

      try {
        const clave = this.configService.get<string>('WORDPRESS_CREDENTIALS_ENCRYPTION_KEY') ?? '';
        const sitio = resolverSitioWordpress(pagina, clave);
        await this.wordpressClient.borrarPost(sitio, destino.wp_post_id);
        resultadosPorPagina.push({ paginaId, borrado: true });
      } catch (error) {
        resultadosPorPagina.push({
          paginaId,
          borrado: false,
          error: error instanceof WordpressClientError ? error.message : 'Error interno',
        });
      }
    }

    await this.destinoWordpressModel.deleteMany({ nota_id: nota._id }).exec();
    await this.notaPrensaModel.deleteOne({ _id: nota._id }).exec();

    return { resultadosPorPagina };
  }

  private async obtenerNota(id: string): Promise<NotaPrensaDocument> {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException(`Nota de prensa ${id} no encontrada`);
    }
    const nota = await this.notaPrensaModel.findById(id).exec();
    if (!nota) {
      throw new NotFoundException(`Nota de prensa ${id} no encontrada`);
    }
    return nota;
  }

}
