import {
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
  asignarHorarios,
  cancelarProgramados,
} from '../programacion/destinos-programables';
import { VentanaEntrada } from '../programacion/repartir-en-ventana';
import { repartirOBadRequest } from '../programacion/ventana-http';
import { RenderJob, RenderJobDocument } from '../trabajos/render-job.schema';
import { TrabajoDocument } from '../trabajos/trabajo.schema';
import { Destino, DestinoDocument } from './destino.schema';
import { PublicacionesService } from './publicaciones.service';

// Un borrador se programa; un programado se reprograma. Cualquier otro estado
// ya salió de nuestras manos.
const ESTADOS_PROGRAMABLES = ['borrador', 'programado'] as const;

@Injectable()
export class ProgramacionMetaService {
  constructor(
    private readonly publicaciones: PublicacionesService,
    @InjectModel(Destino.name) private readonly destinoModel: Model<DestinoDocument>,
    @InjectModel(RenderJob.name) private readonly renderJobModel: Model<RenderJobDocument>,
    private readonly configService: ConfigService,
  ) {}

  async programarTrabajo(
    trabajoId: string,
    usuario: JwtPayload,
    ventana: VentanaEntrada,
  ): Promise<DestinoDocument[]> {
    const trabajo = await this.publicaciones.verificarOwnership(trabajoId, usuario);
    const renderIds = await this.renderIdsDe(trabajo);
    const destinos = await this.destinoModel
      .find({
        render_id: { $in: renderIds },
        estado: { $in: ESTADOS_PROGRAMABLES },
        incluido: true,
      })
      .exec();
    return this.programar(destinos, ventana, trabajo);
  }

  async programarRender(
    trabajoId: string,
    renderId: string,
    usuario: JwtPayload,
    ventana: VentanaEntrada,
  ): Promise<DestinoDocument[]> {
    const trabajo = await this.publicaciones.verificarOwnership(trabajoId, usuario);
    if (!Types.ObjectId.isValid(renderId)) {
      throw new NotFoundException(`Render ${renderId} no encontrado`);
    }
    const render = await this.renderJobModel.findById(renderId).exec();
    if (!render || render.trabajo_id.toString() !== trabajo._id.toString()) {
      throw new NotFoundException(`Render ${renderId} no encontrado en este trabajo`);
    }
    const destinos = await this.destinoModel
      .find({ render_id: render._id, estado: { $in: ESTADOS_PROGRAMABLES }, incluido: true })
      .exec();
    return this.programar(destinos, ventana, trabajo);
  }

  async programarDestino(
    trabajoId: string,
    destinoId: string,
    usuario: JwtPayload,
    fecha: Date,
  ): Promise<DestinoDocument> {
    const { destino, trabajo } = await this.publicaciones.verificarOwnershipPorDestino(
      trabajoId,
      destinoId,
      usuario,
    );
    if (!(ESTADOS_PROGRAMABLES as readonly string[]).includes(destino.estado)) {
      throw new ConflictException(`El destino ${destinoId} ya no se puede programar`);
    }
    if (!destino.incluido) {
      throw new BadRequestException(`El destino ${destinoId} está excluido`);
    }
    const [programado] = await this.programar([destino], { inicio: fecha, fin: fecha }, trabajo);
    if (!programado) {
      throw new ConflictException(`El destino ${destinoId} ya no se puede programar`);
    }
    return programado;
  }

  async cancelarDestino(
    trabajoId: string,
    destinoId: string,
    usuario: JwtPayload,
  ): Promise<DestinoDocument> {
    const { destino, trabajo } = await this.publicaciones.verificarOwnershipPorDestino(
      trabajoId,
      destinoId,
      usuario,
    );
    const [cancelado] = await cancelarProgramados<DestinoDocument>(
      this.destinoModel,
      { _id: destino._id },
      'borrador',
    );
    if (!cancelado) {
      throw new ConflictException(`El destino ${destinoId} no está programado`);
    }
    this.publicaciones.emitirCambio(cancelado, trabajo);
    return cancelado;
  }

  async cancelarTrabajo(trabajoId: string, usuario: JwtPayload): Promise<DestinoDocument[]> {
    const trabajo = await this.publicaciones.verificarOwnership(trabajoId, usuario);
    const renderIds = await this.renderIdsDe(trabajo);
    const cancelados = await cancelarProgramados<DestinoDocument>(
      this.destinoModel,
      { render_id: { $in: renderIds } },
      'borrador',
    );
    for (const destino of cancelados) {
      this.publicaciones.emitirCambio(destino, trabajo);
    }
    return cancelados;
  }

  private async renderIdsDe(trabajo: TrabajoDocument): Promise<Types.ObjectId[]> {
    const renders = await this.renderJobModel.find({ trabajo_id: trabajo._id }).exec();
    return renders.map((r) => r._id as Types.ObjectId);
  }

  private async programar(
    destinos: DestinoDocument[],
    ventana: VentanaEntrada,
    trabajo: TrabajoDocument,
  ): Promise<DestinoDocument[]> {
    if (destinos.length === 0) {
      throw new ConflictException('No hay destinos en borrador o programados para programar');
    }
    const horarios = repartirOBadRequest(
      destinos.map((d) => ({ id: d.id, paginaId: d.pagina_id.toString() })),
      ventana,
      this.configService,
    );
    const programados = await asignarHorarios<DestinoDocument>(
      this.destinoModel,
      horarios,
      ESTADOS_PROGRAMABLES,
    );
    for (const destino of programados) {
      this.publicaciones.emitirCambio(destino, trabajo);
    }
    return programados;
  }
}
