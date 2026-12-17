import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type ColumnaEstadoGeneral = 'procesando' | 'completo';

export type ColumnaDocument = HydratedDocument<Columna>;

@Schema({ collection: 'columnas', timestamps: true })
export class Columna {
  // Autoría, NO control de acceso: alcanza con el permiso `prensa`.
  @Prop({ required: true, type: Types.ObjectId })
  usuario_id: Types.ObjectId;

  @Prop({ required: true, type: Types.ObjectId })
  columnista_id: Types.ObjectId;

  @Prop({ required: true })
  titulo: string;

  // HTML ya sanitizado con la allowlist. Nunca se guarda el HTML crudo.
  @Prop({ required: true })
  cuerpo_html: string;

  @Prop({ required: true })
  cuerpo_texto: string;

  @Prop({ required: false })
  extracto?: string;

  @Prop({ required: true, type: [Types.ObjectId] })
  paginas_ids: Types.ObjectId[];

  @Prop({ required: true, enum: ['procesando', 'completo'], default: 'procesando' })
  estado_general: ColumnaEstadoGeneral;
}

export const ColumnaSchema = SchemaFactory.createForClass(Columna);

// El listado ordena por fecha sin filtro de usuario. A `notas_prensa` este
// índice hubo que agregárselo con 2.000 documentos ya adentro; acá va desde
// el día uno.
ColumnaSchema.index({ createdAt: -1 });
