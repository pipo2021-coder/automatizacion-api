import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type PortadaConfigDocument = HydratedDocument<PortadaConfig>;

@Schema({ collection: 'portada_configs', timestamps: true })
export class PortadaConfig {
  @Prop({ required: true, type: Types.ObjectId, unique: true })
  pagina_id: Types.ObjectId;

  @Prop({ required: true })
  template_slug: string;

  @Prop({ required: true, default: true })
  activa: boolean;

  @Prop({ required: true, default: 0 })
  numero_edicion_actual: number;

  // "Fecha, ciudad/departamento, dominio web y redes deben estar visibles"
  // (documento editorial). La fecha, la ciudad y el dominio ya salían; las
  // redes no vivían en ningún lado. Es dato de portada, no de publicación:
  // `Pagina` es mirror de solo lectura de render-service (sección 3 del
  // CLAUDE.md) y su fb_page_id/ig_business_id son ids de la Graph API, no
  // arrobas que un lector pueda escribir.
  @Prop({ default: '' })
  redes: string;
}

export const PortadaConfigSchema = SchemaFactory.createForClass(PortadaConfig);
