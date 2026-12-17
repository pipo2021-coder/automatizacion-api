import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

export const WORDPRESS_PUBLISH_QUEUE_NAME = 'wordpress-publish';

export interface WordpressPublishJobPayload {
  destinoWordpressId: string;
}

@Injectable()
export class WordpressPublishQueueService {
  constructor(
    @InjectQueue(WORDPRESS_PUBLISH_QUEUE_NAME)
    private readonly queue: Queue<WordpressPublishJobPayload>,
  ) {}

  // delayMs > 0 solo lo usa el liberador de programados, para escalonar los
  // que salen atrasados. Sin delay, las opciones quedan como siempre.
  async enqueue(destinoWordpressId: string, delayMs = 0): Promise<void> {
    await this.queue.add(
      'procesar-publicacion-wordpress',
      { destinoWordpressId },
      {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        ...(delayMs > 0 ? { delay: delayMs } : {}),
      },
    );
  }
}
