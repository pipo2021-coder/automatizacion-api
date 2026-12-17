import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { TEXTOS_QUEUE_NAME, TextosQueueService } from './textos-queue.service';

describe('TextosQueueService', () => {
  let service: TextosQueueService;
  const addMock = jest.fn();

  beforeEach(async () => {
    addMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TextosQueueService,
        {
          provide: getQueueToken(TEXTOS_QUEUE_NAME),
          useValue: { add: addMock },
        },
      ],
    }).compile();

    service = module.get<TextosQueueService>(TextosQueueService);
  });

  it('enqueues a job with the trabajoId under the generar-textos job name', async () => {
    await service.enqueue('trabajo-1');

    expect(addMock).toHaveBeenCalledWith('generar-textos', {
      trabajoId: 'trabajo-1',
    });
  });
});
