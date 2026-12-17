import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import {
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Model, QueryFilter, Types } from 'mongoose';
import { Server, Socket } from 'socket.io';
import { JwtPayload } from '../auth/jwt.strategy';
import {
  RenderJob,
  RenderJobDocument,
  RenderJobEstado,
} from '../trabajos/render-job.schema';
import { Trabajo, TrabajoDocument } from '../trabajos/trabajo.schema';
import { Destino, DestinoDocument } from '../publicaciones/destino.schema';
import { DestinoWordpressEstado } from '../notas-prensa/destino-wordpress.schema';
import { DestinoColumnaEstado } from '../opinion/destino-columna.schema';

export interface RenderEstadoCambio {
  trabajoId: string;
  renderId: string;
  estado: string;
}

export interface ProgresoTrabajoEvent {
  trabajoId: string;
  completados: number;
  total: number;
  estadoGeneral:
    | 'generando_textos'
    | 'procesando'
    | 'completo'
    | 'error_generando_textos'
    | 'descargando'
    | 'error_descarga';
  errorMensaje?: string;
}

export interface PublicacionEstadoCambio {
  trabajoId: string;
  destinoId: string;
  renderId: string;
  paginaId: string;
  plataforma: 'facebook' | 'instagram';
  estado: 'borrador' | 'programado' | 'pendiente' | 'publicando' | 'publicado' | 'error';
  usuarioId?: string;
  externalPostId?: string;
  postUrl?: string;
  errorMessage?: string;
  programadoPara?: string;
}

export interface ProgresoPublicacionesEvent {
  trabajoId: string;
  contexto: string;
  publicando: number;
}

export interface NotaWordpressEstadoCambio {
  notaId: string;
  destinoId: string;
  paginaId: string;
  estado: DestinoWordpressEstado;
  usuarioId?: string;
  wpPostId?: number;
  wpPostUrl?: string;
  errorMessage?: string;
  programadoPara?: string;
}

export interface ColumnaEstadoCambio {
  columnaId: string;
  destinoId: string;
  paginaId: string;
  estado: DestinoColumnaEstado;
  usuarioId?: string;
  wpPostId?: number;
  wpPostUrl?: string;
  errorMessage?: string;
  programadoPara?: string;
}

const ESTADOS_TERMINALES: RenderJobEstado[] = [
  'listo',
  'error',
  'aceptado',
  'descartado',
  'guardado',
];

@Injectable()
@WebSocketGateway({ cors: { origin: process.env.FRONTEND_URL ?? true } })
export class RenderEventsGateway implements OnGatewayConnection {
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(RenderEventsGateway.name);

  constructor(
    private readonly jwtService: JwtService,
    @InjectModel(Trabajo.name)
    private readonly trabajoModel: Model<TrabajoDocument>,
    @InjectModel(RenderJob.name)
    private readonly renderJobModel: Model<RenderJobDocument>,
    @InjectModel(Destino.name)
    private readonly destinoModel: Model<DestinoDocument>,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    const token =
      (client.handshake.auth?.token as string | undefined) ??
      (client.handshake.query.token as string | undefined);
    if (!token) {
      client.disconnect();
      return;
    }

    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(token);
    } catch {
      client.disconnect();
      return;
    }

    const trabajoIdQuery = client.handshake.query.trabajoId;
    const trabajoId =
      typeof trabajoIdQuery === 'string' && trabajoIdQuery.length > 0
        ? trabajoIdQuery
        : undefined;

    if (trabajoId) {
      const trabajo = await this.trabajoModel.findById(trabajoId).exec();
      if (!trabajo) {
        client.disconnect();
        return;
      }

      if (
        payload.rol !== 'admin' &&
        trabajo.usuario_id.toString() !== payload.sub
      ) {
        client.disconnect();
        return;
      }

      client.join(this.roomTrabajo(trabajoId));
      return;
    }

    client.join(
      payload.rol === 'admin'
        ? this.roomAdmin()
        : this.roomUsuario(payload.sub),
    );

    await this.emitirSnapshot(client, payload);
  }

  @SubscribeMessage('suscribirTrabajo')
  suscribirTrabajo(client: Socket, trabajoId: string): void {
    client.join(this.roomTrabajo(trabajoId));
  }

  async emitirCambioEstado(cambio: RenderEstadoCambio): Promise<void> {
    this.server
      .to(this.roomTrabajo(cambio.trabajoId))
      .emit('renderActualizado', cambio);

    try {
      await this.emitirProgreso(cambio.trabajoId);
    } catch (error) {
      this.logger.error(
        `No se pudo emitir progresoTrabajo para el trabajo ${cambio.trabajoId}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  async emitirCambioPublicacion(cambio: PublicacionEstadoCambio): Promise<void> {
    this.server.to(this.roomTrabajo(cambio.trabajoId)).emit(
      'publicacionActualizada',
      cambio,
    );
    if (cambio.usuarioId) {
      this.server
        .to(this.roomUsuario(cambio.usuarioId))
        .emit('publicacionActualizada', cambio);
    }
    this.server.to(this.roomAdmin()).emit('publicacionActualizada', cambio);

    if (!cambio.trabajoId) {
      return;
    }
    try {
      await this.emitirProgresoPublicaciones(cambio.trabajoId);
    } catch (error) {
      this.logger.error(
        `No se pudo emitir progresoPublicaciones para el trabajo ${cambio.trabajoId}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  emitirCambioNotaWordpress(cambio: NotaWordpressEstadoCambio): void {
    if (cambio.usuarioId) {
      this.server.to(this.roomUsuario(cambio.usuarioId)).emit(
        'notaWordpressActualizada',
        cambio,
      );
    }
    this.server.to(this.roomAdmin()).emit('notaWordpressActualizada', cambio);
  }

  emitirCambioColumna(cambio: ColumnaEstadoCambio): void {
    if (cambio.usuarioId) {
      this.server.to(this.roomUsuario(cambio.usuarioId)).emit('columnaActualizada', cambio);
    }
    this.server.to(this.roomAdmin()).emit('columnaActualizada', cambio);
  }

  private async emitirProgresoPublicaciones(trabajoId: string): Promise<void> {
    const trabajo = await this.trabajoModel.findById(trabajoId).exec();
    if (!trabajo) {
      return;
    }
    const progreso = await this.calcularProgresoPublicaciones(trabajo);
    this.server
      .to(this.roomUsuario(trabajo.usuario_id.toString()))
      .emit('progresoPublicaciones', progreso);
    this.server.to(this.roomAdmin()).emit('progresoPublicaciones', progreso);
  }

  private async calcularProgresoPublicaciones(
    trabajo: TrabajoDocument,
  ): Promise<ProgresoPublicacionesEvent> {
    const renders = await this.renderJobModel
      .find({ trabajo_id: trabajo._id })
      .select('_id')
      .exec();
    const renderIds = renders.map((r) => r._id);
    const publicando = await this.destinoModel
      .countDocuments({ render_id: { $in: renderIds }, estado: 'publicando' })
      .exec();
    return {
      trabajoId: trabajo.id,
      contexto: trabajo.contexto,
      publicando,
    };
  }

  async obtenerPublicacionesEnProgreso(
    usuario: JwtPayload,
  ): Promise<ProgresoPublicacionesEvent[]> {
    const resultados = await this.destinoModel.aggregate<{
      _id: Types.ObjectId;
      contexto: string;
      publicando: number;
    }>([
      { $match: { estado: 'publicando' } },
      {
        $lookup: {
          from: 'renders',
          localField: 'render_id',
          foreignField: '_id',
          as: 'renderJob',
        },
      },
      { $unwind: '$renderJob' },
      {
        $lookup: {
          from: 'trabajos',
          localField: 'renderJob.trabajo_id',
          foreignField: '_id',
          as: 'trabajo',
        },
      },
      { $unwind: '$trabajo' },
      ...(usuario.rol === 'admin'
        ? []
        : [
            {
              $match: {
                'trabajo.usuario_id': new Types.ObjectId(usuario.sub),
              },
            },
          ]),
      {
        $group: {
          _id: '$trabajo._id',
          contexto: { $first: '$trabajo.contexto' },
          publicando: { $sum: 1 },
        },
      },
    ]);

    return resultados.map((r) => ({
      trabajoId: r._id.toString(),
      contexto: r.contexto,
      publicando: r.publicando,
    }));
  }

  private async emitirProgreso(trabajoId: string): Promise<void> {
    const trabajo = await this.trabajoModel.findById(trabajoId).exec();
    if (!trabajo) {
      return;
    }

    const progreso = await this.calcularProgreso(trabajo);

    this.server
      .to(this.roomTrabajo(trabajoId))
      .emit('progresoTrabajo', progreso);
    this.server
      .to(this.roomUsuario(trabajo.usuario_id.toString()))
      .emit('progresoTrabajo', progreso);
    this.server.to(this.roomAdmin()).emit('progresoTrabajo', progreso);
  }

  private async emitirSnapshot(
    client: Socket,
    payload: JwtPayload,
  ): Promise<void> {
    try {
      const filtro: QueryFilter<TrabajoDocument> =
        payload.rol === 'admin'
          ? {
              estado_general: {
                $in: ['generando_textos', 'procesando', 'descargando'],
              },
            }
          : {
              estado_general: {
                $in: ['generando_textos', 'procesando', 'descargando'],
              },
              usuario_id: new Types.ObjectId(payload.sub),
            };

      const trabajos = await this.trabajoModel.find(filtro).exec();
      for (const trabajo of trabajos) {
        const progreso = await this.calcularProgreso(trabajo);
        client.emit('progresoTrabajo', progreso);
      }
    } catch (error) {
      this.logger.error(
        `No se pudo emitir el snapshot inicial de progreso para el usuario ${payload.sub}`,
        error instanceof Error ? error.stack : undefined,
      );
    }

    try {
      const publicaciones = await this.obtenerPublicacionesEnProgreso(payload);
      for (const progreso of publicaciones) {
        client.emit('progresoPublicaciones', progreso);
      }
    } catch (error) {
      this.logger.error(
        `No se pudo emitir el snapshot inicial de progresoPublicaciones para el usuario ${payload.sub}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  private async calcularProgreso(
    trabajo: TrabajoDocument,
  ): Promise<ProgresoTrabajoEvent> {
    if (trabajo.estado_general === 'generando_textos') {
      return {
        trabajoId: trabajo.id,
        completados: 0,
        total: 0,
        estadoGeneral: 'generando_textos',
      };
    }
    if (trabajo.estado_general === 'error_generando_textos') {
      return {
        trabajoId: trabajo.id,
        completados: 0,
        total: 0,
        estadoGeneral: 'error_generando_textos',
        errorMensaje: trabajo.error_mensaje,
      };
    }
    if (trabajo.estado_general === 'descargando') {
      return {
        trabajoId: trabajo.id,
        completados: 0,
        total: 0,
        estadoGeneral: 'descargando',
      };
    }
    if (trabajo.estado_general === 'error_descarga') {
      return {
        trabajoId: trabajo.id,
        completados: 0,
        total: 0,
        estadoGeneral: 'error_descarga',
        errorMensaje: trabajo.error_mensaje,
      };
    }

    const total = await this.renderJobModel
      .countDocuments({ trabajo_id: trabajo._id })
      .exec();
    const completados = await this.renderJobModel
      .countDocuments({
        trabajo_id: trabajo._id,
        estado: { $in: ESTADOS_TERMINALES },
      })
      .exec();

    return {
      trabajoId: trabajo.id,
      completados,
      total,
      estadoGeneral: completados === total ? 'completo' : 'procesando',
    };
  }

  private roomTrabajo(trabajoId: string): string {
    return `trabajo:${trabajoId}`;
  }

  private roomUsuario(usuarioId: string): string {
    return `usuario:${usuarioId}`;
  }

  private roomAdmin(): string {
    return 'admin:progreso';
  }
}
