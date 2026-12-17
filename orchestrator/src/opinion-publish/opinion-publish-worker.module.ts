import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { MongooseModule } from '@nestjs/mongoose';
import { RenderEventsModule } from '../events/render-events.module';
import { Pagina, PaginaSchema } from '../paginas/pagina.schema';
import { WordpressClientModule } from '../wordpress-publish/wordpress-client.module';
import { Columna, ColumnaSchema } from '../opinion/columna.schema';
import { Columnista, ColumnistaSchema } from '../opinion/columnista.schema';
import { DestinoColumna, DestinoColumnaSchema } from '../opinion/destino-columna.schema';
import { ColumnistaSyncModule } from '../opinion/columnista-sync.module';
import { OpinionPublishProcessor } from './opinion-publish.processor';
import { OPINION_PUBLISH_QUEUE_NAME } from './opinion-publish-queue.service';

@Module({
  imports: [
    BullModule.registerQueue({ name: OPINION_PUBLISH_QUEUE_NAME }),
    MongooseModule.forFeature([
      { name: DestinoColumna.name, schema: DestinoColumnaSchema },
      { name: Columna.name, schema: ColumnaSchema },
      { name: Columnista.name, schema: ColumnistaSchema },
      { name: Pagina.name, schema: PaginaSchema },
    ]),
    RenderEventsModule,
    WordpressClientModule,
    ColumnistaSyncModule,
  ],
  providers: [OpinionPublishProcessor],
})
export class OpinionPublishWorkerModule {}
