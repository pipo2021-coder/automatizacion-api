import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type OrigenFijado = 'manual' | 'flag';
export type PortadaBorradorDocument = HydratedDocument<PortadaBorrador>;

@Schema({ _id: false })
export class SlotFijado {
  @Prop({ required: true }) posicion: number;
  @Prop({ required: true, type: Types.ObjectId }) nota_prensa_id: Types.ObjectId;
  @Prop({ required: true, enum: ['manual', 'flag'] }) origen: OrigenFijado;
}
export const SlotFijadoSchema = SchemaFactory.createForClass(SlotFijado);

// Task 23 (asignador semántico, Capa 1): cache de la última asignación de
// AsignadorIaService — posicion → nota_prensa_id, solo para posiciones que
// estaban libres (fijados/flags nunca entran acá). No tiene `origen`: en el
// tablero se aplica siempre como 'auto', nunca pinnea.
@Schema({ _id: false })
export class AsignacionIaSlot {
  @Prop({ required: true }) posicion: number;
  @Prop({ required: true, type: Types.ObjectId }) nota_prensa_id: Types.ObjectId;
}
export const AsignacionIaSlotSchema = SchemaFactory.createForClass(AsignacionIaSlot);

// Textos que el editor corrigió a mano para ESTA edición. Vive acá y no en
// `portada_textos` a propósito: ese cache está keyeado por `presupuesto_hash`,
// que incluye VERSION_AJUSTE — subirla (dos veces en dos días la semana del
// 2026-08-30) borraría en silencio todo el trabajo del editor. Además su clave
// es global por (nota, template, zona), así que un texto editado para la
// portada de hoy reaparecería mañana y en los otros medios.
//
// La identidad de la entrada es la NOTA: `posicion` es derivado y se recalcula
// en cada acción del tablero (ver reconciliarPorNota).
@Schema({ _id: false })
export class TextoEditado {
  @Prop({ required: true }) posicion: number;
  @Prop({ required: true, type: Types.ObjectId }) nota_prensa_id: Types.ObjectId;
  // clave del campo -> texto, o lista de textos si el template lo declara como
  // `estructuras` (párrafos de un bloque).
  @Prop({ required: true, type: Object }) campos: Record<string, string | string[]>;
}
export const TextoEditadoSchema = SchemaFactory.createForClass(TextoEditado);

@Schema({ collection: 'portada_borradores', timestamps: true })
export class PortadaBorrador {
  @Prop({ required: true, type: Types.ObjectId }) pagina_id: Types.ObjectId;
  @Prop({ required: true }) fecha: string; // YYYY-MM-DD America/La_Paz
  @Prop({ type: [SlotFijadoSchema], default: [] }) slots_fijados: SlotFijado[];
  // Notas marcadas "va en portada" (destacar_portada) que el editor sacó de
  // ESTA edición. El flag es movible pero no removible por diseño, y además no
  // muere con la edición que lo usó: vale 24h desde que se creó la nota, así
  // que se arrastra a la siguiente. El veto vive acá, en el borrador, para que
  // sea por edición y por medio y muera cuando la edición sale — igual que
  // `slots_fijados`. Vetar NO desmarca la nota: puede seguir yendo en la
  // portada de los otros medios. Se deshace volviendo a fijarla.
  @Prop({ type: [Types.ObjectId], default: [] }) flags_vetadas: Types.ObjectId[];
  // Task 23: asignación IA cacheada + hash del pool libre que la generó.
  // TableroService solo vuelve a llamar a AsignadorIaService cuando
  // `asignacion_ia_pool_hash` no matchea el hash recién calculado (pool de
  // candidatos libres o posiciones libres distinto al de la última corrida)
  // — mismo criterio de cache-por-hash que `presupuesto_hash` en
  // portada-texto.schema.ts, no hace falta invalidar a mano.
  @Prop({ type: [AsignacionIaSlotSchema], default: [] }) asignacion_ia: AsignacionIaSlot[];
  @Prop({ required: false }) asignacion_ia_pool_hash?: string;
  @Prop({ type: [TextoEditadoSchema], default: [] }) textos_editados: TextoEditado[];
}

export const PortadaBorradorSchema = SchemaFactory.createForClass(PortadaBorrador);
PortadaBorradorSchema.index({ pagina_id: 1, fecha: 1 }, { unique: true });
