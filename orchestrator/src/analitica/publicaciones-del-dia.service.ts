import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { DestinoWordpress, DestinoWordpressDocument } from '../notas-prensa/destino-wordpress.schema';
import { NotaPrensa, NotaPrensaDocument } from '../notas-prensa/nota-prensa.schema';

export interface PublicacionesPorOrigen {
  automaticas: number;
  manuales: number;
  total: number;
}

export interface PublicacionesDelDia extends PublicacionesPorOrigen {
  // Mismo desglose por página, para poder cruzar "cuánto publicó" contra
  // "cuánto tráfico tuvo" en la ficha de cada medio.
  porPagina: Map<string, PublicacionesPorOrigen>;
}

// Cuántas notas se publicaron en los sitios y de dónde salieron. Este dato NO
// está en Google Analytics: sale de nuestra base — `NotaPrensa.origen` marca
// 'scraper' (Módulo D, automática) o 'usuario' (cargada a mano).
//
// Se cuentan DESTINOS publicados, no notas: una misma nota que sale en 5
// sitios son 5 publicaciones, que es lo que hay que comparar contra el tráfico
// de cada sitio.
@Injectable()
export class PublicacionesDelDiaService {
  constructor(
    @InjectModel(DestinoWordpress.name)
    private readonly destinoModel: Model<DestinoWordpressDocument>,
    @InjectModel(NotaPrensa.name) private readonly notaModel: Model<NotaPrensaDocument>,
  ) {}

  // `fecha` es el día del informe (YYYY-MM-DD). La ventana se arma en la zona
  // horaria de Bolivia (UTC-4) porque es la que usan las portadas y el resto
  // del proyecto: contar "el día" en UTC correría el corte cuatro horas y
  // metería en el día equivocado todo lo publicado entre las 20:00 y la
  // medianoche.
  async contar(fecha: string): Promise<PublicacionesDelDia> {
    const desde = new Date(`${fecha}T00:00:00-04:00`);
    const hasta = new Date(`${fecha}T23:59:59.999-04:00`);

    const destinos = await this.destinoModel
      .find({ estado: 'publicado', updatedAt: { $gte: desde, $lte: hasta } })
      .select('nota_id pagina_id')
      .lean()
      .exec();

    if (destinos.length === 0) {
      return { automaticas: 0, manuales: 0, total: 0, porPagina: new Map() };
    }

    const notas = await this.notaModel
      .find({ _id: { $in: destinos.map((d) => d.nota_id) } })
      .select('origen')
      .lean()
      .exec();
    const origenPorNota = new Map(notas.map((n) => [String(n._id), n.origen]));

    const total: PublicacionesPorOrigen = { automaticas: 0, manuales: 0, total: 0 };
    const porPagina = new Map<string, PublicacionesPorOrigen>();

    for (const destino of destinos) {
      // Una nota borrada después de publicarse deja su destino huérfano: se
      // cuenta como manual sin inventar un origen que ya no se puede leer.
      const esAutomatica = origenPorNota.get(String(destino.nota_id)) === 'scraper';
      const clave = String(destino.pagina_id);
      const dePagina = porPagina.get(clave) ?? { automaticas: 0, manuales: 0, total: 0 };

      if (esAutomatica) {
        total.automaticas += 1;
        dePagina.automaticas += 1;
      } else {
        total.manuales += 1;
        dePagina.manuales += 1;
      }
      total.total += 1;
      dePagina.total += 1;
      porPagina.set(clave, dePagina);
    }

    return { ...total, porPagina };
  }
}
