import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import {
  WORDPRESS_PUBLISH_QUEUE_NAME,
  WordpressPublishQueueService,
} from './wordpress-publish-queue.service';

describe('WordpressPublishQueueService', () => {
  let service: WordpressPublishQueueService;
  const addMock = jest.fn();

  beforeEach(async () => {
    addMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WordpressPublishQueueService,
        { provide: getQueueToken(WORDPRESS_PUBLISH_QUEUE_NAME), useValue: { add: addMock } },
      ],
    }).compile();

    service = module.get<WordpressPublishQueueService>(WordpressPublishQueueService);
  });

  it('encola con attempts:3 y backoff exponencial', async () => {
    await service.enqueue('destino-1');

    expect(addMock).toHaveBeenCalledWith(
      'procesar-publicacion-wordpress',
      { destinoWordpressId: 'destino-1' },
      { attempts: 3, backoff: { type: 'exponential', delay: 5000 } },
    );
  });

  it('pasa el delay a BullMQ cuando se pide (liberación escalonada de programados)', async () => {
    await service.enqueue('destino-1', 30000);

    expect(addMock).toHaveBeenCalledWith(
      'procesar-publicacion-wordpress',
      { destinoWordpressId: 'destino-1' },
      { attempts: 3, backoff: { type: 'exponential', delay: 5000 }, delay: 30000 },
    );
  });
});
