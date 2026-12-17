import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type HashtagDocument = HydratedDocument<Hashtag>;

@Schema({ collection: 'hashtags', timestamps: true })
export class Hashtag {
  @Prop({ required: true })
  termino: string;

  @Prop({ required: true })
  termino_normalizado: string;

  @Prop({ required: true, default: 1 })
  usos: number;
}

export const HashtagSchema = SchemaFactory.createForClass(Hashtag);
HashtagSchema.index({ termino_normalizado: 1 }, { unique: true });
