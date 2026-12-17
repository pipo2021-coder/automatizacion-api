import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { RENDER_QUEUE_NAME, RenderQueueService } from './render-queue.service';

describe('RenderQueueService', () => {
  let service: RenderQueueService;
  const addMock = jest.fn();

  beforeEach(async () => {
    addMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RenderQueueService,
        { provide: getQueueToken(RENDER_QUEUE_NAME), useValue: { add: addMock } },
      ],
    }).compile();

    service = module.get<RenderQueueService>(RenderQueueService);
  });

  it('adds a job to the render queue with the renderId payload', async () => {
    await service.enqueue('render-1');

    expect(addMock).toHaveBeenCalledWith('procesar-render', {
      renderId: 'render-1',
    });
  });
});
