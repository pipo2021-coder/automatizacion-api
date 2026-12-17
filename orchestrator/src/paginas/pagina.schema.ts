import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type AspectRatioBucket =
  | 'vertical'
  | 'horizontal'
  | 'square'
  | 'vertical_foto'
  | 'ventana_horizontal'
  | 'ventana_square'
  | 'ventana_foto';

export type PaginaDocument = HydratedDocument<Pagina>;

@Schema({ _id: false })
export class OverlayFormat {
  @Prop({
    required: true,
    enum: [
      'vertical',
      'horizontal',
      'square',
      'vertical_foto',
      'ventana_horizontal',
      'ventana_square',
      'ventana_foto',
    ],
  })
  aspect_ratio: AspectRatioBucket;

  @Prop({ required: true })
  franja_svg_path: string;

  @Prop({ required: true })
  logo_svg_path: string;

  // Opcional a propósito — ver el mismo campo en
  // render-service/src/paginas/paginas.schema.ts (dueño del dato; esto es un
  // mirror de lectura).
  @Prop({ required: false })
  credito_svg_path?: string;

  @Prop({ required: true })
  canonical_width: number;

  @Prop({ required: true })
  canonical_height: number;

  @Prop({ required: true })
  text_x: number;

  @Prop({ required: true })
  text_y: number;

  @Prop({ required: true })
  font_size: number;
}

export const OverlayFormatSchema = SchemaFactory.createForClass(OverlayFormat);

@Schema({ collection: 'paginas', timestamps: true })
export class Pagina {
  @Prop({ required: true })
  nombre: string;

  @Prop({ required: true })
  fb_page_id: string;

  // Opcional a propósito: una página puede publicar solo en Facebook — ver
  // el mismo campo en render-service/src/paginas/paginas.schema.ts (dueño
  // del dato; esto es un mirror de lectura).
  @Prop({ required: false })
  ig_business_id?: string;

  @Prop({ type: [OverlayFormatSchema], required: true })
  overlay_formats: OverlayFormat[];

  @Prop({ required: true })
  font_path: string;

  @Prop({ required: true })
  font_color: string;

  @Prop({ required: false })
  region?: string;

  @Prop({ required: false })
  linea_editorial?: string;

  @Prop({ required: false })
  publico?: string;

  // Mismo campo que render-service/src/paginas/paginas.schema.ts (dueño del
  // dato; esto es un mirror de lectura) — el Application Password ya llega
  // cifrado, orchestrator es quien conoce WORDPRESS_CREDENTIALS_ENCRYPTION_KEY.
  @Prop({ required: false })
  wordpress_url?: string;

  @Prop({ required: false })
  wordpress_usuario?: string;

  @Prop({ required: false })
  wordpress_app_password_cifrado?: string;
}

export const PaginaSchema = SchemaFactory.createForClass(Pagina);
