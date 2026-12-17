import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { MongooseModule } from '@nestjs/mongoose';
import { RenderEventsModule } from '../events/render-events.module';
import { RenderJob, RenderJobSchema } from '../trabajos/render-job.schema';
import { Trabajo, TrabajoSchema } from '../trabajos/trabajo.schema';
import { RenderClient } from './render-client';
import { RenderProcessor } from './render.processor';
import { RENDER_QUEUE_NAME } from './render-queue.service';

@Module({
  imports: [
    HttpModule,
    BullModule.registerQueue({ name: RENDER_QUEUE_NAME }),
    MongooseModule.forFeature([
      { name: Trabajo.name, schema: TrabajoSchema },
      { name: RenderJob.name, schema: RenderJobSchema },
    ]),
    RenderEventsModule,
  ],
  providers: [RenderClient, RenderProcessor],
})
export class RenderWorkerModule {}
