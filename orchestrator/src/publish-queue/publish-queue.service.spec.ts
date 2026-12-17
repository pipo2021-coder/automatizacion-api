import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { PUBLISH_QUEUE_NAME, PublishQueueService } from './publish-queue.service';

describe('PublishQueueService', () => {
  let service: PublishQueueService;
  const addMock = jest.fn();

  beforeEach(async () => {
    addMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PublishQueueService,
        { provide: getQueueToken(PUBLISH_QUEUE_NAME), useValue: { add: addMock } },
      ],
    }).compile();

    service = module.get<PublishQueueService>(PublishQueueService);
  });

  it('enqueues a job with the destinoId', async () => {
    await service.enqueue('destino-1');

    expect(addMock).toHaveBeenCalledWith('procesar-publicacion', { destinoId: 'destino-1' }, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      delay: 0,
    });
  });

  it('passes through a custom delay for staggered publishing', async () => {
    await service.enqueue('destino-1', 15000);

    expect(addMock).toHaveBeenCalledWith('procesar-publicacion', { destinoId: 'destino-1' }, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      delay: 15000,
    });
  });
});
