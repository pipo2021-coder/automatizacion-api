import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { RenderJob } from '../trabajos/render-job.schema';
import { MediaPublicoController } from './media-publico.controller';
import { firmarMedia } from './media-url.util';

describe('MediaPublicoController', () => {
  let controller: MediaPublicoController;
  const renderJobFindByIdExecMock = jest.fn();
  const configValues: Record<string, string> = {
    RENDER_SERVICE_ROOT: '/render-root',
    MEDIA_URL_SECRET: 'test-secret',
  };

  beforeEach(async () => {
    renderJobFindByIdExecMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [MediaPublicoController],
      providers: [
        {
          provide: ConfigService,
          useValue: { get: jest.fn((key: string) => configValues[key]) },
        },
        {
          provide: getModelToken(RenderJob.name),
          useValue: {
            findById: jest.fn(() => ({ exec: renderJobFindByIdExecMock })),
          },
        },
      ],
    }).compile();

    controller = module.get<MediaPublicoController>(MediaPublicoController);
  });

  function mockResponse() {
    return {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
      setHeader: jest.fn(),
      headersSent: false,
    } as any;
  }

  it('responds 403 when the signature is invalid', async () => {
    const res = mockResponse();

    await controller.mediaPublico('render-1', '9999999999', 'firma-invalida', res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(renderJobFindByIdExecMock).not.toHaveBeenCalled();
  });

  it('responds 403 when the signature has expired', async () => {
    const res = mockResponse();
    const expVencido = Math.floor(Date.now() / 1000) - 100;

    await controller.mediaPublico(
      'render-1',
      String(expVencido),
      'cualquier-firma',
      res,
    );

    expect(res.status).toHaveBeenCalledWith(403);
  });

  it('responds 404 when the signature is valid but the render has no output_path', async () => {
    const { exp, sig } = firmarMedia('render-1', 'test-secret');
    renderJobFindByIdExecMock.mockResolvedValue({ output_path: undefined });
    const res = mockResponse();

    await controller.mediaPublico('render-1', String(exp), sig, res);

    expect(res.status).toHaveBeenCalledWith(404);
  });
});
