import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Job } from 'bullmq';
import { Types } from 'mongoose';
import { RenderEventsGateway } from '../events/render-events.gateway';
import { Pagina } from '../paginas/pagina.schema';
import { RenderQueueService } from '../queue/render-queue.service';
import { RenderJob } from '../trabajos/render-job.schema';
import { Trabajo } from '../trabajos/trabajo.schema';
import type { CategoriaNoticia } from '../trabajos/categorias-noticia';
import { TextosIaService } from '../textos-ia/textos-ia.service';
import { GeneracionTextosProcessor } from './generacion-textos.processor';
import { TextosJobPayload } from './textos-queue.service';

describe('GeneracionTextosProcessor', () => {
  let processor: GeneracionTextosProcessor;
  const trabajoFindByIdExecMock = jest.fn();
  const trabajoSaveMock = jest.fn().mockResolvedValue(undefined);
  const paginaFindExecMock = jest.fn();
  const renderJobInsertManyMock = jest.fn();
  const generarMock = jest.fn();
  const enqueueMock = jest.fn();
  const emitirCambioEstadoMock = jest.fn();

  let trabajoDoc: {
    id: string;
    _id: Types.ObjectId;
    contexto: string;
    paginas_ids: Types.ObjectId[];
    estado_general: string;
    error_mensaje?: string;
    categoria?: CategoriaNoticia;
    tono: 'serio' | 'informal';
    save: jest.Mock;
  };

  beforeEach(async () => {
    trabajoFindByIdExecMock.mockReset();
    trabajoSaveMock.mockClear();
    paginaFindExecMock.mockReset();
    renderJobInsertManyMock.mockReset();
    generarMock.mockReset();
    enqueueMock.mockReset();
    emitirCambioEstadoMock.mockReset();

    trabajoDoc = {
      id: 'trabajo-1',
      _id: new Types.ObjectId(),
      contexto: 'Contexto de la noticia',
      paginas_ids: [new Types.ObjectId()],
      estado_general: 'generando_textos',
      tono: 'informal',
      save: trabajoSaveMock,
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GeneracionTextosProcessor,
        {
          provide: getModelToken(Trabajo.name),
          useValue: { findById: jest.fn(() => ({ exec: trabajoFindByIdExecMock })) },
        },
        {
          provide: getModelToken(Pagina.name),
          useValue: { find: jest.fn(() => ({ exec: paginaFindExecMock })) },
        },
        {
          provide: getModelToken(RenderJob.name),
          useValue: { insertMany: renderJobInsertManyMock },
        },
        { provide: TextosIaService, useValue: { generar: generarMock } },
        { provide: RenderQueueService, useValue: { enqueue: enqueueMock } },
        {
          provide: RenderEventsGateway,
          useValue: { emitirCambioEstado: emitirCambioEstadoMock },
        },
      ],
    }).compile();

    processor = module.get<GeneracionTextosProcessor>(GeneracionTextosProcessor);
  });

  function job(trabajoId: string): Job<TextosJobPayload> {
    return { data: { trabajoId } } as Job<TextosJobPayload>;
  }

  it('creates 1 RenderJob per generado combination, enqueues each in the render queue, and marks the trabajo procesando', async () => {
    const paginaId = new Types.ObjectId();
    trabajoFindByIdExecMock.mockResolvedValue(trabajoDoc);
    paginaFindExecMock.mockResolvedValue([
      {
        _id: paginaId,
        nombre: 'Radar Illimani',
        ig_business_id: '178414000',
        linea_editorial: undefined,
        publico: undefined,
        region: undefined,
      },
    ]);
    generarMock.mockResolvedValue({
      generados: [
        { paginaId: paginaId.toString(), plataforma: 'facebook', titulo: 'T FB', subtitulo: 'S FB' },
        { paginaId: paginaId.toString(), plataforma: 'instagram', titulo: 'T IG', subtitulo: 'S IG' },
      ],
      faltantes: [],
    });
    renderJobInsertManyMock.mockResolvedValue([
      { id: 'render-1' },
      { id: 'render-2' },
    ]);

    await processor.process(job('trabajo-1'));

    expect(generarMock).toHaveBeenCalledWith(
      'Contexto de la noticia',
      expect.arrayContaining([
        expect.objectContaining({
          paginaId: paginaId.toString(),
          nombre: 'Radar Illimani',
          plataformas: ['facebook', 'instagram'],
        }),
      ]),
      'informal',
    );
    expect(renderJobInsertManyMock).toHaveBeenCalledWith([
      expect.objectContaining({
        trabajo_id: trabajoDoc._id,
        pagina_id: paginaId,
        plataforma: 'facebook',
        titulo: 'T FB',
        subtitulo: 'S FB',
        estado: 'pendiente',
      }),
      expect.objectContaining({
        trabajo_id: trabajoDoc._id,
        pagina_id: paginaId,
        plataforma: 'instagram',
        titulo: 'T IG',
        subtitulo: 'S IG',
        estado: 'pendiente',
      }),
    ]);
    expect(enqueueMock).toHaveBeenCalledTimes(2);
    expect(enqueueMock).toHaveBeenCalledWith('render-1');
    expect(enqueueMock).toHaveBeenCalledWith('render-2');
    expect(trabajoDoc.estado_general).toBe('procesando');
    expect(trabajoSaveMock).toHaveBeenCalled();
  });

  it('only requests facebook for a página without ig_business_id', async () => {
    const paginaId = new Types.ObjectId();
    trabajoFindByIdExecMock.mockResolvedValue(trabajoDoc);
    paginaFindExecMock.mockResolvedValue([
      { _id: paginaId, nombre: 'Sin Instagram', ig_business_id: undefined },
    ]);
    generarMock.mockResolvedValue({ generados: [], faltantes: [] });
    renderJobInsertManyMock.mockResolvedValue([]);

    await processor.process(job('trabajo-1'));

    expect(generarMock).toHaveBeenCalledWith(
      'Contexto de la noticia',
      expect.arrayContaining([
        expect.objectContaining({ plataformas: ['facebook'] }),
      ]),
      'informal',
    );
  });

  it('creates no RenderJob for a faltante combination, but still proceeds with the rest', async () => {
    const paginaId = new Types.ObjectId();
    trabajoFindByIdExecMock.mockResolvedValue(trabajoDoc);
    paginaFindExecMock.mockResolvedValue([
      { _id: paginaId, nombre: 'Radar Illimani', ig_business_id: undefined },
    ]);
    generarMock.mockResolvedValue({
      generados: [],
      faltantes: [{ paginaId: paginaId.toString(), plataforma: 'facebook' }],
    });
    renderJobInsertManyMock.mockResolvedValue([]);

    await processor.process(job('trabajo-1'));

    expect(renderJobInsertManyMock).toHaveBeenCalledWith([]);
    expect(trabajoDoc.estado_general).toBe('procesando');
  });

  it('marks the trabajo error_generando_textos with the error message on total IA failure, without creating any RenderJob', async () => {
    trabajoFindByIdExecMock.mockResolvedValue(trabajoDoc);
    paginaFindExecMock.mockResolvedValue([
      { _id: new Types.ObjectId(), nombre: 'Radar Illimani', ig_business_id: undefined },
    ]);
    generarMock.mockRejectedValue(new Error('No se pudo generar los textos con IA.'));

    await processor.process(job('trabajo-1'));

    expect(renderJobInsertManyMock).not.toHaveBeenCalled();
    expect(enqueueMock).not.toHaveBeenCalled();
    expect(trabajoDoc.estado_general).toBe('error_generando_textos');
    expect(trabajoDoc.error_mensaje).toBe('No se pudo generar los textos con IA.');
    expect(trabajoSaveMock).toHaveBeenCalled();
  });

  it('logs and returns without throwing when the trabajo no longer exists', async () => {
    trabajoFindByIdExecMock.mockResolvedValue(null);

    await expect(processor.process(job('trabajo-inexistente'))).resolves.not.toThrow();
    expect(generarMock).not.toHaveBeenCalled();
  });

  it('marks the trabajo error_generando_textos when persistence/enqueue fails AFTER a successful IA response (not just on IA failure)', async () => {
    const paginaId = new Types.ObjectId();
    trabajoFindByIdExecMock.mockResolvedValue(trabajoDoc);
    paginaFindExecMock.mockResolvedValue([
      { _id: paginaId, nombre: 'Radar Illimani', ig_business_id: undefined },
    ]);
    generarMock.mockResolvedValue({
      generados: [
        { paginaId: paginaId.toString(), plataforma: 'facebook', titulo: 'T', subtitulo: 'S' },
      ],
      faltantes: [],
    });
    renderJobInsertManyMock.mockRejectedValue(new Error('Mongo no disponible'));

    await processor.process(job('trabajo-1'));

    expect(trabajoDoc.estado_general).toBe('error_generando_textos');
    expect(trabajoDoc.error_mensaje).toBe('Mongo no disponible');
    expect(enqueueMock).not.toHaveBeenCalled();
    expect(trabajoSaveMock).toHaveBeenCalled();
  });

  it('sets trabajo.categoria from the IA result when present', async () => {
    const paginaId = new Types.ObjectId();
    trabajoFindByIdExecMock.mockResolvedValue(trabajoDoc);
    paginaFindExecMock.mockResolvedValue([
      { _id: paginaId, nombre: 'Radar Illimani', ig_business_id: undefined },
    ]);
    generarMock.mockResolvedValue({
      categoria: 'Deportes',
      generados: [
        { paginaId: paginaId.toString(), plataforma: 'facebook', titulo: 'T', subtitulo: 'S' },
      ],
      faltantes: [],
    });
    renderJobInsertManyMock.mockResolvedValue([{ id: 'render-1' }]);

    await processor.process(job('trabajo-1'));

    expect(trabajoDoc.categoria).toBe('Deportes');
  });

  it('leaves trabajo.categoria unset when the IA result has none', async () => {
    const paginaId = new Types.ObjectId();
    trabajoFindByIdExecMock.mockResolvedValue(trabajoDoc);
    paginaFindExecMock.mockResolvedValue([
      { _id: paginaId, nombre: 'Radar Illimani', ig_business_id: undefined },
    ]);
    generarMock.mockResolvedValue({
      generados: [
        { paginaId: paginaId.toString(), plataforma: 'facebook', titulo: 'T', subtitulo: 'S' },
      ],
      faltantes: [],
    });
    renderJobInsertManyMock.mockResolvedValue([{ id: 'render-1' }]);

    await processor.process(job('trabajo-1'));

    expect(trabajoDoc.categoria).toBeUndefined();
  });
});
