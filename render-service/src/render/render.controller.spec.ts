import { Test, TestingModule } from '@nestjs/testing';
import { RenderController } from './render.controller';
import { RenderService } from './render.service';

describe('RenderController', () => {
  let controller: RenderController;
  const renderMock = jest.fn();

  beforeEach(async () => {
    renderMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [RenderController],
      providers: [{ provide: RenderService, useValue: { render: renderMock } }],
    }).compile();

    controller = module.get<RenderController>(RenderController);
  });

  it('delegates to RenderService.render with the request body', async () => {
    renderMock.mockResolvedValue({ outputPath: '/data/rendered/out.mp4' });

    const result = await controller.render({
      videoPath: '/in.mp4',
      pageId: '507f1f77bcf86cd799439011',
      text: 'Titular',
    });

    expect(result).toEqual({ outputPath: '/data/rendered/out.mp4' });
    expect(renderMock).toHaveBeenCalledWith({
      videoPath: '/in.mp4',
      pageId: '507f1f77bcf86cd799439011',
      text: 'Titular',
    });
  });

  it('passes subtitle through to RenderService.render when provided', async () => {
    renderMock.mockResolvedValue({ outputPath: '/data/rendered/out.mp4' });

    await controller.render({
      videoPath: '/in.mp4',
      pageId: '507f1f77bcf86cd799439011',
      text: 'Titular',
      subtitle: 'Bajada del titular',
    });

    expect(renderMock).toHaveBeenCalledWith({
      videoPath: '/in.mp4',
      pageId: '507f1f77bcf86cd799439011',
      text: 'Titular',
      subtitle: 'Bajada del titular',
    });
  });
});
