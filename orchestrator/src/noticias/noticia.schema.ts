// Espejo del schema del news-scraper-service (dueño). Mantener sincronizados — regla ya vigente para Pagina.
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type NoticiaEstado =
  | 'extraida'
  | 'procesando'
  | 'duplicada'
  | 'descartada'
  | 'reescrita'
  | 'publicada'
  | 'error_extraccion'
  | 'error_ia'
  | 'error_publicacion';

export const ESTADOS_NOTICIA: NoticiaEstado[] = [
  'extraida', 'procesando', 'duplicada', 'descartada', 'reescrita', 'publicada',
  'error_extraccion', 'error_ia', 'error_publicacion',
];

@Schema({ collection: 'noticias', timestamps: true })
export class Noticia {
  // Índice único = dedup duro: una URL nunca se re-extrae ni se re-publica.
  @Prop({ required: true, unique: true })
  url: string;

  @Prop({ type: Types.ObjectId, required: true })
  fuente_id: Types.ObjectId;

  // Opcionales porque un doc en error_extraccion registra la URL sin contenido
  // (así la URL fallida no se re-descubre en cada corrida).
  @Prop() titulo_original?: string;
  @Prop() cuerpo_original?: string;
  @Prop() imagen_url?: string;
  @Prop() fecha_original?: Date;

  // Categoría WP heredada de la fuente al extraer (p.ej. Diez → 'deportes');
  // ausente = el publicador usa la categoría global NOTICIAS_WP_CATEGORIA_SLUG.
  @Prop() categoria_slug?: string;

  @Prop({ required: true, enum: ESTADOS_NOTICIA, default: 'extraida' })
  estado: NoticiaEstado;

  @Prop() error_message?: string;

  // Campos que escribe el orchestrator (pipeline IA + publicación):
  @Prop({ type: [Number], default: undefined }) embedding?: number[];
  @Prop() titulo_reescrito?: string;
  @Prop() cuerpo_reescrito?: string;
  @Prop() region?: string; // región (departamento/El Alto) o 'nacional'
  // Región del MEDIO de origen (La Patria → Oruro), estampada por el
  // news-scraper al extraer. Es la pista que se le pasa a la IA para que una
  // noticia local de un medio departamental no caiga en "nacional".
  @Prop() region_fuente?: string;
  @Prop({ required: true, default: 0 }) intentos_ia: number;
  @Prop({ type: Types.ObjectId }) nota_prensa_id?: Types.ObjectId;
  // 1 nota por página desde la redacción propia por página (nota_prensa_id
  // queda como compat con la primera).
  @Prop({ type: [Types.ObjectId], default: [] }) notas_prensa_ids: Types.ObjectId[];
  @Prop({ type: [Types.ObjectId], default: [] }) paginas_publicadas: Types.ObjectId[];

  // --- Agrupación por hecho (varios medios cubren la misma noticia) ---
  // La cobertura es la señal de importancia: cuántas FUENTES distintas
  // publicaron el mismo hecho. Decide la prioridad de procesamiento y a
  // cuántas páginas llega (ver selector-paginas.ts).
  @Prop({ required: true, default: 1 }) cobertura_medios: number;
  // Fotos aportadas por los duplicados: antes se descartaban junto con la
  // noticia. Se reparten entre las páginas para que el mismo hecho no salga
  // con la foto idéntica en toda la red.
  @Prop({ type: [String], default: [] }) imagenes_url: string[];
  // En una noticia 'duplicada', a cuál pertenece el hecho. Auditoría + permite
  // reconstruir el grupo sin recalcular embeddings.
  @Prop({ type: Types.ObjectId }) duplicada_de?: Types.ObjectId;
}

export type NoticiaDocument = HydratedDocument<Noticia>;
export const NoticiaSchema = SchemaFactory.createForClass(Noticia);

// El pipeline del orchestrator reclama por estado en orden de llegada.
NoticiaSchema.index({ estado: 1, createdAt: 1 });

// Agrupación: se traen las pendientes con embedding para armar los grupos.
NoticiaSchema.index({ estado: 1, cobertura_medios: -1 });

// La portada resuelve la cobertura de sus candidatos buscando la noticia que
// referencia cada nota (`CandidatosService.coberturas`). Sin este índice, cada
// tablero recorría la colección entera una vez por lote de candidatos — con el
// N+1 que había antes, una vez POR NOTA. Multikey: `notas_prensa_ids` es un
// array, así que Mongo indexa cada elemento.
NoticiaSchema.index({ notas_prensa_ids: 1 });
