import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Fuente, FuenteSchema } from './fuente.schema';
import { FuentesController } from './fuentes.controller';
import { IngestaModule } from '../ingesta/ingesta.module';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: Fuente.name, schema: FuenteSchema }]),
    IngestaModule,
  ],
  controllers: [FuentesController],
})
export class FuentesModule {}
