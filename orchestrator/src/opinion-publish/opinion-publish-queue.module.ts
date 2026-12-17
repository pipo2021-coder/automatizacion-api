import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import {
  OPINION_PUBLISH_QUEUE_NAME,
  OpinionPublishQueueService,
} from './opinion-publish-queue.service';

@Module({
  imports: [BullModule.registerQueue({ name: OPINION_PUBLISH_QUEUE_NAME })],
  providers: [OpinionPublishQueueService],
  exports: [OpinionPublishQueueService],
})
export class OpinionPublishQueueModule {}
