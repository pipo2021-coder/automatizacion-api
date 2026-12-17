import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PUBLISH_QUEUE_NAME, PublishQueueService } from './publish-queue.service';

@Module({
  imports: [BullModule.registerQueue({ name: PUBLISH_QUEUE_NAME })],
  providers: [PublishQueueService],
  exports: [PublishQueueService],
})
export class PublishQueueModule {}
