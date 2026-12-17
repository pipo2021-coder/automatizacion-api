import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type ColumnistaSitioDocument = HydratedDocument<ColumnistaSitio>;

// Mapeo del columnista en UN medio. Sin esto, cada publicación tendría que
// re-mandar el POST del término (22 llamadas de más por columna) o una edición
// del columnista nunca llegaría a los sitios.
@Schema({ collection: 'columnistas_sitio', timestamps: true })
export class ColumnistaSitio {
  @Prop({ required: true, type: Types.ObjectId })
  columnista_id: Types.ObjectId;

  @Prop({ required: true, type: Types.ObjectId })
  pagina_id: Types.ObjectId;

  @Prop({ required: true })
  term_id: number;

  @Prop({ required: false })
  media_id?: number;

  // hashColumnista() con el que se sincronizó por última vez. Si no coincide
  // con el hash actual, ese sitio se re-sincroniza en la próxima publicación.
  @Prop({ required: true })
  hash_sincronizado: string;
}

export const ColumnistaSitioSchema = SchemaFactory.createForClass(ColumnistaSitio);
ColumnistaSitioSchema.index({ columnista_id: 1, pagina_id: 1 }, { unique: true });
