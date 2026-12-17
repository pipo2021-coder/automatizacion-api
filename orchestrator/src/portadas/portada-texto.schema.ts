import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

// Cache del Ajustador IA: 1 doc por (nota, template, zona, presupuesto) — si
// el template se recalibra (cambian los [min,max] de un slot), el
// presupuesto_hash cambia y el cache viejo simplemente deja de matchear (no
// hace falta invalidarlo a mano, ni arrastra un texto ajustado a un
// presupuesto que ya no es el vigente).
@Schema({ collection: 'portada_textos', timestamps: true })
export class PortadaTexto {
  @Prop({ type: Types.ObjectId, required: true })
  nota_id: Types.ObjectId;

  @Prop({ required: true })
  template_slug: string;

  @Prop({ required: true })
  zona: string;

  // md5 del JSON estable de {presupuestos, estructuras} del slot.
  @Prop({ required: true })
  presupuesto_hash: string;

  // TextosNota (html-builder.ts) — una clave por presupuesto/estructura del
  // slot, ya dentro de su rango de caracteres.
  @Prop({ type: Object, required: true })
  textos: Record<string, unknown>;
}

export type PortadaTextoDocument = HydratedDocument<PortadaTexto>;
export const PortadaTextoSchema = SchemaFactory.createForClass(PortadaTexto);

// Índice único = cache key real. Un upsert con este filtro nunca duplica un
// mismo (nota, template, zona, presupuesto) aunque dos requests concurrentes
// pidan el ajuste al mismo tiempo (el segundo upsert solo pisa el mismo doc).
PortadaTextoSchema.index(
  { nota_id: 1, template_slug: 1, zona: 1, presupuesto_hash: 1 },
  { unique: true },
);
