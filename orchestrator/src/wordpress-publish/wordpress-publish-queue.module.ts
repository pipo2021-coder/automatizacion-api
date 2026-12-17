import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import {
  WORDPRESS_PUBLISH_QUEUE_NAME,
  WordpressPublishQueueService,
} from './wordpress-publish-queue.service';

@Module({
  imports: [BullModule.registerQueue({ name: WORDPRESS_PUBLISH_QUEUE_NAME })],
  providers: [WordpressPublishQueueService],
  exports: [WordpressPublishQueueService],
})
export class WordpressPublishQueueModule {}
