import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type PropiedadGaDocument = HydratedDocument<PropiedadGa>;

// Mapa página → propiedad de GA4. Vive en una colección propia del
// orchestrator en vez de sumar un campo a `paginas` porque `Pagina` es de
// render-service y acá es un mirror de SOLO LECTURA (ver CLAUDE.md §3): meterle
// un campo que escribe el orchestrator rompería esa regla, y este dato no lo
// necesita el render para nada.
@Schema({ collection: 'analitica_propiedades', timestamps: true })
export class PropiedadGa {
  @Prop({ type: Types.ObjectId, required: true, unique: true })
  pagina_id: Types.ObjectId;

  // El Property ID numérico de GA4 ("412345678"), NO el measurement id
  // `G-XXXXXXXXXX` que va en el HTML del sitio: la Data API solo entiende el
  // primero, y confundirlos es el error clásico al configurar esto.
  @Prop({ required: true })
  property_id: string;

  // Un sitio se saca del reporte sin perder su id configurado.
  @Prop({ default: true })
  activa: boolean;
}

export const PropiedadGaSchema = SchemaFactory.createForClass(PropiedadGa);
