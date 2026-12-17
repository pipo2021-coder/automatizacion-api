import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type DestinoColumnaEstado =
  | 'programado'
  | 'pendiente'
  | 'publicando'
  | 'publicado'
  | 'error'
  | 'despublicado';

export type DestinoColumnaDocument = HydratedDocument<DestinoColumna>;

@Schema({ collection: 'destinos_columna', timestamps: true })
export class DestinoColumna {
  @Prop({ required: true, type: Types.ObjectId })
  columna_id: Types.ObjectId;

  @Prop({ required: true, type: Types.ObjectId })
  pagina_id: Types.ObjectId;

  @Prop({
    required: true,
    enum: ['programado', 'pendiente', 'publicando', 'publicado', 'error', 'despublicado'],
    default: 'pendiente',
  })
  estado: DestinoColumnaEstado;

  @Prop()
  wp_post_id?: number;

  @Prop()
  wp_post_url?: string;

  @Prop()
  error_message?: string;

  @Prop({ required: true, default: 0 })
  intentos: number;

  // Hora concreta a la que el liberador (programacion/) lo pasa a
  // 'pendiente'. Se conserva después de liberado, como registro; cancelar la
  // programación la borra.
  @Prop()
  programado_para?: Date;

  // Agrupa los destinos programados en una misma operación (reprogramar o
  // cancelar el lote, agrupar en el calendario).
  @Prop()
  programacion_id?: string;
}

export const DestinoColumnaSchema = SchemaFactory.createForClass(DestinoColumna);
DestinoColumnaSchema.index({ columna_id: 1, pagina_id: 1 }, { unique: true });

// La consulta del liberador, cada minuto: programados con hora vencida.
DestinoColumnaSchema.index({ estado: 1, programado_para: 1 });
