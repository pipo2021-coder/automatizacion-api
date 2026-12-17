import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type PortadaEstado = 'generada' | 'enviada' | 'error';
export type PortadaDisparo = 'manual' | 'cron';
export type PortadaDocument = HydratedDocument<Portada>;

@Schema({ _id: false })
export class NotaEnPortada {
  @Prop({ required: true, type: Types.ObjectId }) nota_prensa_id: Types.ObjectId;
  @Prop({ required: true }) posicion: number;
  @Prop({ required: true, enum: ['auto', 'fijada_manual', 'fijada_flag'] })
  origen: string;
}
export const NotaEnPortadaSchema = SchemaFactory.createForClass(NotaEnPortada);

@Schema({ collection: 'portadas', timestamps: true })
export class Portada {
  @Prop({ required: true, type: Types.ObjectId }) pagina_id: Types.ObjectId;
  @Prop({ required: true }) fecha: string; // YYYY-MM-DD America/La_Paz
  @Prop({ required: true }) numero_edicion: number;
  @Prop({ type: [NotaEnPortadaSchema], default: [] }) notas: NotaEnPortada[];
  @Prop() pdf_path?: string;
  @Prop() jpg_path?: string;
  @Prop({ required: true, enum: ['generada', 'enviada', 'error'], default: 'generada' })
  estado: PortadaEstado;
  @Prop() error_message?: string;
  // La edición ya está armada pero el tablero se editó DESPUÉS (entre la
  // corrida de las 21:00 y el envío de las 06:00). Marca que el JPG en disco
  // quedó viejo: hay que rearmarla antes de mandarla. Ver rearmado.service.ts.
  @Prop({ default: false }) requiere_rearmado?: boolean;
  // Huella de los indicadores (dólar, UFV, clima de la región) con los que se
  // rasterizó esta portada. La edición se arma a las 21:00 y el BCB publica el
  // valor del día siguiente recién a la mañana, así que el JPG de anoche sale
  // con el dólar de ayer: el cron de las 06:00 compara esta huella contra la
  // vigente y, si cambió, rearma antes de mandar. Ver
  // `EnvioService.huellaDeIndicadores`.
  @Prop() indicadores_huella?: string;
  @Prop({ required: true, enum: ['manual', 'cron'], default: 'manual' })
  disparo: PortadaDisparo;
}

export const PortadaSchema = SchemaFactory.createForClass(Portada);
// No única: usado por tablero.service para enviadaHoy()/lookup del día
// (filtra además por estado, así que varios docs con el mismo pagina_id+fecha
// son válidos — ej. uno en 'error' y otro 'enviada' tras un forzar=true).
PortadaSchema.index({ pagina_id: 1, fecha: 1 });
// Única: defensa dura contra dos enviar() concurrentes de la misma página el
// mismo día — ambos pueden pasar el chequeo enviadaHoy() (race de lectura) y
// leer el mismo numero_edicion_actual; el índice hace que el segundo insert
// falle con code 11000 en vez de crear un doc duplicado (mismo criterio que
// el índice único de `destinos` de Meta en publish-queue).
PortadaSchema.index({ pagina_id: 1, fecha: 1, numero_edicion: 1 }, { unique: true });
