import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

export const PUBLISH_QUEUE_NAME = 'publish';

export interface PublishJobPayload {
  destinoId: string;
}

@Injectable()
export class PublishQueueService {
  constructor(
    @InjectQueue(PUBLISH_QUEUE_NAME)
    private readonly queue: Queue<PublishJobPayload>,
  ) {}

  async enqueue(destinoId: string, delayMs = 0): Promise<void> {
    await this.queue.add(
      'procesar-publicacion',
      { destinoId },
      {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        delay: delayMs,
      },
    );
  }
}
