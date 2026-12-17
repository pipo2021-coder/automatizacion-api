import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

export const RENDER_QUEUE_NAME = 'render';

export interface RenderJobPayload {
  renderId: string;
}

@Injectable()
export class RenderQueueService {
  constructor(
    @InjectQueue(RENDER_QUEUE_NAME)
    private readonly queue: Queue<RenderJobPayload>,
  ) {}

  async enqueue(renderId: string): Promise<void> {
    await this.queue.add('procesar-render', { renderId });
  }
}
