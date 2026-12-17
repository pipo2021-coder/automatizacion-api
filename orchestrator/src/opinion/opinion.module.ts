import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RenderEventsModule } from '../events/render-events.module';
import { Pagina, PaginaSchema } from '../paginas/pagina.schema';
import { WordpressClientModule } from '../wordpress-publish/wordpress-client.module';
import { OpinionPublishQueueModule } from '../opinion-publish/opinion-publish-queue.module';
import { Columna, ColumnaSchema } from './columna.schema';
import { Columnista, ColumnistaSchema } from './columnista.schema';
import { ColumnistaSitio, ColumnistaSitioSchema } from './columnista-sitio.schema';
import { DestinoColumna, DestinoColumnaSchema } from './destino-columna.schema';
import { ColumnasController } from './columnas.controller';
import { ColumnasService } from './columnas.service';
import { ColumnistasController } from './columnistas.controller';
import { ColumnistasService } from './columnistas.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Columnista.name, schema: ColumnistaSchema },
      { name: ColumnistaSitio.name, schema: ColumnistaSitioSchema },
      { name: Columna.name, schema: ColumnaSchema },
      { name: DestinoColumna.name, schema: DestinoColumnaSchema },
      { name: Pagina.name, schema: PaginaSchema },
    ]),
    OpinionPublishQueueModule,
    WordpressClientModule,
    RenderEventsModule,
  ],
  controllers: [ColumnistasController, ColumnasController],
  providers: [ColumnistasService, ColumnasService],
  exports: [ColumnistasService, ColumnasService],
})
export class OpinionModule {}
