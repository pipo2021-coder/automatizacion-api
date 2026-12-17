import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type RenderJobEstado =
  | 'pendiente'
  | 'renderizando'
  | 'listo'
  | 'error'
  | 'aceptado'
  | 'descartado'
  | 'guardado';

export type RenderJobDocument = HydratedDocument<RenderJob>;

@Schema({ collection: 'renders', timestamps: true })
export class RenderJob {
  @Prop({ required: true, type: Types.ObjectId })
  trabajo_id: Types.ObjectId;

  @Prop({ required: true, type: Types.ObjectId })
  pagina_id: Types.ObjectId;

  @Prop({
    required: true,
    enum: [
      'pendiente',
      'renderizando',
      'listo',
      'error',
      'aceptado',
      'descartado',
      'guardado',
    ],
    default: 'pendiente',
  })
  estado: RenderJobEstado;

  @Prop()
  output_path?: string;

  @Prop()
  error_message?: string;

  @Prop()
  render_started_at?: Date;

  // Los 3 opcionales a propósito — el modo 'directo' (Publicación Directa,
  // trabajos.service.ts::crearDirecto) crea RenderJob sin pasar por el fan-out
  // por página+red de esta spec, y nunca los necesita. Un RenderJob del modo
  // 'linea_grafica' representa una combinación página+red específica; uno del
  // modo 'directo' sigue representando 1 página entera, sin red asociada.
  @Prop({ enum: ['facebook', 'instagram'], required: false })
  plataforma?: 'facebook' | 'instagram';

  @Prop({ required: false })
  titulo?: string;

  @Prop({ required: false })
  subtitulo?: string;
}

export const RenderJobSchema = SchemaFactory.createForClass(RenderJob);
