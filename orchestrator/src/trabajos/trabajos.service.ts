import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { JwtPayload } from '../auth/jwt.strategy';
import {
  ListadoPaginado,
  LISTADO_LIMIT_DEFAULT,
  LISTADO_LIMIT_MAX,
  normalizarPaginacion,
  PaginacionOpciones,
} from '../common/paginacion.util';
import { DownloadQueueService } from '../download-queue/download-queue.service';
import { detectarPlataforma } from '../download-queue/plataforma.util';
import { Pagina, PaginaDocument } from '../paginas/pagina.schema';
import {
  Destino,
  DestinoDocument,
  DestinoEstado,
} from '../publicaciones/destino.schema';
import {
  ProgramacionDirecta,
  PublicacionesService,
} from '../publicaciones/publicaciones.service';
import { cancelarProgramados } from '../programacion/destinos-programables';
import { VentanaEntrada } from '../programacion/repartir-en-ventana';
import { RenderQueueService } from '../queue/render-queue.service';
import { TextosQueueService } from '../textos-queue/textos-queue.service';
import {
  RenderJob,
  RenderJobDocument,
  RenderJobEstado,
} from './render-job.schema';
import { Trabajo, TrabajoDocument } from './trabajo.schema';

export interface CrearTrabajoInput {
  usuarioId: string;
  inputPath: string;
  tipo: 'video' | 'imagen';
  contexto: string;
  paginasIds: string[];
  modoRender?: 'normal' | 'ventana';
  tono?: 'serio' | 'informal';
}

export interface CrearTrabajoDirectoInput {
  usuarioId: string;
  inputPath: string;
  tipo: 'video' | 'imagen';
  paginasIds: string[];
  captionCompartido: string;
  hashtagsCompartidos: string[];
  overridesPorPagina: Record<string, { caption?: string; hashtags?: string[] }>;
  // Presente = los destinos nacen 'programado' dentro de la ventana en vez de
  // publicarse en el momento (ver programacion/).
  ventana?: VentanaEntrada;
}

type DecisionEstado = Extract<
  RenderJobEstado,
  'aceptado' | 'descartado' | 'guardado'
>;

export interface ResumenPublicacionesTrabajo {
  trabajo_id: string;
  contexto: string;
  tipo: 'video' | 'imagen';
  createdAt: Date;
  destinos_resumen: { total: number } & Record<DestinoEstado, number>;
}

const ESTADOS_DESTINO: DestinoEstado[] = [
  'borrador',
  'programado',
  'pendiente',
  'publicando',
  'publicado',
  'error',
];

@Injectable()
export class TrabajosService {
  constructor(
    @InjectModel(Trabajo.name)
    private readonly trabajoModel: Model<TrabajoDocument>,
    @InjectModel(RenderJob.name)
    private readonly renderJobModel: Model<RenderJobDocument>,
    @InjectModel(Pagina.name)
    private readonly paginaModel: Model<PaginaDocument>,
    @InjectModel(Destino.name)
    private readonly destinoModel: Model<DestinoDocument>,
    private readonly renderQueueService: RenderQueueService,
    private readonly textosQueueService: TextosQueueService,
    private readonly publicacionesService: PublicacionesService,
    private readonly downloadQueueService: DownloadQueueService,
  ) {}

  async crear(input: CrearTrabajoInput): Promise<TrabajoDocument> {
    const trabajo = await this.trabajoModel.create({
      usuario_id: new Types.ObjectId(input.usuarioId),
      input_path: input.inputPath,
      tipo: input.tipo,
      contexto: input.contexto,
      paginas_ids: input.paginasIds.map((id) => new Types.ObjectId(id)),
      estado_general: 'generando_textos',
      modo_render: input.modoRender ?? 'normal',
      tono: input.tono ?? 'informal',
    });

    try {
      await this.textosQueueService.enqueue(trabajo.id);
    } catch {
      await this.trabajoModel.deleteOne({ _id: trabajo._id }).exec();
      throw new ServiceUnavailableException(
        'No se pudo encolar la generación de textos. Intentá de nuevo en unos segundos.',
      );
    }

    return trabajo;
  }

  // "Publicación directa" (Trabajo.modo: 'directo'): el archivo se publica
  // tal cual, sin pasar por render-service. Los RenderJob se crean ya
  // 'aceptado' (output_path = el archivo subido) para reusar sin cambios el
  // resto del pipeline (job-detail, WebSocket, descarga) — nunca se encola
  // nada en RenderQueueService.
  async crearDirecto(
    input: CrearTrabajoDirectoInput,
  ): Promise<TrabajoDocument> {
    const paginas = await this.paginaModel
      .find({
        _id: { $in: input.paginasIds.map((id) => new Types.ObjectId(id)) },
      })
      .exec();
    if (paginas.length !== input.paginasIds.length) {
      throw new NotFoundException('Una o más páginas no existen');
    }
    for (const pagina of paginas) {
      if (!pagina.fb_page_id && !pagina.ig_business_id) {
        throw new BadRequestException(
          `La página ${pagina.nombre} no tiene ninguna red configurada para publicar`,
        );
      }
    }

    // Antes de crear nada: una ventana inválida tiene que ser un 400 con su
    // mensaje, no el 503 genérico con que el catch de abajo cubre un fallo
    // de la cola.
    const programacion = this.programacionDirecta(input.ventana);
    if (programacion) {
      this.publicacionesService.validarVentanaDirecta(paginas, programacion);
    }

    const trabajo = await this.trabajoModel.create({
      usuario_id: new Types.ObjectId(input.usuarioId),
      input_path: input.inputPath,
      tipo: input.tipo,
      // No hay un campo de "texto a overlayear" en este flujo (no hay
      // overlay) — el caption compartido cumple el mismo rol descriptivo
      // que contexto en el resto de la UI (Mis Trabajos, zip de
      // descarga masiva). Sin relación con el "contexto para la IA" del
      // modo linea_grafica — este modo nunca pasa por generación de textos.
      contexto: input.captionCompartido,
      paginas_ids: input.paginasIds.map((id) => new Types.ObjectId(id)),
      // 'completo' desde el arranque: los RenderJob nacen ya 'aceptado' y NO
      // se encola nada, y el único lugar que mueve `estado_general` a
      // 'completo' es el processor de render (actualizarEstadoGeneral). Con
      // 'procesando' el trabajo quedaba atascado para siempre — bug real:
      // en producción los 3 trabajos directos que existían estaban los 3
      // colgados así desde el 2026-07-31. Lo que falta después de esto es la
      // publicación, que tiene su propio estado por Destino.
      estado_general: 'completo',
      modo: 'directo',
    });

    const renders = await this.renderJobModel.insertMany(
      input.paginasIds.map((paginaId) => ({
        trabajo_id: trabajo._id,
        pagina_id: new Types.ObjectId(paginaId),
        estado: 'aceptado',
        output_path: input.inputPath,
      })),
    );

    try {
      await this.publicacionesService.prepararYPublicarDirecto(
        trabajo,
        renders,
        input.captionCompartido,
        input.hashtagsCompartidos,
        input.overridesPorPagina,
        programacion,
      );
    } catch {
      await this.renderJobModel.deleteMany({ trabajo_id: trabajo._id }).exec();
      await this.trabajoModel.deleteOne({ _id: trabajo._id }).exec();
      throw new ServiceUnavailableException(
        'No se pudo encolar la publicación. Intentá de nuevo en unos segundos.',
      );
    }

    return trabajo;
  }

  // "Descarga por URL" (Trabajo.estado_general: 'descargando'): el trabajo
  // nace sin input_path — el DownloadQueueService worker baja el video
  // (yt-dlp) y recién ahí setea input_path + dispara el resto del pipeline
  // (generación de textos para linea_grafica, publicación directa para
  // directo). Mirror de crear()/crearDirecto() pero a partir de una URL en
  // vez de un archivo ya subido.
  async crearDesdeUrl(input: {
    usuarioId: string;
    url: string;
    contexto: string;
    paginasIds: string[];
    modoRender?: 'normal' | 'ventana';
    tono?: 'serio' | 'informal';
  }): Promise<TrabajoDocument> {
    const plataforma = detectarPlataforma(input.url);
    if (!plataforma) {
      throw new BadRequestException(
        'El link no es de TikTok, Facebook ni Instagram.',
      );
    }

    const trabajo = await this.trabajoModel.create({
      usuario_id: new Types.ObjectId(input.usuarioId),
      tipo: 'video',
      contexto: input.contexto,
      paginas_ids: input.paginasIds.map((id) => new Types.ObjectId(id)),
      estado_general: 'descargando',
      modo: 'linea_grafica',
      modo_render: input.modoRender ?? 'normal',
      tono: input.tono ?? 'informal',
      origen_url: input.url,
      plataforma_origen: plataforma,
    });

    try {
      await this.downloadQueueService.enqueue({
        trabajoId: trabajo.id,
        url: input.url,
        modo: 'linea_grafica',
      });
    } catch {
      await this.trabajoModel.deleteOne({ _id: trabajo._id }).exec();
      throw new ServiceUnavailableException(
        'No se pudo encolar la descarga. Intentá de nuevo en unos segundos.',
      );
    }

    return trabajo;
  }

  async crearDirectoDesdeUrl(input: {
    usuarioId: string;
    url: string;
    paginasIds: string[];
    captionCompartido: string;
    hashtagsCompartidos: string[];
    overridesPorPagina?: Record<
      string,
      { caption?: string; hashtags?: string[] }
    >;
    ventana?: VentanaEntrada;
  }): Promise<TrabajoDocument> {
    const plataforma = detectarPlataforma(input.url);
    if (!plataforma) {
      throw new BadRequestException(
        'El link no es de TikTok, Facebook ni Instagram.',
      );
    }

    const paginas = await this.paginaModel
      .find({
        _id: { $in: input.paginasIds.map((id) => new Types.ObjectId(id)) },
      })
      .exec();
    if (paginas.length !== input.paginasIds.length) {
      throw new NotFoundException('Una o más páginas no existen');
    }
    for (const pagina of paginas) {
      if (!pagina.fb_page_id && !pagina.ig_business_id) {
        throw new BadRequestException(
          `La página ${pagina.nombre} no tiene ninguna red configurada para publicar`,
        );
      }
    }

    // Se valida al pedir, con el instante del pedido — el mismo que viaja en
    // el job y contra el que se reparte cuando la descarga termine.
    const programacion = this.programacionDirecta(input.ventana);
    if (programacion) {
      this.publicacionesService.validarVentanaDirecta(paginas, programacion);
    }

    const trabajo = await this.trabajoModel.create({
      usuario_id: new Types.ObjectId(input.usuarioId),
      tipo: 'video',
      contexto: input.captionCompartido,
      paginas_ids: input.paginasIds.map((id) => new Types.ObjectId(id)),
      estado_general: 'descargando',
      modo: 'directo',
      origen_url: input.url,
      plataforma_origen: plataforma,
    });

    try {
      await this.downloadQueueService.enqueue({
        trabajoId: trabajo.id,
        url: input.url,
        modo: 'directo',
        captionCompartido: input.captionCompartido,
        hashtagsCompartidos: input.hashtagsCompartidos,
        overridesPorPagina: input.overridesPorPagina,
        programacion: programacion && {
          inicio: programacion.ventana.inicio.toISOString(),
          fin: programacion.ventana.fin.toISOString(),
          solicitadaEn: programacion.solicitadaEn.toISOString(),
        },
      });
    } catch {
      await this.trabajoModel.deleteOne({ _id: trabajo._id }).exec();
      throw new ServiceUnavailableException(
        'No se pudo encolar la descarga. Intentá de nuevo en unos segundos.',
      );
    }

    return trabajo;
  }

  private programacionDirecta(
    ventana?: VentanaEntrada,
  ): ProgramacionDirecta | undefined {
    return ventana ? { ventana, solicitadaEn: new Date() } : undefined;
  }

  async decidirRender(
    renderId: string,
    usuario: JwtPayload,
    estado: DecisionEstado,
  ): Promise<RenderJobDocument> {
    const renderJob = await this.renderJobModel.findById(renderId).exec();
    if (!renderJob) {
      throw new NotFoundException(`Render ${renderId} no encontrado`);
    }

    const trabajo = await this.trabajoModel
      .findById(renderJob.trabajo_id)
      .exec();
    if (!trabajo) {
      throw new NotFoundException(
        `Trabajo ${renderJob.trabajo_id.toString()} no encontrado`,
      );
    }

    if (
      usuario.rol !== 'admin' &&
      trabajo.usuario_id.toString() !== usuario.sub
    ) {
      throw new ForbiddenException(
        'No podés decidir sobre un render que no es tuyo',
      );
    }

    const estadoAnterior = renderJob.estado;
    renderJob.estado = estado;
    await renderJob.save();

    // Un render que deja de estar 'aceptado' no puede publicarse: sus destinos
    // programados vuelven a borrador. Si no, el liberador los suelta igual y
    // publish.processor solo mira que el render exista. Atómico por destino
    // (condicionado a 'programado'): el que el liberador ya reclamó no se toca.
    if (estadoAnterior === 'aceptado' && estado !== 'aceptado') {
      const cancelados = await cancelarProgramados<DestinoDocument>(
        this.destinoModel,
        { render_id: renderJob._id },
        'borrador',
      );
      for (const destino of cancelados) {
        this.publicacionesService.emitirCambio(destino, trabajo);
      }
    }
    return renderJob;
  }

  // Retro-compatible: sin `page` devuelve el array plano de siempre (el
  // frontend deployado lo espera así); el objeto paginado solo a pedido.
  async listarPorUsuario(
    usuario: JwtPayload,
    opciones: PaginacionOpciones = {},
  ): Promise<Trabajo[] | ListadoPaginado<Trabajo>> {
    const filtro =
      usuario.rol === 'admin'
        ? {}
        : { usuario_id: new Types.ObjectId(usuario.sub) };

    const query = this.trabajoModel.find(filtro).sort({ createdAt: -1 });

    const paginado = opciones.page !== undefined;
    if (!paginado) {
      return query.lean<Trabajo[]>().exec();
    }
    const page = Math.max(1, opciones.page!);
    const limit = Math.min(
      LISTADO_LIMIT_MAX,
      Math.max(1, opciones.limit ?? LISTADO_LIMIT_DEFAULT),
    );
    const total = await this.trabajoModel.countDocuments(filtro).exec();
    const items = await query
      .skip((page - 1) * limit)
      .limit(limit)
      .lean<Trabajo[]>()
      .exec();
    return { items, total, page, limit };
  }

  async obtenerRenderParaPreview(
    renderId: string,
    usuario: JwtPayload,
  ): Promise<RenderJobDocument> {
    const renderJob = await this.renderJobModel.findById(renderId).exec();
    if (!renderJob) {
      throw new NotFoundException(`Render ${renderId} no encontrado`);
    }

    const trabajo = await this.trabajoModel
      .findById(renderJob.trabajo_id)
      .exec();
    if (!trabajo) {
      throw new NotFoundException(
        `Trabajo ${renderJob.trabajo_id.toString()} no encontrado`,
      );
    }

    if (
      usuario.rol !== 'admin' &&
      trabajo.usuario_id.toString() !== usuario.sub
    ) {
      throw new ForbiddenException('No podés ver un render que no es tuyo');
    }

    if (!renderJob.output_path) {
      throw new NotFoundException(
        'El render todavía no tiene un archivo generado.',
      );
    }

    return renderJob;
  }

  async obtenerRenderParaDescarga(
    renderId: string,
    usuario: JwtPayload,
  ): Promise<{
    renderJob: RenderJobDocument;
    trabajo: TrabajoDocument;
    pagina: PaginaDocument;
  }> {
    const renderJob = await this.renderJobModel.findById(renderId).exec();
    if (!renderJob) {
      throw new NotFoundException(`Render ${renderId} no encontrado`);
    }

    const trabajo = await this.trabajoModel
      .findById(renderJob.trabajo_id)
      .exec();
    if (!trabajo) {
      throw new NotFoundException(
        `Trabajo ${renderJob.trabajo_id.toString()} no encontrado`,
      );
    }

    if (
      usuario.rol !== 'admin' &&
      trabajo.usuario_id.toString() !== usuario.sub
    ) {
      throw new ForbiddenException(
        'No podés descargar un render que no es tuyo',
      );
    }

    if (!renderJob.output_path) {
      throw new NotFoundException(
        'El render todavía no tiene un archivo generado.',
      );
    }

    const pagina = await this.paginaModel.findById(renderJob.pagina_id).exec();
    if (!pagina) {
      throw new NotFoundException(
        `Página ${renderJob.pagina_id.toString()} no encontrada`,
      );
    }

    return { renderJob, trabajo, pagina };
  }

  async obtenerConRenders(
    trabajoId: string,
    usuario: JwtPayload,
  ): Promise<{ trabajo: TrabajoDocument; renders: RenderJobDocument[] }> {
    const trabajo = await this.trabajoModel.findById(trabajoId).exec();
    if (!trabajo) {
      throw new NotFoundException(`Trabajo ${trabajoId} no encontrado`);
    }
    if (
      usuario.rol !== 'admin' &&
      trabajo.usuario_id.toString() !== usuario.sub
    ) {
      throw new ForbiddenException('No podés ver un trabajo que no es tuyo');
    }

    const renders = await this.renderJobModel
      .find({ trabajo_id: trabajo._id })
      .exec();
    return { trabajo, renders };
  }

  async obtenerRendersParaDescargaMasiva(
    trabajoId: string,
    usuario: JwtPayload,
  ): Promise<{
    trabajo: TrabajoDocument;
    archivos: { pagina: PaginaDocument; renderJob: RenderJobDocument }[];
  }> {
    const { trabajo, renders } = await this.obtenerConRenders(
      trabajoId,
      usuario,
    );

    const disponibles = renders.filter((render) => !!render.output_path);
    if (disponibles.length === 0) {
      throw new NotFoundException(
        'No hay renders disponibles para descargar en este trabajo.',
      );
    }

    const archivos: {
      pagina: PaginaDocument;
      renderJob: RenderJobDocument;
    }[] = [];
    for (const renderJob of disponibles) {
      const pagina = await this.paginaModel
        .findById(renderJob.pagina_id)
        .exec();
      if (pagina) {
        archivos.push({ pagina, renderJob });
      }
    }

    if (archivos.length === 0) {
      throw new NotFoundException(
        'No hay renders disponibles para descargar en este trabajo.',
      );
    }

    return { trabajo, archivos };
  }

  // Paginación por slice sobre el resultado final (no skip/limit en Mongo):
  // el resumen omite trabajos sin renders, así que una página de Mongo no
  // mapea 1:1 a una página visible. Con decenas de trabajos el costo de
  // calcular todo es trivial; lo que ahorra la paginación acá es payload.
  async listarPublicaciones(
    usuario: JwtPayload,
    opciones: PaginacionOpciones = {},
  ): Promise<
    ResumenPublicacionesTrabajo[] | ListadoPaginado<ResumenPublicacionesTrabajo>
  > {
    const filtro =
      usuario.rol === 'admin'
        ? {}
        : { usuario_id: new Types.ObjectId(usuario.sub) };
    const trabajos = (await this.trabajoModel
      .find(filtro)
      .select('contexto tipo createdAt')
      .sort({ createdAt: -1 })
      .lean()
      .exec()) as unknown as (TrabajoDocument & { createdAt: Date })[];
    if (trabajos.length === 0) {
      return this.responderResumen([], opciones);
    }

    const trabajoIds = trabajos.map((t) => t._id);
    const renders = await this.renderJobModel
      .find({ trabajo_id: { $in: trabajoIds } })
      .select('_id trabajo_id')
      .lean()
      .exec();
    if (renders.length === 0) {
      return this.responderResumen([], opciones);
    }

    const trabajoIdPorRenderId = new Map<string, string>();
    for (const render of renders) {
      trabajoIdPorRenderId.set(
        render._id.toString(),
        render.trabajo_id.toString(),
      );
    }

    const destinos = await this.destinoModel
      .find({ render_id: { $in: renders.map((r) => r._id) } })
      .select('render_id estado')
      .exec();

    const resumenPorTrabajo = new Map<string, Record<DestinoEstado, number>>();
    for (const destino of destinos) {
      const trabajoId = trabajoIdPorRenderId.get(destino.render_id.toString());
      if (!trabajoId) {
        continue;
      }
      if (!resumenPorTrabajo.has(trabajoId)) {
        resumenPorTrabajo.set(trabajoId, this.resumenDestinosVacio());
      }
      resumenPorTrabajo.get(trabajoId)![destino.estado]++;
    }

    const resultado: ResumenPublicacionesTrabajo[] = [];
    for (const trabajo of trabajos) {
      const trabajoId = trabajo._id.toString();
      const porEstado = resumenPorTrabajo.get(trabajoId);
      if (!porEstado) {
        continue;
      }
      const total = ESTADOS_DESTINO.reduce(
        (acc, estado) => acc + porEstado[estado],
        0,
      );
      resultado.push({
        trabajo_id: trabajoId,
        contexto: trabajo.contexto,
        tipo: trabajo.tipo,
        createdAt: trabajo.createdAt,
        destinos_resumen: { total, ...porEstado },
      });
    }
    return this.responderResumen(resultado, opciones);
  }

  private responderResumen(
    resultado: ResumenPublicacionesTrabajo[],
    opciones: PaginacionOpciones,
  ): ResumenPublicacionesTrabajo[] | ListadoPaginado<ResumenPublicacionesTrabajo> {
    if (opciones.page === undefined) {
      return resultado;
    }
    const { page, limit } = normalizarPaginacion(opciones);
    return {
      items: resultado.slice((page - 1) * limit, page * limit),
      total: resultado.length,
      page,
      limit,
    };
  }

  private resumenDestinosVacio(): Record<DestinoEstado, number> {
    return ESTADOS_DESTINO.reduce(
      (acc, estado) => ({ ...acc, [estado]: 0 }),
      {} as Record<DestinoEstado, number>,
    );
  }
}
