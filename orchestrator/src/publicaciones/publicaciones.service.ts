import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { JwtPayload } from '../auth/jwt.strategy';
import { RenderEventsGateway } from '../events/render-events.gateway';
import { Pagina, PaginaDocument } from '../paginas/pagina.schema';
import {
  MetaGraphClient,
  MetaGraphClientError,
} from '../publish-queue/meta-graph-client';
import { HashtagsService } from '../hashtags/hashtags.service';
import { PublishQueueService } from '../publish-queue/publish-queue.service';
import {
  asignarHorarios,
  reclamarProgramado,
} from '../programacion/destinos-programables';
import { VentanaEntrada } from '../programacion/repartir-en-ventana';
import { repartirOBadRequest } from '../programacion/ventana-http';
import {
  DestinoParaCaption,
  TextosIaService,
} from '../textos-ia/textos-ia.service';
import { RenderJob, RenderJobDocument } from '../trabajos/render-job.schema';
import { Trabajo, TrabajoDocument } from '../trabajos/trabajo.schema';
import { CaptionMasivoDto } from './dto/caption-masivo.dto';
import { EditarDestinoDto } from './dto/editar-destino.dto';
import { Destino, DestinoDocument } from './destino.schema';
import { firmarMedia } from './media-url.util';

// Un id de Meta es SIEMPRE numérico. Las páginas sembradas sin cuenta resuelta
// quedaron con el literal "PENDIENTE" en `fb_page_id`, y eso llegaba tal cual a
// la Graph API: la publicación fallaba con «Object with ID 'PENDIENTE' does not
// exist» —un error de Meta, incomprensible para quien lo lee en la app— después
// de haber gastado los 3 intentos de la cola. Mismo criterio que los
// placeholders CAMBIAR_FONT_PATH de la línea gráfica: un valor de sembrado no
// es un valor configurado.
export function tieneIdDeMeta(id: string | undefined | null): boolean {
  return typeof id === 'string' && /^\d+$/.test(id.trim());
}

// Programación opcional de una publicación directa. La ventana se valida
// contra `solicitadaEn` (cuando el usuario la pidió), no contra el momento en
// que se arman los destinos: una publicación desde un link espera la
// descarga, y una ventana válida al pedirla no puede volverse inválida por
// eso. Las horas que ya pasaron cuando la descarga termina salen enseguida,
// escalonadas por el liberador igual que tras una caída.
export interface ProgramacionDirecta {
  ventana: VentanaEntrada;
  solicitadaEn: Date;
}

@Injectable()
export class PublicacionesService {
  constructor(
    @InjectModel(Trabajo.name)
    private readonly trabajoModel: Model<TrabajoDocument>,
    @InjectModel(RenderJob.name)
    private readonly renderJobModel: Model<RenderJobDocument>,
    @InjectModel(Pagina.name)
    private readonly paginaModel: Model<PaginaDocument>,
    @InjectModel(Destino.name)
    private readonly destinoModel: Model<DestinoDocument>,
    private readonly publishQueueService: PublishQueueService,
    private readonly renderEventsGateway: RenderEventsGateway,
    private readonly metaGraphClient: MetaGraphClient,
    private readonly hashtagsService: HashtagsService,
    private readonly textosIaService: TextosIaService,
    private readonly configService: ConfigService,
  ) {}

  async prepararDestinos(
    trabajoId: string,
    usuario: JwtPayload,
  ): Promise<DestinoDocument[]> {
    const trabajo = await this.verificarOwnership(trabajoId, usuario);

    const renders = await this.renderJobModel
      .find({ trabajo_id: trabajo._id, estado: 'aceptado' })
      .exec();

    for (const render of renders) {
      const pagina = await this.paginaModel.findById(render.pagina_id).exec();
      if (!pagina) {
        continue;
      }

      if (render.plataforma) {
        // RenderJob del fan-out por página+red (título/subtítulo generados por
        // IA): ya es específico de una sola plataforma, 1 Destino y listo.
        await this.crearBorradorSiNoExiste(
          render._id,
          pagina._id,
          render.plataforma,
          trabajo.tipo,
        );
        continue;
      }

      // Fallback: RenderJob sin plataforma propia (modo 'directo', o un
      // RenderJob creado antes de este cambio) — comportamiento intacto.
      const plataformas: Array<'facebook' | 'instagram'> = [];
      if (tieneIdDeMeta(pagina.fb_page_id)) {
        plataformas.push('facebook');
      }
      if (tieneIdDeMeta(pagina.ig_business_id)) {
        plataformas.push('instagram');
      }

      for (const plataforma of plataformas) {
        await this.crearBorradorSiNoExiste(
          render._id,
          pagina._id,
          plataforma,
          trabajo.tipo,
        );
      }
    }

    return this.listarDestinos(trabajoId, usuario);
  }

  async publicar(
    trabajoId: string,
    usuario: JwtPayload,
  ): Promise<DestinoDocument[]> {
    const trabajo = await this.verificarOwnership(trabajoId, usuario);

    const renders = await this.renderJobModel
      .find({ trabajo_id: trabajo._id })
      .exec();
    const renderIds = renders.map((r) => r._id);

    const destinos = await this.destinoModel
      .find({
        render_id: { $in: renderIds },
        estado: 'borrador',
        incluido: true,
      })
      .exec();

    for (const [indice, destino] of destinos.entries()) {
      await this.transicionarYEncolar(
        destino,
        trabajo,
        this.calcularDelayEscalonado(indice),
      );
    }

    return destinos;
  }

  // Contraparte de prepararDestinos()+publicar() para el flujo de
  // "publicación directa" (ver Trabajo.modo === 'directo'): en vez de crear
  // borradores vacíos que el usuario edita y publica después en 2 pasos, acá
  // el caption/hashtags ya vienen resueltos (compartido + override por
  // página) y se publican de una — sin pasar por el estado 'borrador'
  // editable. `renders` ya deben estar en estado 'aceptado' (TrabajosService
  // los crea así directo, sin pasar por render-service). No valida
  // ownership: el caller (TrabajosService.crearDirecto) ya lo hizo al
  // resolver el usuario dueño del trabajo recién creado.
  async prepararYPublicarDirecto(
    trabajo: TrabajoDocument,
    renders: RenderJobDocument[],
    captionCompartido: string,
    hashtagsCompartidos: string[],
    overridesPorPagina: Record<string, { caption?: string; hashtags?: string[] }>,
    programacion?: ProgramacionDirecta,
  ): Promise<DestinoDocument[]> {
    const candidatos: Array<{
      clave: string;
      render: RenderJobDocument;
      pagina: PaginaDocument;
      plataforma: 'facebook' | 'instagram';
    }> = [];
    for (const render of renders) {
      const pagina = await this.paginaModel.findById(render.pagina_id).exec();
      if (!pagina) {
        continue;
      }
      for (const plataforma of this.plataformasPublicables(pagina)) {
        candidatos.push({
          clave: `${render._id.toString()}:${plataforma}`,
          render,
          pagina,
          plataforma,
        });
      }
    }

    // Con programación, la ventana se reparte ANTES de crear nada: una
    // ventana inválida es un 400 y no deja destinos huérfanos.
    const horarios = programacion
      ? repartirOBadRequest(
          candidatos.map((c) => ({
            id: c.clave,
            paginaId: c.pagina._id.toString(),
          })),
          programacion.ventana,
          this.configService,
          programacion.solicitadaEn,
        )
      : undefined;

    const destinos: DestinoDocument[] = [];
    const horariosPorDestino = new Map<string, Date>();
    for (const candidato of candidatos) {
      const override = overridesPorPagina[candidato.pagina._id.toString()];
      const destino = await this.crearBorradorSiNoExiste(
        candidato.render._id,
        candidato.pagina._id,
        candidato.plataforma,
        trabajo.tipo,
        override?.caption ?? captionCompartido,
        override?.hashtags ?? hashtagsCompartidos,
      );
      if (!destino) {
        continue;
      }
      destinos.push(destino);
      if (horarios) {
        horariosPorDestino.set(destino.id, horarios.get(candidato.clave)!);
      }
    }

    if (horarios) {
      // Desde acá manda el módulo de programación: el liberador los suelta a
      // su hora, y se cancelan/reprograman con los endpoints de siempre.
      const programados = await asignarHorarios<DestinoDocument>(
        this.destinoModel,
        horariosPorDestino,
        ['borrador'],
      );
      for (const destino of programados) {
        this.emitirCambio(destino, trabajo);
      }
      return programados;
    }

    // Mismo espaciado anti-spam entre páginas que publicar() (todo el
    // trabajo) — publicar directo puede tocar tantas páginas como esa ruta.
    for (const [indice, destino] of destinos.entries()) {
      await this.transicionarYEncolar(
        destino,
        trabajo,
        this.calcularDelayEscalonado(indice),
      );
    }

    return destinos;
  }

  // Valida la programación de una publicación directa antes de crear el
  // trabajo, contando un destino por red con id de Meta real — los mismos
  // que va a crear prepararYPublicarDirecto.
  validarVentanaDirecta(
    paginas: PaginaDocument[],
    programacion: ProgramacionDirecta,
  ): void {
    repartirOBadRequest(
      paginas.flatMap((pagina) =>
        this.plataformasPublicables(pagina).map((plataforma) => ({
          id: `${pagina._id.toString()}:${plataforma}`,
          paginaId: pagina._id.toString(),
        })),
      ),
      programacion.ventana,
      this.configService,
      programacion.solicitadaEn,
    );
  }

  private plataformasPublicables(
    pagina: PaginaDocument,
  ): Array<'facebook' | 'instagram'> {
    const plataformas: Array<'facebook' | 'instagram'> = [];
    if (tieneIdDeMeta(pagina.fb_page_id)) {
      plataformas.push('facebook');
    }
    if (tieneIdDeMeta(pagina.ig_business_id)) {
      plataformas.push('instagram');
    }
    return plataformas;
  }

  async editarDestino(
    trabajoId: string,
    destinoId: string,
    usuario: JwtPayload,
    dto: EditarDestinoDto,
  ): Promise<DestinoDocument> {
    const { destino, trabajo } = await this.verificarOwnershipPorDestino(
      trabajoId,
      destinoId,
      usuario,
    );

    if (destino.estado !== 'borrador' && destino.estado !== 'programado') {
      throw new BadRequestException(
        `El destino ${destinoId} no está en borrador ni programado`,
      );
    }

    // El liberador suelta todo destino programado; excluirlo acá lo publicaría
    // igual. Para sacarlo, se cancela la programación primero.
    if (destino.estado === 'programado' && dto.incluido === false) {
      throw new BadRequestException(
        'Para excluir un destino programado, primero cancelá su programación',
      );
    }

    if (dto.tipo_publicacion === 'reel' && trabajo.tipo === 'imagen') {
      throw new BadRequestException(
        'No se puede publicar un reel a partir de una imagen',
      );
    }

    if (dto.caption !== undefined) {
      destino.caption = dto.caption;
    }
    if (dto.hashtags !== undefined) {
      destino.hashtags = dto.hashtags;
    }
    if (dto.incluido !== undefined) {
      destino.incluido = dto.incluido;
    }
    if (dto.tipo_publicacion !== undefined) {
      destino.tipo_publicacion = dto.tipo_publicacion;
    }

    await destino.save();

    if (dto.hashtags !== undefined) {
      void this.hashtagsService.registrarUsos(destino.hashtags).catch(() => {});
    }

    return destino;
  }

  async aplicarCaptionMasivo(
    trabajoId: string,
    usuario: JwtPayload,
    dto: CaptionMasivoDto,
  ): Promise<DestinoDocument[]> {
    const trabajo = await this.verificarOwnership(trabajoId, usuario);

    const renders = await this.renderJobModel
      .find({ trabajo_id: trabajo._id })
      .exec();
    const renderIds = renders.map((r) => r._id);

    const destinos = await this.destinoModel
      .find({ render_id: { $in: renderIds }, estado: { $in: ['borrador', 'programado'] } })
      .exec();

    const variantesPorDestino = await this.generarVariantesCaption(
      trabajo,
      destinos,
      dto.caption,
      dto.tono,
    );

    // updateOne condicionado al estado, no save(): entre la lectura y acá se
    // espera a OpenAI varios segundos, y un destino que el liberador soltó (o
    // se publicó) en ese lapso no puede quedar con el caption pisado. El que
    // no matchea no se cuenta como actualizado ni registra usos.
    const actualizados: DestinoDocument[] = [];
    for (const destino of destinos) {
      const caption = variantesPorDestino.get(destino.id) ?? dto.caption;
      const resultado = await this.destinoModel
        .updateOne(
          { _id: destino._id, estado: { $in: ['borrador', 'programado'] } },
          { $set: { caption, hashtags: dto.hashtags } },
        )
        .exec();
      if (resultado.matchedCount === 0) {
        continue;
      }
      destino.caption = caption;
      destino.hashtags = dto.hashtags;
      actualizados.push(destino);
      void this.hashtagsService.registrarUsos(destino.hashtags).catch(() => {});
    }

    return actualizados;
  }

  // Reescribe el caption base por IA para cada destino (render+red) en vez de copiarlo
  // literal — mismo mensaje de fondo, redacción distinta por destino, tono ajustado a
  // la red. Nunca bloquea el bulk-edit: si la IA falla total o parcialmente, ese/esos
  // destinos quedan afuera del Map y aplicarCaptionMasivo cae al caption literal para
  // ellos (ver ?? dto.caption arriba).
  private async generarVariantesCaption(
    trabajo: TrabajoDocument,
    destinos: DestinoDocument[],
    captionBase: string,
    tono?: 'serio' | 'informal',
  ): Promise<Map<string, string>> {
    if (destinos.length === 0) {
      return new Map();
    }

    const paginaIds = [...new Set(destinos.map((d) => d.pagina_id.toString()))];
    const paginas = await this.paginaModel
      .find({ _id: { $in: paginaIds.map((id) => new Types.ObjectId(id)) } })
      .exec();
    const paginasPorId = new Map(paginas.map((p) => [p._id.toString(), p]));

    const destinosParaCaption: DestinoParaCaption[] = destinos.map((destino) => {
      const pagina = paginasPorId.get(destino.pagina_id.toString());
      return {
        destinoId: destino.id,
        paginaNombre: pagina?.nombre ?? '',
        lineaEditorial: pagina?.linea_editorial,
        publico: pagina?.publico,
        region: pagina?.region,
        plataforma: destino.plataforma,
      };
    });

    try {
      const resultado = await this.textosIaService.generarVariacionesCaption(
        captionBase,
        trabajo.contexto,
        destinosParaCaption,
        tono,
      );
      return new Map(
        resultado.generados.map((g) => [g.destinoId, g.caption]),
      );
    } catch {
      // Falla total de la IA: Map vacío — todos los destinos caen al fallback
      // literal en aplicarCaptionMasivo.
      return new Map();
    }
  }

  async publicarDestino(
    trabajoId: string,
    destinoId: string,
    usuario: JwtPayload,
  ): Promise<DestinoDocument> {
    const { destino, trabajo } = await this.verificarOwnershipPorDestino(
      trabajoId,
      destinoId,
      usuario,
    );

    if (destino.estado === 'programado' && destino.incluido) {
      return this.publicarProgramadoAhora(destino, trabajo);
    }

    if (destino.estado !== 'borrador' || !destino.incluido) {
      throw new BadRequestException(
        `El destino ${destinoId} no está listo para publicar`,
      );
    }

    await this.transicionarYEncolar(destino, trabajo);
    return destino;
  }

  async publicarRender(
    trabajoId: string,
    renderId: string,
    usuario: JwtPayload,
  ): Promise<DestinoDocument[]> {
    const trabajo = await this.verificarOwnership(trabajoId, usuario);
    this.validarObjectId(renderId, 'Render');

    const renderJob = await this.renderJobModel.findById(renderId).exec();
    if (
      !renderJob ||
      renderJob.trabajo_id.toString() !== trabajo._id.toString()
    ) {
      throw new NotFoundException(
        `Render ${renderId} no encontrado en este trabajo`,
      );
    }

    const destinos = await this.destinoModel
      .find({
        render_id: renderJob._id,
        estado: { $in: ['borrador', 'programado'] },
        incluido: true,
      })
      .exec();

    const publicados: DestinoDocument[] = [];
    for (const destino of destinos) {
      if (destino.estado === 'programado') {
        const reclamado = await this.reclamarYEncolar(destino, trabajo);
        if (reclamado) publicados.push(reclamado);
        continue;
      }
      await this.transicionarYEncolar(destino, trabajo);
      publicados.push(destino);
    }

    return publicados;
  }

  async reintentarDestino(
    trabajoId: string,
    destinoId: string,
    usuario: JwtPayload,
  ): Promise<DestinoDocument> {
    const { destino, trabajo } = await this.verificarOwnershipPorDestino(
      trabajoId,
      destinoId,
      usuario,
    );

    if (destino.estado !== 'error') {
      throw new BadRequestException(`El destino ${destinoId} no está en error`);
    }

    destino.estado = 'borrador';
    await destino.save();
    this.emitirCambio(destino, trabajo);
    return destino;
  }

  async eliminarPublicacion(
    trabajoId: string,
    destinoId: string,
    usuario: JwtPayload,
  ): Promise<DestinoDocument> {
    const { destino, trabajo } = await this.verificarOwnershipPorDestino(
      trabajoId,
      destinoId,
      usuario,
    );

    if (destino.estado !== 'publicado') {
      throw new BadRequestException(
        `El destino ${destinoId} no está publicado`,
      );
    }

    // Instagram no soporta borrar contenido ya publicado vía Graph API —
    // a diferencia de Facebook, un DELETE /{media-id} siempre vuelve
    // "Unsupported delete request" para Instagram, sea cual sea el token o
    // el tipo de media (post o reel). No tiene sentido intentarlo — bug
    // real visto en producción: el intento fallido quedaba mapeado a un
    // 502 genérico, indistinguible de una falla real de red hacia Meta.
    if (destino.plataforma === 'instagram') {
      throw new BadRequestException(
        'Instagram no permite borrar publicaciones ya hechas vía la API — borrala manualmente desde la app de Instagram si necesitás republicar.',
      );
    }

    const pagina = await this.paginaModel.findById(destino.pagina_id).exec();
    if (!pagina) {
      throw new NotFoundException(
        `Página ${destino.pagina_id.toString()} no encontrada`,
      );
    }

    const pageToken = await this.metaGraphClient.obtenerTokenDePagina(
      pagina.fb_page_id,
    );

    try {
      await this.metaGraphClient.eliminarPublicacion(
        destino.external_post_id as string,
        pageToken,
      );
    } catch (error) {
      throw new BadGatewayException(
        error instanceof MetaGraphClientError
          ? error.message
          : 'No se pudo eliminar la publicación por un error interno.',
      );
    }

    destino.estado = 'borrador';
    destino.external_post_id = undefined;
    destino.post_url = undefined;
    destino.error_message = undefined;
    await destino.save();
    this.emitirCambio(destino, trabajo);
    return destino;
  }

  async listarDestinos(
    trabajoId: string,
    usuario: JwtPayload,
  ): Promise<DestinoDocument[]> {
    const trabajo = await this.verificarOwnership(trabajoId, usuario);
    const renders = await this.renderJobModel
      .find({ trabajo_id: trabajo._id })
      .exec();
    const renderIds = renders.map((r) => r._id);
    return this.destinoModel.find({ render_id: { $in: renderIds } }).exec();
  }

  construirUrlPublica(renderId: string): string {
    const secret = this.configService.get<string>('MEDIA_URL_SECRET') ?? '';
    const baseUrl =
      this.configService.get<string>('ORCHESTRATOR_PUBLIC_URL') ?? '';
    const { exp, sig } = firmarMedia(renderId, secret);
    return `${baseUrl}/renders/${renderId}/media-publico?exp=${exp}&sig=${sig}`;
  }

  private validarObjectId(id: string, entidad: string): void {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException(`${entidad} ${id} no encontrado`);
    }
  }

  // Público: también lo usa ProgramacionMetaService.
  async verificarOwnership(
    trabajoId: string,
    usuario: JwtPayload,
  ): Promise<TrabajoDocument> {
    this.validarObjectId(trabajoId, 'Trabajo');
    const trabajo = await this.trabajoModel.findById(trabajoId).exec();
    if (!trabajo) {
      throw new NotFoundException(`Trabajo ${trabajoId} no encontrado`);
    }
    if (
      usuario.rol !== 'admin' &&
      trabajo.usuario_id.toString() !== usuario.sub
    ) {
      throw new ForbiddenException(
        'No podés publicar un trabajo que no es tuyo',
      );
    }
    return trabajo;
  }

  // Público: también lo usa ProgramacionMetaService.
  async verificarOwnershipPorDestino(
    trabajoId: string,
    destinoId: string,
    usuario: JwtPayload,
  ): Promise<{ destino: DestinoDocument; trabajo: TrabajoDocument }> {
    const trabajo = await this.verificarOwnership(trabajoId, usuario);
    this.validarObjectId(destinoId, 'Destino');

    const destino = await this.destinoModel.findById(destinoId).exec();
    if (!destino) {
      throw new NotFoundException(`Destino ${destinoId} no encontrado`);
    }

    const renderJob = await this.renderJobModel
      .findById(destino.render_id)
      .exec();
    if (
      !renderJob ||
      renderJob.trabajo_id.toString() !== trabajo._id.toString()
    ) {
      throw new NotFoundException(
        `Destino ${destinoId} no encontrado en este trabajo`,
      );
    }

    return { destino, trabajo };
  }

  private async crearBorradorSiNoExiste(
    renderId: Types.ObjectId,
    paginaId: Types.ObjectId,
    plataforma: 'facebook' | 'instagram',
    tipoTrabajo: 'video' | 'imagen',
    caption = '',
    hashtags: string[] = [],
  ): Promise<DestinoDocument | null> {
    const existente = await this.destinoModel
      .findOne({ render_id: renderId, plataforma })
      .exec();

    if (existente) {
      return existente;
    }

    try {
      return await this.destinoModel.create({
        render_id: renderId,
        pagina_id: paginaId,
        plataforma,
        estado: 'borrador',
        incluido: true,
        // Reel por defecto — solo válido para video; una imagen nunca
        // puede ser reel (ver editarDestino más arriba), así que ese caso
        // se queda en 'post'.
        tipo_publicacion: tipoTrabajo === 'video' ? 'reel' : 'post',
        intentos: 0,
        caption,
        hashtags,
      });
    } catch (error) {
      if (!this.esErrorDeDuplicado(error)) {
        throw error;
      }
      // Carrera real entre dos llamadas concurrentes a /preparar: la otra
      // ya creó el Destino entre nuestro findOne y este create — el índice
      // único (render_id, plataforma) es la última línea de defensa,
      // tratamos esto como éxito idempotente, no como error.
      return this.destinoModel.findOne({ render_id: renderId, plataforma }).exec();
    }
  }

  private esErrorDeDuplicado(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: number }).code === 11000
    );
  }

  // Público: también lo usa ProgramacionMetaService.
  emitirCambio(destino: DestinoDocument, trabajo: TrabajoDocument): void {
    void this.renderEventsGateway.emitirCambioPublicacion({
      trabajoId: trabajo.id,
      destinoId: destino.id,
      renderId: destino.render_id.toString(),
      paginaId: destino.pagina_id.toString(),
      plataforma: destino.plataforma,
      estado: destino.estado,
      usuarioId: trabajo.usuario_id.toString(),
      externalPostId: destino.external_post_id,
      postUrl: destino.post_url,
      errorMessage: destino.error_message,
      // programado_para se conserva tras liberar (registro de la hora prevista):
      // solo viaja mientras el destino sigue programado, si no un evento
      // posterior (borrador tras reintentar) llevaría una hora vieja.
      programadoPara:
        destino.estado === 'programado' ? destino.programado_para?.toISOString() : undefined,
    });
  }

  private async transicionarYEncolar(
    destino: DestinoDocument,
    trabajo: TrabajoDocument,
    delayMs = 0,
  ): Promise<void> {
    destino.estado = 'pendiente';
    await destino.save();
    this.emitirCambio(destino, trabajo);
    await this.publishQueueService.enqueue(destino.id, delayMs);
  }

  // "Publicar ahora" sobre un programado. Atómico contra el liberador: si el
  // cron ya lo soltó entre la lectura y este update, no se encola dos veces.
  private async publicarProgramadoAhora(
    destino: DestinoDocument,
    trabajo: TrabajoDocument,
  ): Promise<DestinoDocument> {
    const reclamado = await this.reclamarYEncolar(destino, trabajo);
    if (!reclamado) {
      throw new ConflictException(`El destino ${destino.id} ya no está programado`);
    }
    return reclamado;
  }

  private async reclamarYEncolar(
    destino: DestinoDocument,
    trabajo: TrabajoDocument,
  ): Promise<DestinoDocument | null> {
    const reclamado = await reclamarProgramado<DestinoDocument>(this.destinoModel, {
      _id: destino._id,
    });
    if (!reclamado) {
      return null;
    }
    this.emitirCambio(reclamado, trabajo);
    await this.publishQueueService.enqueue(reclamado.id);
    return reclamado;
  }

  // Publicar "todo el trabajo" puede tocar hasta ~49 páginas de una — mandar
  // ese contenido casi idéntico a tantas páginas administradas por el mismo
  // System User en el mismo instante es justo el patrón que los sistemas de
  // integridad de Meta asocian a spam/comportamiento inauténtico coordinado
  // (no tira un error de la API, reduce el alcance del post en silencio).
  // Espaciar el encolado entre páginas no elimina el riesgo pero lo baja —
  // ver Automatizacion/CLAUDE.md sección 6.
  private calcularDelayEscalonado(indice: number): number {
    const espaciadoBaseMs = Number(
      this.configService.get<string>('PUBLICACION_ESPACIADO_MS') ?? '20000',
    );
    const jitterMs = Math.floor(Math.random() * espaciadoBaseMs * 0.5);
    return indice * espaciadoBaseMs + jitterMs;
  }
}
