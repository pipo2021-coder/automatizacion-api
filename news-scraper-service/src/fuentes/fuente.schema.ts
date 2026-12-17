import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type EstrategiaFuente = 'sitemap-news' | 'rss' | 'wp-json' | 'html';
export const ESTRATEGIAS_FUENTE: EstrategiaFuente[] = ['sitemap-news', 'rss', 'wp-json', 'html'];

@Schema({ collection: 'fuentes', timestamps: true })
export class Fuente {
  @Prop({ required: true, unique: true })
  nombre: string;

  @Prop({ required: true })
  url_base: string;

  // La estrategia vive en datos, no en código: si un medio cambia su sitemap
  // se ajusta el documento sin deploy.
  @Prop({ required: true, enum: ESTRATEGIAS_FUENTE })
  estrategia: EstrategiaFuente;

  @Prop({ required: true })
  url_listado: string;

  @Prop({ required: true, default: true })
  activa: boolean;

  // Categoría WP propia de la fuente (p.ej. Diez → 'deportes'). Se estampa en
  // cada Noticia al extraerla; sin esto, el publicador del orchestrator cae a
  // la categoría global NOTICIAS_WP_CATEGORIA_SLUG. El slug debe existir en
  // los sitios WordPress destino.
  @Prop()
  categoria_slug?: string;

  // Región del medio (La Patria → 'Oruro'). Se estampa en cada Noticia al
  // extraerla (region_fuente) y el orchestrator la usa como pista para el
  // clasificador de región de la IA — sin ella, gpt-4o-mini mandaba a
  // "nacional" hasta una estafa local publicada por el diario de Oruro.
  // Solo para medios con anclaje territorial claro; los nacionales van sin.
  @Prop()
  region?: string;

  @Prop()
  ultima_corrida?: Date;

  @Prop()
  ultimo_error?: string;
}

export type FuenteDocument = HydratedDocument<Fuente>;
export const FuenteSchema = SchemaFactory.createForClass(Fuente);
