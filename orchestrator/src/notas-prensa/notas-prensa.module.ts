import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RenderEventsModule } from '../events/render-events.module';
import { Pagina, PaginaSchema } from '../paginas/pagina.schema';
import { WordpressClientModule } from '../wordpress-publish/wordpress-client.module';
import { WordpressPublishQueueModule } from '../wordpress-publish/wordpress-publish-queue.module';
import { DestinoWordpress, DestinoWordpressSchema } from './destino-wordpress.schema';
import { NotaPrensa, NotaPrensaSchema } from './nota-prensa.schema';
import { NotasPrensaController } from './notas-prensa.controller';
import { NotasPrensaService } from './notas-prensa.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: NotaPrensa.name, schema: NotaPrensaSchema },
      { name: DestinoWordpress.name, schema: DestinoWordpressSchema },
      { name: Pagina.name, schema: PaginaSchema },
    ]),
    WordpressPublishQueueModule,
    WordpressClientModule,
    RenderEventsModule,
  ],
  controllers: [NotasPrensaController],
  providers: [NotasPrensaService],
  exports: [NotasPrensaService],
})
export class NotasPrensaModule {}
