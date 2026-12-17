import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type DestinoWordpressEstado =
  | 'programado'
  | 'pendiente'
  | 'publicando'
  | 'publicado'
  | 'error'
  // El post real fue borrado de WordPress vía DELETE .../destinos/:id —
  // re-publicable con el reintentar de siempre (espejo del 'borrador' de Meta).
  | 'despublicado';

export type DestinoWordpressDocument = HydratedDocument<DestinoWordpress>;

// No reusa Destino (publicaciones/destino.schema.ts, que es render_id +
// plataforma facebook|instagram): una nota de prensa no tiene render_id —
// es un flujo independiente del render de video/imagen (ver spec).
@Schema({ collection: 'destinos_wordpress', timestamps: true })
export class DestinoWordpress {
  @Prop({ required: true, type: Types.ObjectId })
  nota_id: Types.ObjectId;

  @Prop({ required: true, type: Types.ObjectId })
  pagina_id: Types.ObjectId;

  @Prop({
    required: true,
    enum: ['programado', 'pendiente', 'publicando', 'publicado', 'error', 'despublicado'],
    default: 'pendiente',
  })
  estado: DestinoWordpressEstado;

  @Prop()
  wp_post_id?: number;

  @Prop()
  wp_post_url?: string;

  @Prop()
  error_message?: string;

  // Imagen asignada a este destino (round-robin sobre imagenes_paths al crear).
  @Prop()
  imagen_path?: string;

  // Lo que la IA redactó para esta página: caché (un reintento de BullMQ no
  // re-paga OpenAI) + auditoría (el GET de detalle los expone). Ausentes =
  // se publicó (o se publicará) el texto base de la nota.
  @Prop()
  titulo_ia?: string;

  @Prop()
  extracto_ia?: string;

  @Prop()
  cuerpo_ia?: string;

  // Las versiones HTML de lo que la IA redactó para esta página. Se invalidan
  // junto con las de texto cuando la nota se edita (notas-prensa.service.ts).
  @Prop()
  extracto_ia_html?: string;

  @Prop()
  cuerpo_ia_html?: string;

  @Prop({ required: true, default: 0 })
  intentos: number;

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

export const DestinoWordpressSchema = SchemaFactory.createForClass(DestinoWordpress);
DestinoWordpressSchema.index({ nota_id: 1, pagina_id: 1 }, { unique: true });

// La consulta del liberador, cada minuto: programados con hora vencida.
DestinoWordpressSchema.index({ estado: 1, programado_para: 1 });

// El pool de la portada pide los destinos publicados de UN medio en las
// últimas 24 h (`CandidatosService.poolPropio`). El índice único de arriba
// arranca por `nota_id`, que esa consulta no conoce, así que no le servía: se
// recorrían todos los destinos de la colección en cada acción del tablero.
DestinoWordpressSchema.index({ pagina_id: 1, estado: 1, updatedAt: -1 });
