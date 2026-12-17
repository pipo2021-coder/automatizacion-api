import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type DestinoPlataforma = 'facebook' | 'instagram';
export type DestinoEstado =
  | 'borrador'
  | 'programado'
  | 'pendiente'
  | 'publicando'
  | 'publicado'
  | 'error';
export type DestinoTipoPublicacion = 'post' | 'reel';

export type DestinoDocument = HydratedDocument<Destino>;

@Schema({ collection: 'destinos', timestamps: true })
export class Destino {
  @Prop({ required: true, type: Types.ObjectId })
  render_id: Types.ObjectId;

  @Prop({ required: true, type: Types.ObjectId })
  pagina_id: Types.ObjectId;

  @Prop({ required: true, enum: ['facebook', 'instagram'] })
  plataforma: DestinoPlataforma;

  @Prop({
    required: true,
    enum: ['borrador', 'programado', 'pendiente', 'publicando', 'publicado', 'error'],
    default: 'borrador',
  })
  estado: DestinoEstado;

  @Prop({ required: true, default: true })
  incluido: boolean;

  @Prop({
    required: true,
    enum: ['post', 'reel'],
    default: 'post',
  })
  tipo_publicacion: DestinoTipoPublicacion;

  @Prop()
  external_post_id?: string;

  // URL pública para ver la publicación ya hecha (link "ver publicación").
  // Se calcula recién al publicar con éxito — antes de eso no hay nada que
  // ver. Ver publish.processor.ts: el formato de URL difiere según
  // plataforma/tipo_publicacion (un reel de Facebook no vive en la misma
  // ruta que un post normal), y en Instagram ni siquiera se puede construir
  // sin una llamada extra a la Graph API (el media id no es el shortcode).
  @Prop()
  post_url?: string;

  @Prop()
  error_message?: string;

  @Prop({ required: true, default: 0 })
  intentos: number;

  @Prop({ default: '' })
  caption: string;

  @Prop({ required: true, type: [String], default: [] })
  hashtags: string[];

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

export const DestinoSchema = SchemaFactory.createForClass(Destino);
DestinoSchema.index({ render_id: 1, plataforma: 1 }, { unique: true });

// La consulta del liberador, cada minuto: programados con hora vencida.
DestinoSchema.index({ estado: 1, programado_para: 1 });
