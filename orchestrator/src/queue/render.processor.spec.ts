import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Job } from 'bullmq';
import { Types } from 'mongoose';
import { RenderEventsGateway } from '../events/render-events.gateway';
import { RenderJob } from '../trabajos/render-job.schema';
import { Trabajo } from '../trabajos/trabajo.schema';
import { RenderClient, RenderClientError } from './render-client';
import { RenderProcessor } from './render.processor';
import { RenderJobPayload } from './render-queue.service';

describe('RenderProcessor', () => {
  let processor: RenderProcessor;
  const renderJobFindByIdExecMock = jest.fn();
  const trabajoFindByIdExecMock = jest.fn();
  const trabajoFindByIdAndUpdateMock = jest.fn();
  const renderJobCountDocumentsExecMock = jest.fn();
  const renderClientRenderMock = jest.fn();
  const emitirCambioEstadoMock = jest.fn();

  let renderJobSaveMock: jest.Mock;
  let renderJobDoc: {
    id: string;
    trabajo_id: Types.ObjectId;
    pagina_id: Types.ObjectId;
    estado: string;
    output_path?: string;
    error_message?: string;
    render_started_at?: Date;
    titulo?: string;
    subtitulo?: string;
    save: jest.Mock;
  };

  beforeEach(async () => {
    renderJobFindByIdExecMock.mockReset();
    trabajoFindByIdExecMock.mockReset();
    trabajoFindByIdAndUpdateMock.mockReset();
    renderJobCountDocumentsExecMock.mockReset();
    renderClientRenderMock.mockReset();
    emitirCambioEstadoMock.mockReset();
    trabajoFindByIdAndUpdateMock.mockReturnValue({
      exec: jest.fn().mockResolvedValue(undefined),
    });

    renderJobSaveMock = jest.fn().mockResolvedValue(undefined);
    renderJobDoc = {
      id: 'render-1',
      trabajo_id: new Types.ObjectId(),
      pagina_id: new Types.ObjectId(),
      estado: 'pendiente',
      save: renderJobSaveMock,
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RenderProcessor,
        {
          provide: getModelToken(RenderJob.name),
          useValue: {
            findById: jest.fn(() => ({ exec: renderJobFindByIdExecMock })),
            countDocuments: jest.fn(() => ({
              exec: renderJobCountDocumentsExecMock,
            })),
          },
        },
        {
          provide: getModelToken(Trabajo.name),
          useValue: {
            findById: jest.fn(() => ({ exec: trabajoFindByIdExecMock })),
            findByIdAndUpdate: trabajoFindByIdAndUpdateMock,
          },
        },
        { provide: RenderClient, useValue: { render: renderClientRenderMock } },
        {
          provide: RenderEventsGateway,
          useValue: { emitirCambioEstado: emitirCambioEstadoMock },
        },
      ],
    }).compile();

    processor = module.get<RenderProcessor>(RenderProcessor);
  });

  function job(renderId: string): Job<RenderJobPayload> {
    return { data: { renderId } } as Job<RenderJobPayload>;
  }

  it('marks the render as listo with the output path, sending the RenderJob own titulo/subtitulo (not trabajo.contexto)', async () => {
    renderJobDoc.titulo = 'Título específico de este render';
    renderJobDoc.subtitulo = 'Bajada específica de este render';
    renderJobFindByIdExecMock.mockResolvedValue(renderJobDoc);
    trabajoFindByIdExecMock.mockResolvedValue({
      id: 'trabajo-1',
      tipo: 'video',
      input_path: '/uploads/video.mp4',
      contexto: 'Contexto original, no debe usarse acá',
    });
    renderClientRenderMock.mockResolvedValue({
      outputPath: 'rendered/out.mp4',
    });
    renderJobCountDocumentsExecMock.mockResolvedValue(0);

    await processor.process(job('render-1'));

    expect(renderJobDoc.estado).toBe('listo');
    expect(renderJobDoc.output_path).toBe('rendered/out.mp4');
    expect(renderClientRenderMock).toHaveBeenCalledWith({
      videoPath: '/uploads/video.mp4',
      imagePath: undefined,
      pageId: renderJobDoc.pagina_id.toString(),
      text: 'Título específico de este render',
      subtitle: 'Bajada específica de este render',
    });
  });

  it('marks the render as error with the message when render-service rejects', async () => {
    renderJobFindByIdExecMock.mockResolvedValue(renderJobDoc);
    trabajoFindByIdExecMock.mockResolvedValue({
      id: 'trabajo-1',
      tipo: 'imagen',
      input_path: '/uploads/foto.jpg',
      contexto: 'Titular',
    });
    renderClientRenderMock.mockRejectedValue(
      new RenderClientError('formato no configurado', 400),
    );
    renderJobCountDocumentsExecMock.mockResolvedValue(0);

    await processor.process(job('render-1'));

    expect(renderJobDoc.estado).toBe('error');
    expect(renderJobDoc.error_message).toBe('formato no configurado');
  });

  it('marks the render as error with a generic message when render-service fails with a 500-class or network error', async () => {
    renderJobFindByIdExecMock.mockResolvedValue(renderJobDoc);
    trabajoFindByIdExecMock.mockResolvedValue({
      id: 'trabajo-1',
      tipo: 'imagen',
      input_path: '/uploads/foto.jpg',
      contexto: 'Titular',
    });
    renderClientRenderMock.mockRejectedValue(
      new RenderClientError('ffmpeg exited with code 1', 500),
    );
    renderJobCountDocumentsExecMock.mockResolvedValue(0);

    await processor.process(job('render-1'));

    expect(renderJobDoc.estado).toBe('error');
    expect(renderJobDoc.error_message).toBe(
      'No se pudo generar el render por un error interno.',
    );
    expect(renderJobDoc.error_message).not.toContain('ffmpeg');
  });

  it('marks the trabajo as completo once no renders remain pendiente/renderizando', async () => {
    renderJobFindByIdExecMock.mockResolvedValue(renderJobDoc);
    trabajoFindByIdExecMock.mockResolvedValue({
      id: 'trabajo-1',
      tipo: 'video',
      input_path: '/uploads/video.mp4',
      contexto: 'Titular',
    });
    renderClientRenderMock.mockResolvedValue({
      outputPath: 'rendered/out.mp4',
    });
    renderJobCountDocumentsExecMock.mockResolvedValue(0);

    await processor.process(job('render-1'));

    expect(trabajoFindByIdAndUpdateMock).toHaveBeenCalledWith('trabajo-1', {
      estado_general: 'completo',
    });
  });

  it('emits a WebSocket update to renderizando, then to the final estado', async () => {
    renderJobFindByIdExecMock.mockResolvedValue(renderJobDoc);
    trabajoFindByIdExecMock.mockResolvedValue({
      id: 'trabajo-1',
      tipo: 'video',
      input_path: '/uploads/video.mp4',
      contexto: 'Titular',
    });
    renderClientRenderMock.mockResolvedValue({
      outputPath: 'rendered/out.mp4',
    });
    renderJobCountDocumentsExecMock.mockResolvedValue(0);

    await processor.process(job('render-1'));

    expect(emitirCambioEstadoMock).toHaveBeenCalledTimes(2);
    expect(emitirCambioEstadoMock).toHaveBeenNthCalledWith(1, {
      trabajoId: renderJobDoc.trabajo_id.toString(),
      renderId: 'render-1',
      estado: 'renderizando',
    });
    expect(emitirCambioEstadoMock).toHaveBeenNthCalledWith(2, {
      trabajoId: renderJobDoc.trabajo_id.toString(),
      renderId: 'render-1',
      estado: 'listo',
    });
  });

  it('stamps render_started_at at the moment it transitions to renderizando', async () => {
    renderJobFindByIdExecMock.mockResolvedValue(renderJobDoc);
    trabajoFindByIdExecMock.mockResolvedValue({
      id: 'trabajo-1',
      tipo: 'video',
      input_path: '/uploads/video.mp4',
      contexto: 'Titular',
    });
    renderClientRenderMock.mockResolvedValue({
      outputPath: 'rendered/out.mp4',
    });
    renderJobCountDocumentsExecMock.mockResolvedValue(0);

    const antes = Date.now();
    await processor.process(job('render-1'));
    const despues = Date.now();

    expect(renderJobDoc.render_started_at).toBeInstanceOf(Date);
    expect(renderJobDoc.render_started_at!.getTime()).toBeGreaterThanOrEqual(
      antes,
    );
    expect(renderJobDoc.render_started_at!.getTime()).toBeLessThanOrEqual(
      despues,
    );
  });

  it('includes trabajo.categoria in the render-service payload when set', async () => {
    renderJobFindByIdExecMock.mockResolvedValue(renderJobDoc);
    trabajoFindByIdExecMock.mockResolvedValue({
      id: 'trabajo-1',
      tipo: 'video',
      input_path: '/uploads/video.mp4',
      contexto: 'Contexto',
      categoria: 'Deportes',
    });
    renderClientRenderMock.mockResolvedValue({ outputPath: 'rendered/out.mp4' });
    renderJobCountDocumentsExecMock.mockResolvedValue(0);

    await processor.process(job('render-1'));

    expect(renderClientRenderMock).toHaveBeenCalledWith(
      expect.objectContaining({ categoria: 'Deportes' }),
    );
  });

  it('includes trabajo.modo_render as modoRender in the render-service payload', async () => {
    renderJobFindByIdExecMock.mockResolvedValue(renderJobDoc);
    trabajoFindByIdExecMock.mockResolvedValue({
      id: 'trabajo-1',
      tipo: 'video',
      input_path: '/uploads/video.mp4',
      contexto: 'Contexto',
      modo_render: 'ventana',
    });
    renderClientRenderMock.mockResolvedValue({ outputPath: 'rendered/out.mp4' });
    renderJobCountDocumentsExecMock.mockResolvedValue(0);

    await processor.process(job('render-1'));

    expect(renderClientRenderMock).toHaveBeenCalledWith(
      expect.objectContaining({ modoRender: 'ventana' }),
    );
  });

  it('omits categoria from the render-service payload when trabajo.categoria is unset', async () => {
    renderJobFindByIdExecMock.mockResolvedValue(renderJobDoc);
    trabajoFindByIdExecMock.mockResolvedValue({
      id: 'trabajo-1',
      tipo: 'video',
      input_path: '/uploads/video.mp4',
      contexto: 'Contexto',
    });
    renderClientRenderMock.mockResolvedValue({ outputPath: 'rendered/out.mp4' });
    renderJobCountDocumentsExecMock.mockResolvedValue(0);

    await processor.process(job('render-1'));

    expect(renderClientRenderMock).toHaveBeenCalledWith(
      expect.objectContaining({ categoria: undefined }),
    );
  });
});
