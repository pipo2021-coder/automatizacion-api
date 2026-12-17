import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { MongooseModule } from '@nestjs/mongoose';
import { RenderEventsModule } from '../events/render-events.module';
import { PublicacionesModule } from '../publicaciones/publicaciones.module';
import { RenderJob, RenderJobSchema } from '../trabajos/render-job.schema';
import { Trabajo, TrabajoSchema } from '../trabajos/trabajo.schema';
import { TextosQueueModule } from '../textos-queue/textos-queue.module';
import { DOWNLOAD_QUEUE_NAME } from './download-queue.service';
import { DownloadProcessor } from './download.processor';
import { YtDlpClient } from './yt-dlp-client';

@Module({
  imports: [
    BullModule.registerQueue({ name: DOWNLOAD_QUEUE_NAME }),
    MongooseModule.forFeature([
      { name: Trabajo.name, schema: TrabajoSchema },
      { name: RenderJob.name, schema: RenderJobSchema },
    ]),
    RenderEventsModule,
    TextosQueueModule,
    PublicacionesModule,
  ],
  providers: [DownloadProcessor, YtDlpClient],
})
export class DownloadWorkerModule {}
