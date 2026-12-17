import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { RENDER_QUEUE_NAME, RenderQueueService } from './render-queue.service';

@Module({
  imports: [BullModule.registerQueue({ name: RENDER_QUEUE_NAME })],
  providers: [RenderQueueService],
  exports: [RenderQueueService],
})
export class RenderQueueModule {}
