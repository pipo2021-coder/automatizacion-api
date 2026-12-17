import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ColumnistaDocument = HydratedDocument<Columnista>;

@Schema({ collection: 'columnistas', timestamps: true })
export class Columnista {
  @Prop({ required: true, unique: true })
  nombre: string;

  // Generado con slugColumnista() y mandado explícito a los 22 sitios.
  @Prop({ required: true })
  slug: string;

  // Va a meta.columnista_cargo del término.
  @Prop({ required: false })
  cargo?: string;

  // Va a `description` del término: WordPress no tiene un campo aparte de bio.
  @Prop({ required: false })
  bio?: string;

  @Prop({ required: false })
  foto_path?: string;

  // La baja es lógica: borrar el término en los sitios dejaría cada artículo
  // ya publicado sin firma (el helper del tema corta temprano).
  @Prop({ default: true })
  activo: boolean;
}

export const ColumnistaSchema = SchemaFactory.createForClass(Columnista);

// `slug` es la clave con la que se resuelve el término remoto en los 22
// sitios de WordPress, no un campo cosmético. `verificarSlugLibre` da el 409
// legible en el caso normal; este índice es la red para la carrera entre dos
// crear() concurrentes que colapsan al mismo slug (verificarSlugLibre por sí
// solo es un check-then-act sin protección real contra eso).
ColumnistaSchema.index({ slug: 1 }, { unique: true });
