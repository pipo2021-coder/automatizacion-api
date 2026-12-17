import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { WordpressClientModule } from '../wordpress-publish/wordpress-client.module';
import { Columnista, ColumnistaSchema } from './columnista.schema';
import { ColumnistaSitio, ColumnistaSitioSchema } from './columnista-sitio.schema';
import { ColumnistaSyncService } from './columnista-sync.service';

// Módulo propio a propósito: el processor de la cola lo necesita, y meterlo
// dentro de OpinionModule (que importa OpinionPublishQueueModule) dejaría el
// terreno listo para un ciclo real de NestJS. Mismo criterio que MetaGraphModule.
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Columnista.name, schema: ColumnistaSchema },
      { name: ColumnistaSitio.name, schema: ColumnistaSitioSchema },
    ]),
    WordpressClientModule,
  ],
  providers: [ColumnistaSyncService],
  exports: [ColumnistaSyncService],
})
export class ColumnistaSyncModule {}
