import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type IndicadoresDocument = HydratedDocument<Indicadores>;

export const INDICADORES_SINGLETON_ID = 'singleton';

// Documento singleton (1 solo doc en la colección). El _id se ancla a un
// string fijo (en vez del ObjectId autogenerado de siempre) para que el
// upsert de IndicadoresService.actualizar() filtre por _id — un filtro {}
// sin índice único permite que dos upserts concurrentes sin doc previo
// inserten DOS documentos (carrera real, no solo teórica) y que un
// findOne({}) sin sort no garantice cuál de los dos devuelve.
@Schema({ collection: 'portada_indicadores', timestamps: true })
export class Indicadores {
  @Prop({ type: String, default: INDICADORES_SINGLETON_ID })
  _id: string;

  @Prop({ default: 'Bs 11,80' })
  dolar_oficial: string;

  // El documento editorial pide el dólar "siempre con fuente y actualización",
  // y deja a Dirección decidir si se muestra el oficial, el paralelo o ambos.
  // El paralelo no tiene fuente automática (el BCB solo publica el oficial):
  // se carga a mano por el PATCH y, vacío, la portada simplemente no lo pinta.
  @Prop({ default: 'BCB' })
  dolar_fuente: string;

  // Cuándo cambió EL DÓLAR, no cuándo se tocó el documento. La portada imprime
  // esta fecha al lado de la cifra ("BCB · 11 ago"), y `updatedAt` se mueve con
  // cualquier escritura —el clima se actualiza todos los días a las 05:30—, así
  // que usándolo se imprimía una fecha fresca al lado de un valor viejo cada vez
  // que el scraping del BCB fallaba y el del clima no. Se escribe en
  // `actualizar()` solo cuando llega un `dolar_oficial` distinto.
  @Prop({ type: Date })
  dolar_actualizado?: Date;

  @Prop({ default: '' })
  dolar_paralelo: string;

  @Prop({ default: '2,68' })
  ufv: string;

  // "La UFV, combustible, precios u otros datos se incorporan según la
  // coyuntura" (documento editorial): la UFV se puede apagar en toda la red sin
  // tocar los 20 templates, y `datos_coyuntura` es la puerta para los otros.
  @Prop({ default: true })
  mostrar_ufv: boolean;

  @Prop({ type: [{ rotulo: String, valor: String }], default: [] })
  datos_coyuntura: { rotulo: string; valor: string }[];

  // Clave = región (mismo vocabulario que Pagina.region), valor = texto libre
  // del clima para esa región (ej. "Soleado, 24°C").
  @Prop({ type: Object, default: {} })
  clima_por_region: Record<string, string>;

  // Pronóstico SEMANAL por región — es lo que pide el documento editorial
  // ("clima semanal: pronóstico de la ciudad o región del medio"). El clima del
  // día de arriba sale del primer elemento de esta misma serie, no de otra
  // consulta.
  @Prop({ type: Object, default: {} })
  clima_semana_por_region: Record<string, DiaDeClima[]>;
}

// Un día del pronóstico semanal. `dia` ya viene abreviado y en mayúsculas
// ("JUE") porque es lo que imprime la portada; `codigo` es el WMO weather code
// de Open-Meteo, que el template traduce a un ícono.
export interface DiaDeClima {
  dia: string;
  max: number;
  min: number;
  codigo: number;
}

export const IndicadoresSchema = SchemaFactory.createForClass(Indicadores);
