import { randomUUID } from 'node:crypto';
import { Model, Types } from 'mongoose';

// Operaciones de Mongo que comparten los tres tipos de destino (Meta, notas de
// prensa, columnas). TODAS son un findOneAndUpdate condicionado al estado: el
// liberador, "publicar ahora", cancelar y reprogramar pueden correr a la vez
// sobre el mismo destino, y solo uno puede ganar. Nunca leer-y-guardar.

export const ESTADO_PROGRAMADO = 'programado';

// Los tres modelos tienen `estado`, `programado_para` y `programacion_id`
// (Task 2), pero sus tipos no comparten una interfaz de Mongoose. Cada función
// recibe `Model<D>` (así quien llama recupera su propio tipo de documento, por
// convención del repo `D` ya es el `XDocument` hidratado) y consulta sobre una
// vista sin tipar del esquema, porque el filtro se arma acá.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ModeloSinTipar = Model<any>;
const sinTipar = <D>(model: Model<D>): ModeloSinTipar => model as unknown as ModeloSinTipar;

const SIN_PROGRAMACION = { programado_para: '', programacion_id: '' };

export async function asignarHorarios<D>(
  model: Model<D>,
  horarios: Map<string, Date>,
  estadosOrigen: readonly string[],
): Promise<D[]> {
  const programacionId = randomUUID();
  const programados: D[] = [];
  for (const [id, fecha] of horarios) {
    const doc = await sinTipar(model)
      .findOneAndUpdate(
        { _id: new Types.ObjectId(id), estado: { $in: estadosOrigen } },
        {
          $set: {
            estado: ESTADO_PROGRAMADO,
            programado_para: fecha,
            programacion_id: programacionId,
          },
        },
        { new: true },
      )
      .exec();
    if (doc) {
      programados.push(doc);
    }
  }
  return programados;
}

export async function cancelarProgramados<D>(
  model: Model<D>,
  filtro: Record<string, unknown>,
  estadoFinal: string,
): Promise<D[]> {
  const candidatos = await sinTipar(model)
    .find({ ...filtro, estado: ESTADO_PROGRAMADO })
    .select('_id')
    .lean<Array<{ _id: Types.ObjectId }>>()
    .exec();
  const cancelados: D[] = [];
  for (const { _id } of candidatos) {
    const doc = await sinTipar(model)
      .findOneAndUpdate(
        { _id, estado: ESTADO_PROGRAMADO },
        { $set: { estado: estadoFinal }, $unset: SIN_PROGRAMACION },
        { new: true },
      )
      .exec();
    if (doc) {
      cancelados.push(doc);
    }
  }
  return cancelados;
}

// "Publicar ahora": sale de la programación del todo.
export async function reclamarProgramado<D>(
  model: Model<D>,
  filtro: Record<string, unknown>,
): Promise<D | null> {
  return sinTipar(model)
    .findOneAndUpdate(
      { ...filtro, estado: ESTADO_PROGRAMADO },
      { $set: { estado: 'pendiente' }, $unset: SIN_PROGRAMACION },
      { new: true },
    )
    .exec();
}

// Liberador: el más atrasado primero. programado_para se conserva — sirve para
// medir el atraso y como registro de a qué hora estaba prevista.
export async function reclamarVencido<D>(
  model: Model<D>,
  ahora: Date,
): Promise<D | null> {
  return sinTipar(model)
    .findOneAndUpdate(
      { estado: ESTADO_PROGRAMADO, programado_para: { $lte: ahora } },
      { $set: { estado: 'pendiente' } },
      { new: true, sort: { programado_para: 1 } },
    )
    .exec();
}

// Si falló el enqueue, el destino vuelve a esperar al tick siguiente. Solo si
// sigue en 'pendiente': otro camino (reintentar, publicar) puede haberlo movido.
export async function devolverAProgramado<D>(
  model: Model<D>,
  id: Types.ObjectId,
): Promise<void> {
  await sinTipar(model)
    .updateOne({ _id: id, estado: 'pendiente' }, { $set: { estado: ESTADO_PROGRAMADO } })
    .exec();
}
