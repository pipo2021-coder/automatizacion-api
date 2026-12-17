import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { MongooseModule } from '@nestjs/mongoose';
import { RenderEventsModule } from '../events/render-events.module';
import { Pagina, PaginaSchema } from '../paginas/pagina.schema';
import { PublicacionesModule } from '../publicaciones/publicaciones.module';
import { Destino, DestinoSchema } from '../publicaciones/destino.schema';
import { RenderJob, RenderJobSchema } from '../trabajos/render-job.schema';
import { Trabajo, TrabajoSchema } from '../trabajos/trabajo.schema';
import { MetaGraphModule } from './meta-graph.module';
import { PublishProcessor } from './publish.processor';
import { PUBLISH_QUEUE_NAME } from './publish-queue.service';

@Module({
  imports: [
    BullModule.registerQueue({ name: PUBLISH_QUEUE_NAME }),
    MongooseModule.forFeature([
      { name: Destino.name, schema: DestinoSchema },
      { name: RenderJob.name, schema: RenderJobSchema },
      { name: Trabajo.name, schema: TrabajoSchema },
      { name: Pagina.name, schema: PaginaSchema },
    ]),
    RenderEventsModule,
    PublicacionesModule,
    MetaGraphModule,
  ],
  providers: [PublishProcessor],
})
export class PublishWorkerModule {}
