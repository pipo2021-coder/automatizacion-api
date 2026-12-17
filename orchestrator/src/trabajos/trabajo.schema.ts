import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { CATEGORIAS_NOTICIA } from './categorias-noticia';
import type { CategoriaNoticia } from './categorias-noticia';

export type TrabajoTipo = 'video' | 'imagen';
export type TrabajoEstado =
  | 'descargando'
  | 'error_descarga'
  | 'generando_textos'
  | 'procesando'
  | 'completo'
  | 'error_generando_textos';
export type TrabajoModo = 'linea_grafica' | 'directo';
export type TrabajoModoRender = 'normal' | 'ventana';
export type TrabajoTono = 'serio' | 'informal';
export type PlataformaOrigen = 'tiktok' | 'facebook' | 'instagram';

export type TrabajoDocument = HydratedDocument<Trabajo>;

@Schema({ collection: 'trabajos', timestamps: true })
export class Trabajo {
  @Prop({ required: true, type: Types.ObjectId })
  usuario_id: Types.ObjectId;

  // Opcional: un trabajo creado desde URL (POST /trabajos/desde-url) nace en
  // estado 'descargando' sin archivo; el worker de descarga lo setea al bajar
  // el video. Los uploads directos lo traen siempre.
  @Prop({ required: false })
  input_path?: string;

  @Prop({ required: true, enum: ['video', 'imagen'] })
  tipo: TrabajoTipo;

  @Prop({ required: true })
  contexto: string;

  @Prop({ required: true, type: [Types.ObjectId] })
  paginas_ids: Types.ObjectId[];

  @Prop({
    required: true,
    enum: [
      'descargando',
      'error_descarga',
      'generando_textos',
      'procesando',
      'completo',
      'error_generando_textos',
    ],
    default: 'generando_textos',
  })
  estado_general: TrabajoEstado;

  // 'directo': se publica tal cual, sin pasar por render-service (sin
  // logo/franja/texto). Default 'linea_grafica' cubre retrocompatibilidad —
  // los trabajos existentes no se tocan.
  @Prop({
    required: true,
    enum: ['linea_grafica', 'directo'],
    default: 'linea_grafica',
  })
  modo: TrabajoModo;

  // Solo tiene efecto para páginas cuyo archivo de origen clasifique como
  // no-vertical y que además tengan el bucket ventana_* correspondiente
  // calibrado — ver render-service/src/render/geometry.ts::VENTANA_BUCKET_FOR.
  // Sin efecto (fallback silencioso al render normal) en cualquier otro
  // caso. Default 'normal' preserva el comportamiento histórico.
  @Prop({
    required: true,
    enum: ['normal', 'ventana'],
    default: 'normal',
  })
  modo_render: TrabajoModoRender;

  // Controla si la generación de títulos/subtítulos por IA usa jerga y
  // acento regional (informal, default) o se mantiene neutral/profesional
  // (serio) — ver textos-ia.service.ts.
  @Prop({
    required: true,
    enum: ['serio', 'informal'],
    default: 'informal',
  })
  tono: TrabajoTono;

  @Prop()
  error_mensaje?: string;

  // Link original del post cuando el trabajo se crea desde URL (auditoría +
  // reintento futuro de descarga). Ausente en trabajos de upload manual.
  @Prop({ required: false })
  origen_url?: string;

  @Prop({
    required: false,
    enum: ['tiktok', 'facebook', 'instagram'],
    type: String,
  })
  plataforma_origen?: 'tiktok' | 'facebook' | 'instagram';

  // Propiedad de LA NOTICIA (no de la combinación página+red, a diferencia
  // de título/subtítulo en RenderJob) — se genera una sola vez por trabajo.
  // Opcional: si la IA no clasifica o devuelve algo fuera de
  // CATEGORIAS_NOTICIA, queda sin setear en vez de fallar el trabajo.
  @Prop({ enum: CATEGORIAS_NOTICIA, type: String, required: false })
  categoria?: CategoriaNoticia;
}

export const TrabajoSchema = SchemaFactory.createForClass(Trabajo);

// Mismo criterio que NotaPrensaSchema: el listado y el resumen de
// publicaciones filtran por usuario_id y ordenan por createdAt desc.
TrabajoSchema.index({ usuario_id: 1, createdAt: -1 });
