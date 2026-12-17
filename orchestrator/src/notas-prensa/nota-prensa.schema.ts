import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type NotaPrensaEstadoGeneral = 'procesando' | 'completo';

export type NotaPrensaOrigen = 'usuario' | 'scraper';

export type NotaPrensaDocument = HydratedDocument<NotaPrensa>;

@Schema({ collection: 'notas_prensa', timestamps: true })
export class NotaPrensa {
  @Prop({ required: true, type: Types.ObjectId })
  usuario_id: Types.ObjectId;

  @Prop({ required: true })
  titulo: string;

  // Texto plano — WordpressPublishProcessor lo parte en párrafos (<p>) por
  // doble salto de línea antes de mandarlo a la REST API de cada sitio.
  @Prop({ required: true })
  cuerpo: string;

  // El MISMO cuerpo en HTML, cuando lo redactó la IA con bloques. Ausente =
  // el processor arma los <p> como siempre. `cuerpo` sigue siendo la fuente
  // para todo lo demás (las portadas del Módulo E lo leen y no entienden HTML).
  @Prop({ required: false })
  cuerpo_html?: string;

  // Legacy: notas pre-multimagen (741 en prod) solo tienen este campo. En
  // notas nuevas se setea = imagenes_paths[0] para que cualquier lectura
  // vieja siga funcionando.
  @Prop({ required: false })
  imagen_path?: string;

  // Pool de la nota; cada destino recibe una por round-robin al crear.
  @Prop({ type: [String], default: undefined })
  imagenes_paths?: string[];

  // true solo para notas creadas a mano (Módulo C): el worker redacta una
  // versión propia por página. Las del Módulo D quedan en false porque YA
  // vienen redactadas por página — sin esto se reescribirían dos veces.
  @Prop({ default: false })
  reescribir_ia: boolean;

  // De dónde salió la nota: la UI del equipo o el scraper del Módulo D. Es un
  // campo propio (no derivado de reescribir_ia) a pedido del frontend —
  // reescribir_ia es un flag de comportamiento y puede dejar de correlacionar.
  // Las notas de prod anteriores a este campo no lo tienen: el listado lo
  // deriva de reescribir_ia solo para esos documentos legacy.
  @Prop({ enum: ['usuario', 'scraper'], default: 'usuario' })
  origen: NotaPrensaOrigen;

  @Prop({ required: true })
  categoria_slug: string;

  // Opcional — si no se manda, WordPress genera un excerpt automático
  // truncando el cuerpo (comportamiento histórico, sin este campo). Existe
  // para que el usuario controle qué se muestra como bajada/subtítulo sin
  // depender del largo real del cuerpo (con un cuerpo corto, el auto-generado
  // termina siendo idéntico al cuerpo entero — se ve "duplicado" en temas que
  // muestran ambos).
  @Prop({ required: false })
  extracto?: string;

  // La bajada con énfasis inline ya convertido. Sin <p>: WordPress se lo agrega
  // solo al renderizar el excerpt.
  @Prop({ required: false })
  extracto_html?: string;

  @Prop({ required: true, type: [Types.ObjectId] })
  paginas_ids: Types.ObjectId[];

  @Prop({
    required: true,
    enum: ['procesando', 'completo'],
    default: 'procesando',
  })
  estado_general: NotaPrensaEstadoGeneral;

  // Módulo E (portadas): marca la nota como candidata a destacarse en la
  // portada del sitio. posicion_portada ordena el slot cuando hay varias
  // destacadas el mismo día — Task 7 los lee para armar los flags del día.
  @Prop({ default: false })
  destacar_portada: boolean;

  @Prop({ required: false })
  posicion_portada?: number;
}

export const NotaPrensaSchema = SchemaFactory.createForClass(NotaPrensa);

// El listado es compartido (todos ven todas, 2026-07-30) y ordena por
// createdAt desc — sin índice de sort, con miles de notas (2000+ en prod)
// cada GET era un collection scan + sort en memoria. El compuesto viejo
// (usuario_id, createdAt) no sirve para un sort sin filtro de usuario.
NotaPrensaSchema.index({ createdAt: -1 });
