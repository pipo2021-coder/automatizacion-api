import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { MongooseModule } from '@nestjs/mongoose';
import { RenderEventsModule } from '../events/render-events.module';
import { Pagina, PaginaSchema } from '../paginas/pagina.schema';
import { RenderQueueModule } from '../queue/render-queue.module';
import { RenderJob, RenderJobSchema } from '../trabajos/render-job.schema';
import { Trabajo, TrabajoSchema } from '../trabajos/trabajo.schema';
import { TextosIaModule } from '../textos-ia/textos-ia.module';
import { GeneracionTextosProcessor } from './generacion-textos.processor';
import { TEXTOS_QUEUE_NAME } from './textos-queue.service';

@Module({
  imports: [
    BullModule.registerQueue({ name: TEXTOS_QUEUE_NAME }),
    MongooseModule.forFeature([
      { name: Trabajo.name, schema: TrabajoSchema },
      { name: Pagina.name, schema: PaginaSchema },
      { name: RenderJob.name, schema: RenderJobSchema },
    ]),
    RenderEventsModule,
    RenderQueueModule,
    TextosIaModule,
  ],
  providers: [GeneracionTextosProcessor],
})
export class TextosWorkerModule {}
