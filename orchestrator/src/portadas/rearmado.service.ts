import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { EnvioService } from './envio.service';
import { EdicionService } from './edicion.service';
import { Portada, PortadaDocument } from './portada.schema';

// Cuánto se espera tras el último cambio antes de rearmar. Curar una portada
// son varios movimientos seguidos: rearmar en cada uno gastaría una pasada
// completa de OpenAI + jsreport (~70s) por cada arrastre. Con la espera, una
// sesión de edición cuesta un solo rearmado.
const DEMORA_DEFAULT_MS = 90_000;

// El tablero se puede seguir tocando después de la corrida de las 21:00: la
// edición de mañana ya está armada en disco, pero todavía no salió. Este
// servicio se encarga de que lo que salga a las 06:00 tenga los cambios —
// marca la edición como desactualizada y la vuelve a armar cuando el usuario
// deja de editar.
//
// Vive fuera de TableroService a propósito: TableroService no puede depender
// de EnvioService (EnvioService ya depende de TableroService, sería un ciclo
// de providers — ver la trampa ya documentada con MetaGraphModule). Lo llama
// el controller, que ya conoce a los dos.
@Injectable()
export class RearmadoService {
  private readonly logger = new Logger(RearmadoService.name);
  private readonly pendientes = new Map<string, NodeJS.Timeout>();
  private readonly demoraMs: number;

  constructor(
    private readonly envioService: EnvioService,
    private readonly edicionService: EdicionService,
    private readonly configService: ConfigService,
    @InjectModel(Portada.name) private readonly portadaModel: Model<PortadaDocument>,
  ) {
    const crudo = Number(this.configService.get<string>('PORTADAS_REARMADO_DEMORA_MS'));
    this.demoraMs = Number.isFinite(crudo) && crudo > 0 ? crudo : DEMORA_DEFAULT_MS;
  }

  // Se llama después de CADA cambio del tablero. Si la edición en preparación
  // todavía no está armada, no hay nada que rearmar (la corrida de las 21:00
  // la va a armar con el borrador ya corregido) y no se toca nada.
  //
  // Mira la edición EN PREPARACIÓN, no la de mañana: pasada la medianoche esa
  // es la de hoy —armada anoche, todavía sin salir—, y buscar la de mañana no
  // encontraba nada, así que los cambios de la madrugada no llegaban nunca a
  // la portada que salía a las 06:00.
  async programarSiHaceFalta(paginaId: string): Promise<void> {
    const portada = await this.portadaModel
      .findOne({
        pagina_id: new Types.ObjectId(paginaId),
        fecha: await this.edicionService.enPreparacion(paginaId),
        estado: { $in: ['generada', 'error'] },
      })
      .exec();
    if (!portada) return;

    // La marca se persiste aunque el rearmado no llegue a correr (deploy,
    // reinicio): deja rastro de que el JPG en disco quedó viejo.
    await this.portadaModel
      .updateOne({ _id: portada._id }, { $set: { requiere_rearmado: true } })
      .exec();

    const clave = String(portada._id);
    const previo = this.pendientes.get(clave);
    if (previo) clearTimeout(previo);

    const timer = setTimeout(() => {
      this.pendientes.delete(clave);
      void this.rearmarAhora(clave);
    }, this.demoraMs);
    // Un rearmado pendiente no debe mantener vivo el proceso al apagarse.
    timer.unref?.();
    this.pendientes.set(clave, timer);
  }

  private async rearmarAhora(portadaId: string): Promise<void> {
    try {
      const resultado = await this.envioService.rearmar(portadaId);
      if (resultado.estado === 'generada') {
        this.logger.log(`Portada ${portadaId} rearmada con los cambios del tablero`);
      } else {
        this.logger.warn(
          `No se rearmó la portada ${portadaId}: ${resultado.motivo ?? resultado.estado}`,
        );
      }
    } catch (error) {
      const motivo = error instanceof Error ? error.message : String(error);
      this.logger.error(`Falló el rearmado de la portada ${portadaId}: ${motivo}`);
    }
  }
}
