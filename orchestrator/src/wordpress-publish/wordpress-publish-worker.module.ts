import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { MongooseModule } from '@nestjs/mongoose';
import { RenderEventsModule } from '../events/render-events.module';
import { Pagina, PaginaSchema } from '../paginas/pagina.schema';
import {
  NotaPrensa,
  NotaPrensaSchema,
} from '../notas-prensa/nota-prensa.schema';
import {
  DestinoWordpress,
  DestinoWordpressSchema,
} from '../notas-prensa/destino-wordpress.schema';
import { WordpressClientModule } from './wordpress-client.module';
import { WordpressPublishProcessor } from './wordpress-publish.processor';
import { WORDPRESS_PUBLISH_QUEUE_NAME } from './wordpress-publish-queue.service';
import { NoticiasIaModule } from '../noticias/noticias-ia.module';

@Module({
  imports: [
    BullModule.registerQueue({ name: WORDPRESS_PUBLISH_QUEUE_NAME }),
    MongooseModule.forFeature([
      { name: DestinoWordpress.name, schema: DestinoWordpressSchema },
      { name: NotaPrensa.name, schema: NotaPrensaSchema },
      { name: Pagina.name, schema: PaginaSchema },
    ]),
    RenderEventsModule,
    WordpressClientModule,
    NoticiasIaModule,
  ],
  providers: [WordpressPublishProcessor],
})
export class WordpressPublishWorkerModule {}
