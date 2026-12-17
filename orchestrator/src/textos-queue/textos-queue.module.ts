import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { TEXTOS_QUEUE_NAME, TextosQueueService } from './textos-queue.service';

@Module({
  imports: [BullModule.registerQueue({ name: TEXTOS_QUEUE_NAME })],
  providers: [TextosQueueService],
  exports: [TextosQueueService],
})
export class TextosQueueModule {}
