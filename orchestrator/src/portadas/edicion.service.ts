import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Portada, PortadaDocument } from './portada.schema';
import { diaSiguiente, fechaDeHoy, horaDeHoy } from './fecha.util';

const HORA_ENVIO_DEFAULT = '06:00';

// Qué edición está curando el tablero de una página en este momento.
//
// El borrador (y con él todo lo que el usuario fija) pertenece a UNA EDICIÓN,
// no a un día de calendario: se mantiene hasta que esa edición SALE —
// automática a las 06:00 o manual— y recién ahí empieza la siguiente, vacía.
//
// Antes esto se calculaba como `fechaDeHoy()` (día de curación, edición =
// día + 1). Bug real de producción (2026-08-11): el usuario curó las 21
// portadas entre las 22:16 y las 23:50, siguió trabajando pasada la
// medianoche, y a las 00:48 el tablero ya leía el borrador del día nuevo —
// vacío. Todo lo bloqueado desaparecía de la pantalla sin que nada lo hubiera
// borrado: la edición en preparación seguía siendo la misma (salía 06:00),
// pero la clave del borrador se había corrido un día. La frontera del ciclo
// es el ENVÍO, no la medianoche.
@Injectable()
export class EdicionService {
  constructor(
    @InjectModel(Portada.name)
    private readonly portadaModel: Model<PortadaDocument>,
    private readonly configService: ConfigService,
  ) {}

  // Devuelve 'YYYY-MM-DD' de la edición en preparación. El estado real manda
  // sobre el reloj: mientras la edición de hoy no haya salido, es esa la que
  // se está curando (aunque ya sea de madrugada del día siguiente).
  //
  // `numero_edicion: -1` en el sort: un envío forzado crea una SEGUNDA portada
  // con la misma fecha (el índice único es por `(pagina_id, fecha,
  // numero_edicion)`), y lo que decide si el ciclo del día ya cerró es la
  // última, no la primera.
  async enPreparacion(
    paginaId: string | Types.ObjectId,
    ahora: Date = new Date(),
  ): Promise<string> {
    const hoy = fechaDeHoy(ahora);
    const deHoy = await this.portadaModel
      .findOne({ pagina_id: new Types.ObjectId(String(paginaId)), fecha: hoy })
      .sort({ numero_edicion: -1 })
      .exec();

    // Ya salió la de hoy → se cura la de mañana. Todavía no salió (armada
    // anoche, o marcada en error tras un fallo de WhatsApp) → se sigue
    // curando esa: es la que va a salir, sea por el cron o a mano.
    if (deHoy) return deHoy.estado === 'enviada' ? diaSiguiente(hoy) : hoy;

    // No hay portada de hoy (la corrida nocturna falló, o el medio se activó
    // después): no hay estado que consultar, así que decide el reloj. Antes de
    // la hora de envío la de hoy todavía puede armarse y salir en el momento
    // (respaldo del cron de las 06:00); pasada esa hora, la próxima que sale
    // es la de mañana.
    return horaDeHoy(ahora) < this.horaEnvio() ? hoy : diaSiguiente(hoy);
  }

  private horaEnvio(): string {
    const crudo = this.configService.get<string>('PORTADAS_CRON_HORA');
    return /^([01]\d|2[0-3]):([0-5]\d)$/.test(crudo ?? '')
      ? (crudo as string)
      : HORA_ENVIO_DEFAULT;
  }
}
