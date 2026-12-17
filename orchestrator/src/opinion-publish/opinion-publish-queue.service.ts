import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

export const OPINION_PUBLISH_QUEUE_NAME = 'opinion-publish';

export interface OpinionPublishJobPayload {
  destinoColumnaId: string;
}

@Injectable()
export class OpinionPublishQueueService {
  constructor(
    @InjectQueue(OPINION_PUBLISH_QUEUE_NAME)
    private readonly queue: Queue<OpinionPublishJobPayload>,
  ) {}

  // delayMs > 0 solo lo usa el liberador de programados, para escalonar los
  // que salen atrasados. Sin delay, las opciones quedan como siempre.
  async enqueue(destinoColumnaId: string, delayMs = 0): Promise<void> {
    await this.queue.add(
      'procesar-publicacion-columna',
      { destinoColumnaId },
      {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        ...(delayMs > 0 ? { delay: delayMs } : {}),
      },
    );
  }
}
