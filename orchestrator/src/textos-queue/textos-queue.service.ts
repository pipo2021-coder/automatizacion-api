import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

export const TEXTOS_QUEUE_NAME = 'textos';

export interface TextosJobPayload {
  trabajoId: string;
}

@Injectable()
export class TextosQueueService {
  constructor(
    @InjectQueue(TEXTOS_QUEUE_NAME)
    private readonly queue: Queue<TextosJobPayload>,
  ) {}

  async enqueue(trabajoId: string): Promise<void> {
    await this.queue.add('generar-textos', { trabajoId });
  }
}
