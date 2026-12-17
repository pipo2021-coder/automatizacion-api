import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type BolivianismoDocument = HydratedDocument<Bolivianismo>;

// Vocabulario boliviano de referencia para la generación de textos por IA
// (textos-ia.service.ts) — sin region, aplica a cualquier página; con
// region, solo se muestrea para páginas de esos departamentos. Ver
// seed-glosario.ts para la carga inicial y docs de re-carga.
@Schema({ collection: 'bolivianismos', timestamps: true })
export class Bolivianismo {
  @Prop({ required: true, unique: true })
  termino: string;

  @Prop({ required: true })
  definicion: string;

  @Prop({ type: [String], required: false })
  region?: string[];
}

export const BolivianismoSchema = SchemaFactory.createForClass(Bolivianismo);
