import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { DownloadQueueService } from '../download-queue/download-queue.service';
import { Pagina } from '../paginas/pagina.schema';
import { Destino } from '../publicaciones/destino.schema';
import { PublicacionesService } from '../publicaciones/publicaciones.service';
import { RenderQueueService } from '../queue/render-queue.service';
import { TextosQueueService } from '../textos-queue/textos-queue.service';
import { RenderJob } from './render-job.schema';
import { Trabajo } from './trabajo.schema';
import { TrabajosService } from './trabajos.service';

describe('TrabajosService', () => {
  let service: TrabajosService;
  const paginaId1 = new Types.ObjectId();
  const paginaId2 = new Types.ObjectId();
  const paginaConRedes = (id: Types.ObjectId, overrides = {}) => ({
    _id: id,
    nombre: 'Radar Illimani',
    fb_page_id: 'fb-1',
    ig_business_id: 'ig-1',
    ...overrides,
  });
  const createTrabajoMock = jest.fn();
  const insertManyMock = jest.fn();
  const enqueueMock = jest.fn();
  const textosEnqueueMock = jest.fn();
  const downloadQueueEnqueueMock = jest.fn();
  const renderJobFindByIdExecMock = jest.fn();
  const trabajoFindByIdExecMock = jest.fn();
  const trabajoFindExecMock = jest.fn();
  const renderJobFindExecMock = jest.fn();
  const paginaFindByIdExecMock = jest.fn();
  const paginaFindExecMock = jest.fn();
  const destinoFindExecMock = jest.fn();
  const destinoFindMock = jest.fn();
  const destinoFindOneAndUpdateExecMock = jest.fn();
  const destinoFindOneAndUpdateMock = jest.fn(() => ({
    exec: destinoFindOneAndUpdateExecMock,
  }));
  const emitirCambioMock = jest.fn();
  const renderJobDeleteManyExecMock = jest.fn();
  const trabajoDeleteOneExecMock = jest.fn();
  const prepararYPublicarDirectoMock = jest.fn();
  const validarVentanaDirectaMock = jest.fn();
  const renderJobDeleteManyMock = jest.fn(() => ({
    exec: renderJobDeleteManyExecMock,
  }));
  const trabajoDeleteOneMock = jest.fn(() => ({
    exec: trabajoDeleteOneExecMock,
  }));

  // Query encadenable: sort/select/skip/limit/lean devuelven el mismo objeto,
  // exec resuelve con el mock que se le pase — cubre tanto el camino plano
  // como el paginado sin duplicar mocks por combinación de métodos.
  function queryEncadenable(exec: jest.Mock) {
    const query: Record<string, unknown> = { exec };
    for (const metodo of ['sort', 'select', 'skip', 'limit', 'lean']) {
      query[metodo] = jest.fn(() => query);
    }
    return query;
  }

  beforeEach(async () => {
    createTrabajoMock.mockReset();
    insertManyMock.mockReset();
    enqueueMock.mockReset();
    textosEnqueueMock.mockReset();
    downloadQueueEnqueueMock.mockReset().mockResolvedValue(undefined);
    renderJobFindByIdExecMock.mockReset();
    trabajoFindByIdExecMock.mockReset();
    trabajoFindExecMock.mockReset();
    renderJobFindExecMock.mockReset();
    paginaFindByIdExecMock.mockReset();
    paginaFindExecMock.mockReset();
    destinoFindExecMock.mockReset();
    destinoFindMock
      .mockReset()
      .mockImplementation(() => queryEncadenable(destinoFindExecMock));
    destinoFindOneAndUpdateExecMock.mockReset();
    destinoFindOneAndUpdateMock.mockClear();
    emitirCambioMock.mockReset();
    renderJobDeleteManyExecMock.mockReset().mockResolvedValue(undefined);
    trabajoDeleteOneExecMock.mockReset().mockResolvedValue(undefined);
    prepararYPublicarDirectoMock.mockReset();
    validarVentanaDirectaMock.mockReset();
    renderJobDeleteManyMock.mockClear();
    trabajoDeleteOneMock.mockClear();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TrabajosService,
        {
          provide: getModelToken(Trabajo.name),
          useValue: {
            create: createTrabajoMock,
            findById: jest.fn(() => ({ exec: trabajoFindByIdExecMock })),
            find: jest.fn(() => queryEncadenable(trabajoFindExecMock)),
            countDocuments: jest.fn(() => ({
              exec: jest.fn().mockResolvedValue(0),
            })),
            deleteOne: trabajoDeleteOneMock,
          },
        },
        {
          provide: getModelToken(RenderJob.name),
          useValue: {
            insertMany: insertManyMock,
            findById: jest.fn(() => ({ exec: renderJobFindByIdExecMock })),
            find: jest.fn(() => queryEncadenable(renderJobFindExecMock)),
            deleteMany: renderJobDeleteManyMock,
          },
        },
        {
          provide: getModelToken(Pagina.name),
          useValue: {
            findById: jest.fn(() => ({ exec: paginaFindByIdExecMock })),
            find: jest.fn(() => ({ exec: paginaFindExecMock })),
          },
        },
        {
          provide: getModelToken(Destino.name),
          useValue: {
            find: destinoFindMock,
            findOneAndUpdate: destinoFindOneAndUpdateMock,
          },
        },
        { provide: RenderQueueService, useValue: { enqueue: enqueueMock } },
        {
          provide: TextosQueueService,
          useValue: { enqueue: textosEnqueueMock },
        },
        {
          provide: PublicacionesService,
          useValue: {
            prepararYPublicarDirecto: prepararYPublicarDirectoMock,
            validarVentanaDirecta: validarVentanaDirectaMock,
            emitirCambio: emitirCambioMock,
          },
        },
        {
          provide: DownloadQueueService,
          useValue: { enqueue: downloadQueueEnqueueMock },
        },
      ],
    }).compile();

    service = module.get<TrabajosService>(TrabajosService);
  });

  describe('crear', () => {
    it('creates a trabajo in generando_textos state and enqueues text generation, without creating any RenderJob yet', async () => {
      const trabajoId = new Types.ObjectId();
      createTrabajoMock.mockResolvedValue({
        _id: trabajoId,
        id: trabajoId.toString(),
      });

      const result = await service.crear({
        usuarioId: new Types.ObjectId().toString(),
        inputPath: '/uploads/video.mp4',
        tipo: 'video',
        contexto: 'Contexto de la noticia',
        paginasIds: [
          new Types.ObjectId().toString(),
          new Types.ObjectId().toString(),
        ],
      });

      expect(result.id).toBe(trabajoId.toString());
      expect(createTrabajoMock).toHaveBeenCalledWith(
        expect.objectContaining({ estado_general: 'generando_textos' }),
      );
      expect(textosEnqueueMock).toHaveBeenCalledWith(trabajoId.toString());
      expect(insertManyMock).not.toHaveBeenCalled();
      expect(enqueueMock).not.toHaveBeenCalled();
    });

    it('persists modo_render when provided', async () => {
      const trabajoId = new Types.ObjectId();
      createTrabajoMock.mockResolvedValue({
        _id: trabajoId,
        id: trabajoId.toString(),
      });

      await service.crear({
        usuarioId: new Types.ObjectId().toString(),
        inputPath: '/uploads/video.mp4',
        tipo: 'video',
        contexto: 'Contexto',
        paginasIds: [new Types.ObjectId().toString()],
        modoRender: 'ventana',
      });

      expect(createTrabajoMock).toHaveBeenCalledWith(
        expect.objectContaining({ modo_render: 'ventana' }),
      );
    });

    it('defaults modo_render to normal when not provided, preserving existing behavior', async () => {
      const trabajoId = new Types.ObjectId();
      createTrabajoMock.mockResolvedValue({
        _id: trabajoId,
        id: trabajoId.toString(),
      });

      await service.crear({
        usuarioId: new Types.ObjectId().toString(),
        inputPath: '/uploads/video.mp4',
        tipo: 'video',
        contexto: 'Contexto',
        paginasIds: [new Types.ObjectId().toString()],
      });

      expect(createTrabajoMock).toHaveBeenCalledWith(
        expect.objectContaining({ modo_render: 'normal' }),
      );
    });

    it('deletes the just-created trabajo and throws ServiceUnavailableException when enqueueing text generation fails', async () => {
      const trabajoId = new Types.ObjectId();
      createTrabajoMock.mockResolvedValue({
        _id: trabajoId,
        id: trabajoId.toString(),
      });
      textosEnqueueMock.mockRejectedValueOnce(new Error('ECONNREFUSED'));

      await expect(
        service.crear({
          usuarioId: new Types.ObjectId().toString(),
          inputPath: '/uploads/video.mp4',
          tipo: 'video',
          contexto: 'Contexto de la noticia',
          paginasIds: [new Types.ObjectId().toString()],
        }),
      ).rejects.toThrow(ServiceUnavailableException);

      expect(trabajoDeleteOneMock).toHaveBeenCalledWith({ _id: trabajoId });
    });
  });

  describe('crearDirecto', () => {
    it('crea un trabajo modo directo, N renders ya aceptados, y delega a PublicacionesService', async () => {
      const trabajoId = new Types.ObjectId();
      paginaFindExecMock.mockResolvedValue([
        paginaConRedes(paginaId1),
        paginaConRedes(paginaId2),
      ]);
      createTrabajoMock.mockResolvedValue({
        _id: trabajoId,
        id: trabajoId.toString(),
        tipo: 'video',
      });
      insertManyMock.mockResolvedValue([
        { _id: new Types.ObjectId(), pagina_id: paginaId1, estado: 'aceptado' },
        { _id: new Types.ObjectId(), pagina_id: paginaId2, estado: 'aceptado' },
      ]);
      prepararYPublicarDirectoMock.mockResolvedValue([]);

      const result = await service.crearDirecto({
        usuarioId: new Types.ObjectId().toString(),
        inputPath: '/uploads/video.mp4',
        tipo: 'video',
        paginasIds: [paginaId1.toString(), paginaId2.toString()],
        captionCompartido: 'caption compartido',
        hashtagsCompartidos: ['#a'],
        overridesPorPagina: {},
      });

      expect(result.id).toBe(trabajoId.toString());
      expect(createTrabajoMock).toHaveBeenCalledWith(
        expect.objectContaining({
          modo: 'directo',
          contexto: 'caption compartido',
          // Nace 'completo': los renders ya son 'aceptado' y no se encola
          // nada, así que nadie más podría sacarlo de 'procesando'.
          estado_general: 'completo',
        }),
      );
      expect(insertManyMock).toHaveBeenCalledWith([
        expect.objectContaining({
          estado: 'aceptado',
          output_path: '/uploads/video.mp4',
        }),
        expect.objectContaining({
          estado: 'aceptado',
          output_path: '/uploads/video.mp4',
        }),
      ]);
      expect(prepararYPublicarDirectoMock).toHaveBeenCalledWith(
        expect.objectContaining({ id: trabajoId.toString() }),
        expect.any(Array),
        'caption compartido',
        ['#a'],
        {},
        undefined,
      );
      expect(validarVentanaDirectaMock).not.toHaveBeenCalled();
    });

    it('con ventana, la valida ANTES de crear el trabajo y la pasa a la publicación', async () => {
      const trabajoId = new Types.ObjectId();
      const paginas = [paginaConRedes(paginaId1)];
      paginaFindExecMock.mockResolvedValue(paginas);
      createTrabajoMock.mockResolvedValue({ _id: trabajoId, id: trabajoId.toString(), tipo: 'video' });
      insertManyMock.mockResolvedValue([
        { _id: new Types.ObjectId(), pagina_id: paginaId1, estado: 'aceptado' },
      ]);
      prepararYPublicarDirectoMock.mockResolvedValue([]);
      const ventana = {
        inicio: new Date('2026-10-01T22:00:00Z'),
        fin: new Date('2026-10-02T01:00:00Z'),
      };

      await service.crearDirecto({
        usuarioId: new Types.ObjectId().toString(),
        inputPath: '/uploads/video.mp4',
        tipo: 'video',
        paginasIds: [paginaId1.toString()],
        captionCompartido: 'c',
        hashtagsCompartidos: ['#a'],
        overridesPorPagina: {},
        ventana,
      });

      const programacion = { ventana, solicitadaEn: expect.any(Date) };
      expect(validarVentanaDirectaMock).toHaveBeenCalledWith(paginas, programacion);
      expect(validarVentanaDirectaMock.mock.invocationCallOrder[0]).toBeLessThan(
        createTrabajoMock.mock.invocationCallOrder[0],
      );
      expect(prepararYPublicarDirectoMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.any(Array),
        'c',
        ['#a'],
        {},
        programacion,
      );
      // El mismo instante en los dos lados: la validación previa y el reparto
      // real no pueden discrepar por los milisegundos que pasan en el medio.
      expect(prepararYPublicarDirectoMock.mock.calls[0][5].solicitadaEn).toBe(
        validarVentanaDirectaMock.mock.calls[0][1].solicitadaEn,
      );
    });

    it('una ventana inválida es un 400 y no crea el trabajo', async () => {
      paginaFindExecMock.mockResolvedValue([paginaConRedes(paginaId1)]);
      validarVentanaDirectaMock.mockImplementation(() => {
        throw new BadRequestException('Para 2 destinos la ventana tiene que terminar ...');
      });

      await expect(
        service.crearDirecto({
          usuarioId: new Types.ObjectId().toString(),
          inputPath: '/uploads/video.mp4',
          tipo: 'video',
          paginasIds: [paginaId1.toString()],
          captionCompartido: 'c',
          hashtagsCompartidos: ['#a'],
          overridesPorPagina: {},
          ventana: { inicio: new Date(), fin: new Date() },
        }),
      ).rejects.toThrow(BadRequestException);

      expect(createTrabajoMock).not.toHaveBeenCalled();
    });

    it('throws NotFoundException si alguna página no existe', async () => {
      paginaFindExecMock.mockResolvedValue([paginaConRedes(paginaId1)]);

      await expect(
        service.crearDirecto({
          usuarioId: new Types.ObjectId().toString(),
          inputPath: '/uploads/video.mp4',
          tipo: 'video',
          paginasIds: [paginaId1.toString(), paginaId2.toString()],
          captionCompartido: 'caption',
          hashtagsCompartidos: ['#a'],
          overridesPorPagina: {},
        }),
      ).rejects.toThrow(NotFoundException);

      expect(createTrabajoMock).not.toHaveBeenCalled();
    });

    it('throws BadRequestException si una página no tiene ninguna red configurada', async () => {
      paginaFindExecMock.mockResolvedValue([
        paginaConRedes(paginaId1, { fb_page_id: '', ig_business_id: '' }),
      ]);

      await expect(
        service.crearDirecto({
          usuarioId: new Types.ObjectId().toString(),
          inputPath: '/uploads/video.mp4',
          tipo: 'video',
          paginasIds: [paginaId1.toString()],
          captionCompartido: 'caption',
          hashtagsCompartidos: ['#a'],
          overridesPorPagina: {},
        }),
      ).rejects.toThrow(BadRequestException);

      expect(createTrabajoMock).not.toHaveBeenCalled();
    });

    it('deletes the just-created trabajo and renders and throws ServiceUnavailableException when prepararYPublicarDirecto falla', async () => {
      const trabajoId = new Types.ObjectId();
      paginaFindExecMock.mockResolvedValue([paginaConRedes(paginaId1)]);
      createTrabajoMock.mockResolvedValue({
        _id: trabajoId,
        id: trabajoId.toString(),
        tipo: 'video',
      });
      insertManyMock.mockResolvedValue([
        { _id: new Types.ObjectId(), pagina_id: paginaId1, estado: 'aceptado' },
      ]);
      prepararYPublicarDirectoMock.mockRejectedValueOnce(
        new Error('ECONNREFUSED'),
      );

      await expect(
        service.crearDirecto({
          usuarioId: new Types.ObjectId().toString(),
          inputPath: '/uploads/video.mp4',
          tipo: 'video',
          paginasIds: [paginaId1.toString()],
          captionCompartido: 'caption',
          hashtagsCompartidos: ['#a'],
          overridesPorPagina: {},
        }),
      ).rejects.toThrow(ServiceUnavailableException);

      expect(renderJobDeleteManyMock).toHaveBeenCalledWith({
        trabajo_id: trabajoId,
      });
      expect(trabajoDeleteOneMock).toHaveBeenCalledWith({ _id: trabajoId });
    });
  });

  describe('crearDesdeUrl', () => {
    it('crea el trabajo en estado descargando y encola la descarga', async () => {
      const trabajoId = new Types.ObjectId();
      createTrabajoMock.mockResolvedValue({
        _id: trabajoId,
        id: trabajoId.toString(),
        estado_general: 'descargando',
        tipo: 'video',
        origen_url: 'https://www.tiktok.com/@u/video/1',
        plataforma_origen: 'tiktok',
        input_path: undefined,
      });

      const trabajo = await service.crearDesdeUrl({
        usuarioId: new Types.ObjectId().toString(),
        url: 'https://www.tiktok.com/@u/video/1',
        contexto: 'noticia',
        paginasIds: [paginaId1.toString()],
      });

      expect(trabajo.estado_general).toBe('descargando');
      expect(trabajo.tipo).toBe('video');
      expect(trabajo.origen_url).toBe('https://www.tiktok.com/@u/video/1');
      expect(trabajo.plataforma_origen).toBe('tiktok');
      expect(trabajo.input_path).toBeUndefined();
      expect(createTrabajoMock).toHaveBeenCalledWith(
        expect.objectContaining({
          estado_general: 'descargando',
          modo: 'linea_grafica',
          origen_url: 'https://www.tiktok.com/@u/video/1',
          plataforma_origen: 'tiktok',
        }),
      );
      expect(downloadQueueEnqueueMock).toHaveBeenCalledWith(
        expect.objectContaining({
          trabajoId: trabajo.id,
          url: 'https://www.tiktok.com/@u/video/1',
          modo: 'linea_grafica',
        }),
      );
    });

    it('rechaza una URL de dominio no soportado con BadRequestException', async () => {
      await expect(
        service.crearDesdeUrl({
          usuarioId: new Types.ObjectId().toString(),
          url: 'https://youtube.com/watch?v=1',
          contexto: 'x',
          paginasIds: [paginaId1.toString()],
        }),
      ).rejects.toThrow(BadRequestException);

      expect(createTrabajoMock).not.toHaveBeenCalled();
      expect(downloadQueueEnqueueMock).not.toHaveBeenCalled();
    });

    it('deletes the just-created trabajo and throws ServiceUnavailableException when enqueueing the download fails', async () => {
      const trabajoId = new Types.ObjectId();
      createTrabajoMock.mockResolvedValue({
        _id: trabajoId,
        id: trabajoId.toString(),
      });
      downloadQueueEnqueueMock.mockRejectedValueOnce(new Error('ECONNREFUSED'));

      await expect(
        service.crearDesdeUrl({
          usuarioId: new Types.ObjectId().toString(),
          url: 'https://www.tiktok.com/@u/video/1',
          contexto: 'noticia',
          paginasIds: [paginaId1.toString()],
        }),
      ).rejects.toThrow(ServiceUnavailableException);

      expect(trabajoDeleteOneMock).toHaveBeenCalledWith({ _id: trabajoId });
    });
  });

  describe('crearDirectoDesdeUrl', () => {
    it('valida páginas, crea el trabajo directo en descargando y encola con params', async () => {
      const trabajoId = new Types.ObjectId();
      paginaFindExecMock.mockResolvedValue([paginaConRedes(paginaId1)]);
      createTrabajoMock.mockResolvedValue({
        _id: trabajoId,
        id: trabajoId.toString(),
        estado_general: 'descargando',
        modo: 'directo',
        plataforma_origen: 'facebook',
      });

      const trabajo = await service.crearDirectoDesdeUrl({
        usuarioId: new Types.ObjectId().toString(),
        url: 'https://fb.watch/abc/',
        paginasIds: [paginaId1.toString()],
        captionCompartido: 'hola',
        hashtagsCompartidos: ['#a'],
      });

      expect(trabajo.estado_general).toBe('descargando');
      expect(trabajo.modo).toBe('directo');
      expect(trabajo.plataforma_origen).toBe('facebook');
      expect(createTrabajoMock).toHaveBeenCalledWith(
        expect.objectContaining({
          estado_general: 'descargando',
          modo: 'directo',
          contexto: 'hola',
          plataforma_origen: 'facebook',
          origen_url: 'https://fb.watch/abc/',
        }),
      );
      expect(downloadQueueEnqueueMock).toHaveBeenCalledWith(
        expect.objectContaining({
          modo: 'directo',
          captionCompartido: 'hola',
          hashtagsCompartidos: ['#a'],
        }),
      );
    });

    it('con ventana, la valida al pedir y la manda en el job de descarga', async () => {
      const trabajoId = new Types.ObjectId();
      const paginas = [paginaConRedes(paginaId1)];
      paginaFindExecMock.mockResolvedValue(paginas);
      createTrabajoMock.mockResolvedValue({ _id: trabajoId, id: trabajoId.toString() });
      const ventana = {
        inicio: new Date('2026-10-01T22:00:00Z'),
        fin: new Date('2026-10-02T01:00:00Z'),
      };

      await service.crearDirectoDesdeUrl({
        usuarioId: new Types.ObjectId().toString(),
        url: 'https://fb.watch/abc/',
        paginasIds: [paginaId1.toString()],
        captionCompartido: 'hola',
        hashtagsCompartidos: ['#a'],
        ventana,
      });

      expect(validarVentanaDirectaMock).toHaveBeenCalledWith(paginas, {
        ventana,
        solicitadaEn: expect.any(Date),
      });
      const solicitadaEn: Date = validarVentanaDirectaMock.mock.calls[0][1].solicitadaEn;
      expect(downloadQueueEnqueueMock).toHaveBeenCalledWith(
        expect.objectContaining({
          programacion: {
            inicio: '2026-10-01T22:00:00.000Z',
            fin: '2026-10-02T01:00:00.000Z',
            solicitadaEn: solicitadaEn.toISOString(),
          },
        }),
      );
    });

    it('con ventana inválida es un 400 y no crea el trabajo ni encola', async () => {
      paginaFindExecMock.mockResolvedValue([paginaConRedes(paginaId1)]);
      validarVentanaDirectaMock.mockImplementation(() => {
        throw new BadRequestException('ventana chica');
      });

      await expect(
        service.crearDirectoDesdeUrl({
          usuarioId: new Types.ObjectId().toString(),
          url: 'https://fb.watch/abc/',
          paginasIds: [paginaId1.toString()],
          captionCompartido: 'hola',
          hashtagsCompartidos: ['#a'],
          ventana: { inicio: new Date(), fin: new Date() },
        }),
      ).rejects.toThrow(BadRequestException);

      expect(createTrabajoMock).not.toHaveBeenCalled();
      expect(downloadQueueEnqueueMock).not.toHaveBeenCalled();
    });

    it('sin ventana, el job de descarga no lleva programación', async () => {
      const trabajoId = new Types.ObjectId();
      paginaFindExecMock.mockResolvedValue([paginaConRedes(paginaId1)]);
      createTrabajoMock.mockResolvedValue({ _id: trabajoId, id: trabajoId.toString() });

      await service.crearDirectoDesdeUrl({
        usuarioId: new Types.ObjectId().toString(),
        url: 'https://fb.watch/abc/',
        paginasIds: [paginaId1.toString()],
        captionCompartido: 'hola',
        hashtagsCompartidos: ['#a'],
      });

      expect(downloadQueueEnqueueMock.mock.calls[0][0].programacion).toBeUndefined();
      expect(validarVentanaDirectaMock).not.toHaveBeenCalled();
    });

    it('throws NotFoundException si alguna página no existe', async () => {
      paginaFindExecMock.mockResolvedValue([]);

      await expect(
        service.crearDirectoDesdeUrl({
          usuarioId: new Types.ObjectId().toString(),
          url: 'https://fb.watch/abc/',
          paginasIds: [paginaId1.toString()],
          captionCompartido: 'hola',
          hashtagsCompartidos: ['#a'],
        }),
      ).rejects.toThrow(NotFoundException);

      expect(createTrabajoMock).not.toHaveBeenCalled();
    });

    it('throws BadRequestException si una página no tiene ninguna red configurada', async () => {
      paginaFindExecMock.mockResolvedValue([
        paginaConRedes(paginaId1, { fb_page_id: '', ig_business_id: '' }),
      ]);

      await expect(
        service.crearDirectoDesdeUrl({
          usuarioId: new Types.ObjectId().toString(),
          url: 'https://fb.watch/abc/',
          paginasIds: [paginaId1.toString()],
          captionCompartido: 'hola',
          hashtagsCompartidos: ['#a'],
        }),
      ).rejects.toThrow(BadRequestException);

      expect(createTrabajoMock).not.toHaveBeenCalled();
    });

    it('rechaza una URL de dominio no soportado con BadRequestException antes de validar páginas', async () => {
      await expect(
        service.crearDirectoDesdeUrl({
          usuarioId: new Types.ObjectId().toString(),
          url: 'https://youtube.com/watch?v=1',
          paginasIds: [paginaId1.toString()],
          captionCompartido: 'hola',
          hashtagsCompartidos: ['#a'],
        }),
      ).rejects.toThrow(BadRequestException);

      expect(paginaFindExecMock).not.toHaveBeenCalled();
      expect(createTrabajoMock).not.toHaveBeenCalled();
    });

    it('deletes the just-created trabajo and throws ServiceUnavailableException when enqueueing the download fails', async () => {
      const trabajoId = new Types.ObjectId();
      paginaFindExecMock.mockResolvedValue([paginaConRedes(paginaId1)]);
      createTrabajoMock.mockResolvedValue({
        _id: trabajoId,
        id: trabajoId.toString(),
      });
      downloadQueueEnqueueMock.mockRejectedValueOnce(new Error('ECONNREFUSED'));

      await expect(
        service.crearDirectoDesdeUrl({
          usuarioId: new Types.ObjectId().toString(),
          url: 'https://fb.watch/abc/',
          paginasIds: [paginaId1.toString()],
          captionCompartido: 'hola',
          hashtagsCompartidos: ['#a'],
        }),
      ).rejects.toThrow(ServiceUnavailableException);

      expect(trabajoDeleteOneMock).toHaveBeenCalledWith({ _id: trabajoId });
    });
  });

  describe('decidirRender', () => {
    it('throws NotFoundException when the render does not exist', async () => {
      renderJobFindByIdExecMock.mockResolvedValue(null);

      await expect(
        service.decidirRender(
          'render-1',
          { sub: 'usuario-1', email: 'a@b.com', rol: 'regular' },
          'aceptado',
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it("throws ForbiddenException when a regular usuario tries to decide on someone else's render", async () => {
      const trabajoId = new Types.ObjectId();
      renderJobFindByIdExecMock.mockResolvedValue({
        id: 'render-1',
        trabajo_id: trabajoId,
        estado: 'listo',
        save: jest.fn(),
      });
      trabajoFindByIdExecMock.mockResolvedValue({
        id: trabajoId.toString(),
        usuario_id: new Types.ObjectId(),
      });

      await expect(
        service.decidirRender(
          'render-1',
          { sub: 'usuario-1', email: 'a@b.com', rol: 'regular' },
          'aceptado',
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('lets an admin decide on any render regardless of owner', async () => {
      const trabajoId = new Types.ObjectId();
      const saveMock = jest.fn().mockResolvedValue(undefined);
      const renderJob = {
        id: 'render-1',
        trabajo_id: trabajoId,
        estado: 'listo',
        save: saveMock,
      };
      renderJobFindByIdExecMock.mockResolvedValue(renderJob);
      trabajoFindByIdExecMock.mockResolvedValue({
        id: trabajoId.toString(),
        usuario_id: new Types.ObjectId(),
      });

      const result = await service.decidirRender(
        'render-1',
        { sub: 'admin-1', email: 'admin@b.com', rol: 'admin' },
        'aceptado',
      );

      expect(result.estado).toBe('aceptado');
      expect(saveMock).toHaveBeenCalled();
    });

    it('lets the owning usuario decide on their own render', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      const saveMock = jest.fn().mockResolvedValue(undefined);
      renderJobFindByIdExecMock.mockResolvedValue({
        id: 'render-1',
        trabajo_id: trabajoId,
        estado: 'listo',
        save: saveMock,
      });
      trabajoFindByIdExecMock.mockResolvedValue({
        id: trabajoId.toString(),
        usuario_id: usuarioId,
      });

      const result = await service.decidirRender(
        'render-1',
        { sub: usuarioId.toString(), email: 'a@b.com', rol: 'regular' },
        'descartado',
      );

      expect(result.estado).toBe('descartado');
    });
  });

  describe('decidirRender — destinos programados', () => {
    const usuarioId = new Types.ObjectId();
    const trabajoId = new Types.ObjectId();
    const renderObjectId = new Types.ObjectId();
    const trabajo = { id: trabajoId.toString(), usuario_id: usuarioId };
    const usuario = {
      sub: usuarioId.toString(),
      email: 'a@b.com',
      rol: 'regular' as const,
    };

    function renderEn(estado: string) {
      return {
        _id: renderObjectId,
        id: renderObjectId.toString(),
        trabajo_id: trabajoId,
        estado,
        save: jest.fn().mockResolvedValue(undefined),
      };
    }

    it.each(['descartado', 'guardado'] as const)(
      'un render aceptado que pasa a %s devuelve sus destinos programados a borrador y emite el cambio',
      async (decision) => {
        const destinoId = new Types.ObjectId();
        const cancelado = { _id: destinoId, estado: 'borrador' };
        renderJobFindByIdExecMock.mockResolvedValue(renderEn('aceptado'));
        trabajoFindByIdExecMock.mockResolvedValue(trabajo);
        destinoFindExecMock.mockResolvedValue([{ _id: destinoId }]);
        destinoFindOneAndUpdateExecMock.mockResolvedValue(cancelado);

        await service.decidirRender('render-1', usuario, decision);

        // Solo busca los programados de ESTE render: un destino en otro
        // estado (borrador, publicado, pendiente...) queda afuera del filtro.
        expect(destinoFindMock).toHaveBeenCalledWith({
          render_id: renderObjectId,
          estado: 'programado',
        });
        // Y el update está condicionado a que siga programado.
        expect(destinoFindOneAndUpdateMock).toHaveBeenCalledWith(
          { _id: destinoId, estado: 'programado' },
          expect.objectContaining({ $set: { estado: 'borrador' } }),
          { new: true },
        );
        expect(emitirCambioMock).toHaveBeenCalledWith(cancelado, trabajo);
      },
    );

    it('un destino que el liberador ya reclamó (el update no matchea) no se emite', async () => {
      renderJobFindByIdExecMock.mockResolvedValue(renderEn('aceptado'));
      trabajoFindByIdExecMock.mockResolvedValue(trabajo);
      destinoFindExecMock.mockResolvedValue([{ _id: new Types.ObjectId() }]);
      destinoFindOneAndUpdateExecMock.mockResolvedValue(null);

      await service.decidirRender('render-1', usuario, 'descartado');

      expect(emitirCambioMock).not.toHaveBeenCalled();
    });

    it('aceptar un render (o decidir sobre uno que no estaba aceptado) no toca destinos', async () => {
      renderJobFindByIdExecMock.mockResolvedValue(renderEn('listo'));
      trabajoFindByIdExecMock.mockResolvedValue(trabajo);
      await service.decidirRender('render-1', usuario, 'descartado');

      renderJobFindByIdExecMock.mockResolvedValue(renderEn('aceptado'));
      await service.decidirRender('render-1', usuario, 'aceptado');

      expect(destinoFindMock).not.toHaveBeenCalled();
      expect(destinoFindOneAndUpdateMock).not.toHaveBeenCalled();
    });
  });

  describe('listarPorUsuario', () => {
    it('filters by usuario_id for a regular usuario', async () => {
      const usuarioId = new Types.ObjectId().toString();
      trabajoFindExecMock.mockResolvedValue([]);

      await service.listarPorUsuario({
        sub: usuarioId,
        email: 'a@b.com',
        rol: 'regular',
      });

      const findModel = (
        service as unknown as { trabajoModel: { find: jest.Mock } }
      ).trabajoModel;
      expect(findModel.find).toHaveBeenCalledWith({
        usuario_id: new Types.ObjectId(usuarioId),
      });
    });

    it('lists all trabajos for an admin', async () => {
      trabajoFindExecMock.mockResolvedValue([]);

      await service.listarPorUsuario({
        sub: 'admin-1',
        email: 'admin@b.com',
        rol: 'admin',
      });

      const findModel = (
        service as unknown as { trabajoModel: { find: jest.Mock } }
      ).trabajoModel;
      expect(findModel.find).toHaveBeenCalledWith({});
    });
  });

  describe('obtenerRenderParaPreview', () => {
    it('throws NotFoundException when the render does not exist', async () => {
      renderJobFindByIdExecMock.mockResolvedValue(null);

      await expect(
        service.obtenerRenderParaPreview('render-1', {
          sub: 'usuario-1',
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it("throws ForbiddenException when a regular usuario requests someone else's render", async () => {
      const trabajoId = new Types.ObjectId();
      renderJobFindByIdExecMock.mockResolvedValue({
        id: 'render-1',
        trabajo_id: trabajoId,
        output_path: 'rendered/1-pagina.mp4',
      });
      trabajoFindByIdExecMock.mockResolvedValue({
        id: trabajoId.toString(),
        usuario_id: new Types.ObjectId(),
      });

      await expect(
        service.obtenerRenderParaPreview('render-1', {
          sub: 'usuario-1',
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('throws NotFoundException with a clear message when the render has no output_path yet', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      renderJobFindByIdExecMock.mockResolvedValue({
        id: 'render-1',
        trabajo_id: trabajoId,
        estado: 'renderizando',
        output_path: undefined,
      });
      trabajoFindByIdExecMock.mockResolvedValue({
        id: trabajoId.toString(),
        usuario_id: usuarioId,
      });

      await expect(
        service.obtenerRenderParaPreview('render-1', {
          sub: usuarioId.toString(),
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow('El render todavía no tiene un archivo generado.');
    });

    it('returns the renderJob when the owner requests a render that is ready', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      const renderJob = {
        id: 'render-1',
        trabajo_id: trabajoId,
        estado: 'listo',
        output_path: 'rendered/1-pagina.mp4',
      };
      renderJobFindByIdExecMock.mockResolvedValue(renderJob);
      trabajoFindByIdExecMock.mockResolvedValue({
        id: trabajoId.toString(),
        usuario_id: usuarioId,
      });

      const result = await service.obtenerRenderParaPreview('render-1', {
        sub: usuarioId.toString(),
        email: 'a@b.com',
        rol: 'regular',
      });

      expect(result).toBe(renderJob);
    });

    it('lets an admin preview any render regardless of owner', async () => {
      const trabajoId = new Types.ObjectId();
      const renderJob = {
        id: 'render-1',
        trabajo_id: trabajoId,
        estado: 'listo',
        output_path: 'rendered/1-pagina.mp4',
      };
      renderJobFindByIdExecMock.mockResolvedValue(renderJob);
      trabajoFindByIdExecMock.mockResolvedValue({
        id: trabajoId.toString(),
        usuario_id: new Types.ObjectId(),
      });

      const result = await service.obtenerRenderParaPreview('render-1', {
        sub: 'admin-1',
        email: 'admin@b.com',
        rol: 'admin',
      });

      expect(result).toBe(renderJob);
    });
  });

  describe('obtenerConRenders', () => {
    it('throws NotFoundException when the trabajo does not exist', async () => {
      trabajoFindByIdExecMock.mockResolvedValue(null);

      await expect(
        service.obtenerConRenders('trabajo-1', {
          sub: 'usuario-1',
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws ForbiddenException when a regular usuario requests a trabajo that is not theirs', async () => {
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: new Types.ObjectId(),
        usuario_id: new Types.ObjectId(),
      });

      await expect(
        service.obtenerConRenders('trabajo-1', {
          sub: 'usuario-1',
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('returns the trabajo with its renders when the owner requests it', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      renderJobFindExecMock.mockResolvedValue([{ id: 'render-1' }]);

      const result = await service.obtenerConRenders('trabajo-1', {
        sub: usuarioId.toString(),
        email: 'a@b.com',
        rol: 'regular',
      });

      expect(result.renders).toEqual([{ id: 'render-1' }]);
    });
  });

  describe('obtenerRenderParaDescarga', () => {
    it('throws NotFoundException when the render does not exist', async () => {
      renderJobFindByIdExecMock.mockResolvedValue(null);

      await expect(
        service.obtenerRenderParaDescarga('render-1', {
          sub: 'usuario-1',
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it("throws ForbiddenException when a regular usuario requests someone else's render", async () => {
      const trabajoId = new Types.ObjectId();
      renderJobFindByIdExecMock.mockResolvedValue({
        id: 'render-1',
        trabajo_id: trabajoId,
        output_path: 'rendered/1-pagina.mp4',
      });
      trabajoFindByIdExecMock.mockResolvedValue({
        id: trabajoId.toString(),
        usuario_id: new Types.ObjectId(),
      });

      await expect(
        service.obtenerRenderParaDescarga('render-1', {
          sub: 'usuario-1',
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('throws NotFoundException when the render has no output_path yet', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      renderJobFindByIdExecMock.mockResolvedValue({
        id: 'render-1',
        trabajo_id: trabajoId,
        output_path: undefined,
      });
      trabajoFindByIdExecMock.mockResolvedValue({
        id: trabajoId.toString(),
        usuario_id: usuarioId,
      });

      await expect(
        service.obtenerRenderParaDescarga('render-1', {
          sub: usuarioId.toString(),
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow('El render todavía no tiene un archivo generado.');
    });

    it('throws NotFoundException when the página no longer exists', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      renderJobFindByIdExecMock.mockResolvedValue({
        id: 'render-1',
        trabajo_id: trabajoId,
        pagina_id: new Types.ObjectId(),
        output_path: 'rendered/1-pagina.mp4',
      });
      trabajoFindByIdExecMock.mockResolvedValue({
        id: trabajoId.toString(),
        usuario_id: usuarioId,
      });
      paginaFindByIdExecMock.mockResolvedValue(null);

      await expect(
        service.obtenerRenderParaDescarga('render-1', {
          sub: usuarioId.toString(),
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('returns the renderJob, trabajo, and página when the owner requests a ready render', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      const paginaId = new Types.ObjectId();
      const renderJob = {
        id: 'render-1',
        trabajo_id: trabajoId,
        pagina_id: paginaId,
        output_path: 'rendered/1-pagina.mp4',
      };
      const trabajo = {
        id: trabajoId.toString(),
        usuario_id: usuarioId,
        contexto: 'prueba',
      };
      const pagina = { id: paginaId.toString(), nombre: 'Radar Illimani' };
      renderJobFindByIdExecMock.mockResolvedValue(renderJob);
      trabajoFindByIdExecMock.mockResolvedValue(trabajo);
      paginaFindByIdExecMock.mockResolvedValue(pagina);

      const result = await service.obtenerRenderParaDescarga('render-1', {
        sub: usuarioId.toString(),
        email: 'a@b.com',
        rol: 'regular',
      });

      expect(result).toEqual({ renderJob, trabajo, pagina });
    });

    it('lets an admin download any render regardless of owner', async () => {
      const trabajoId = new Types.ObjectId();
      const paginaId = new Types.ObjectId();
      const renderJob = {
        id: 'render-1',
        trabajo_id: trabajoId,
        pagina_id: paginaId,
        output_path: 'rendered/1-pagina.mp4',
      };
      const trabajo = {
        id: trabajoId.toString(),
        usuario_id: new Types.ObjectId(),
        contexto: 'prueba',
      };
      const pagina = { id: paginaId.toString(), nombre: 'Radar Illimani' };
      renderJobFindByIdExecMock.mockResolvedValue(renderJob);
      trabajoFindByIdExecMock.mockResolvedValue(trabajo);
      paginaFindByIdExecMock.mockResolvedValue(pagina);

      const result = await service.obtenerRenderParaDescarga('render-1', {
        sub: 'admin-1',
        email: 'admin@b.com',
        rol: 'admin',
      });

      expect(result).toEqual({ renderJob, trabajo, pagina });
    });
  });

  describe('obtenerRendersParaDescargaMasiva', () => {
    it('throws NotFoundException when the trabajo does not exist', async () => {
      trabajoFindByIdExecMock.mockResolvedValue(null);

      await expect(
        service.obtenerRendersParaDescargaMasiva('trabajo-1', {
          sub: 'usuario-1',
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it("throws ForbiddenException when a regular usuario requests someone else's trabajo", async () => {
      trabajoFindByIdExecMock.mockResolvedValue({
        id: 'trabajo-1',
        usuario_id: new Types.ObjectId(),
      });

      await expect(
        service.obtenerRendersParaDescargaMasiva('trabajo-1', {
          sub: 'usuario-1',
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('throws NotFoundException when no render has an output_path yet', async () => {
      const usuarioId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        id: 'trabajo-1',
        usuario_id: usuarioId,
      });
      renderJobFindExecMock.mockResolvedValue([
        { output_path: undefined },
        { output_path: undefined },
      ]);

      await expect(
        service.obtenerRendersParaDescargaMasiva('trabajo-1', {
          sub: usuarioId.toString(),
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(
        'No hay renders disponibles para descargar en este trabajo.',
      );
    });

    it('returns only renders that have an output_path, with their página loaded', async () => {
      const usuarioId = new Types.ObjectId();
      const pagina1Id = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        id: 'trabajo-1',
        usuario_id: usuarioId,
        contexto: 'prueba',
      });
      const renderConArchivo = {
        pagina_id: pagina1Id,
        output_path: 'rendered/1-pagina.mp4',
      };
      const renderSinArchivo = {
        pagina_id: new Types.ObjectId(),
        output_path: undefined,
      };
      renderJobFindExecMock.mockResolvedValue([
        renderConArchivo,
        renderSinArchivo,
      ]);
      paginaFindByIdExecMock.mockResolvedValue({
        id: pagina1Id.toString(),
        nombre: 'Radar Illimani',
      });

      const result = await service.obtenerRendersParaDescargaMasiva(
        'trabajo-1',
        { sub: usuarioId.toString(), email: 'a@b.com', rol: 'regular' },
      );

      expect(result.archivos).toHaveLength(1);
      expect(result.archivos[0].renderJob).toBe(renderConArchivo);
      expect(result.archivos[0].pagina.nombre).toBe('Radar Illimani');
    });

    it('skips a render whose página no longer exists, without failing the whole batch', async () => {
      const usuarioId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        id: 'trabajo-1',
        usuario_id: usuarioId,
        contexto: 'prueba',
      });
      const renderConPaginaBorrada = {
        pagina_id: new Types.ObjectId(),
        output_path: 'rendered/1-pagina.mp4',
      };
      const renderConPaginaOk = {
        pagina_id: new Types.ObjectId(),
        output_path: 'rendered/2-pagina.mp4',
      };
      renderJobFindExecMock.mockResolvedValue([
        renderConPaginaBorrada,
        renderConPaginaOk,
      ]);
      paginaFindByIdExecMock
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ nombre: 'Alteño Alerta' });

      const result = await service.obtenerRendersParaDescargaMasiva(
        'trabajo-1',
        { sub: usuarioId.toString(), email: 'a@b.com', rol: 'regular' },
      );

      expect(result.archivos).toHaveLength(1);
      expect(result.archivos[0].pagina.nombre).toBe('Alteño Alerta');
    });

    it('throws NotFoundException when every available render has a missing página', async () => {
      const usuarioId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        id: 'trabajo-1',
        usuario_id: usuarioId,
        contexto: 'prueba',
      });
      const renderConPaginaBorrada1 = {
        pagina_id: new Types.ObjectId(),
        output_path: 'rendered/1-pagina.mp4',
      };
      const renderConPaginaBorrada2 = {
        pagina_id: new Types.ObjectId(),
        output_path: 'rendered/2-pagina.mp4',
      };
      renderJobFindExecMock.mockResolvedValue([
        renderConPaginaBorrada1,
        renderConPaginaBorrada2,
      ]);
      paginaFindByIdExecMock
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);

      await expect(
        service.obtenerRendersParaDescargaMasiva('trabajo-1', {
          sub: usuarioId.toString(),
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(
        'No hay renders disponibles para descargar en este trabajo.',
      );
    });

    it('lets an admin download any trabajo regardless of owner', async () => {
      const paginaId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        id: 'trabajo-1',
        usuario_id: new Types.ObjectId(),
        contexto: 'prueba',
      });
      renderJobFindExecMock.mockResolvedValue([
        { pagina_id: paginaId, output_path: 'rendered/1-pagina.mp4' },
      ]);
      paginaFindByIdExecMock.mockResolvedValue({ nombre: 'Radar Illimani' });

      const result = await service.obtenerRendersParaDescargaMasiva(
        'trabajo-1',
        { sub: 'admin-1', email: 'admin@b.com', rol: 'admin' },
      );

      expect(result.archivos).toHaveLength(1);
    });
  });

  describe('listarPublicaciones', () => {
    it('returns an empty list when the usuario has no trabajos', async () => {
      trabajoFindExecMock.mockResolvedValue([]);

      const result = await service.listarPublicaciones({
        sub: new Types.ObjectId().toString(),
        email: 'a@b.com',
        rol: 'regular',
      });

      expect(result).toEqual([]);
      expect(renderJobFindExecMock).not.toHaveBeenCalled();
    });

    it('omits a trabajo that has no Destino at all', async () => {
      const trabajoId = new Types.ObjectId();
      trabajoFindExecMock.mockResolvedValue([
        { _id: trabajoId, contexto: 'Sin publicar', tipo: 'video' },
      ]);
      renderJobFindExecMock.mockResolvedValue([
        { _id: new Types.ObjectId(), trabajo_id: trabajoId },
      ]);
      destinoFindExecMock.mockResolvedValue([]);

      const result = await service.listarPublicaciones({
        sub: 'usuario-1',
        email: 'a@b.com',
        rol: 'admin',
      });

      expect(result).toEqual([]);
    });

    it('groups destinos by trabajo with all 5 estado keys always present, plus total', async () => {
      const trabajoId = new Types.ObjectId();
      const renderId1 = new Types.ObjectId();
      const renderId2 = new Types.ObjectId();
      const createdAt = new Date('2026-07-08T14:32:00.000Z');
      trabajoFindExecMock.mockResolvedValue([
        {
          _id: trabajoId,
          contexto: 'Nota sobre el clima en La Paz',
          tipo: 'video',
          createdAt,
        },
      ]);
      renderJobFindExecMock.mockResolvedValue([
        { _id: renderId1, trabajo_id: trabajoId },
        { _id: renderId2, trabajo_id: trabajoId },
      ]);
      destinoFindExecMock.mockResolvedValue([
        { render_id: renderId1, estado: 'publicado' },
        { render_id: renderId1, estado: 'publicado' },
        { render_id: renderId2, estado: 'publicando' },
        { render_id: renderId2, estado: 'error' },
      ]);

      const result = await service.listarPublicaciones({
        sub: 'usuario-1',
        email: 'a@b.com',
        rol: 'admin',
      });

      expect(result).toEqual([
        {
          trabajo_id: trabajoId.toString(),
          contexto: 'Nota sobre el clima en La Paz',
          tipo: 'video',
          createdAt,
          destinos_resumen: {
            total: 4,
            borrador: 0,
            programado: 0,
            pendiente: 0,
            publicando: 1,
            publicado: 2,
            error: 1,
          },
        },
      ]);
    });

    it('cuenta los destinos programados (sin NaN) y los incluye en el total', async () => {
      const trabajoId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      trabajoFindExecMock.mockResolvedValue([
        { _id: trabajoId, contexto: 'x', tipo: 'video', createdAt: new Date() },
      ]);
      renderJobFindExecMock.mockResolvedValue([
        { _id: renderId, trabajo_id: trabajoId },
      ]);
      destinoFindExecMock.mockResolvedValue([
        { render_id: renderId, estado: 'programado' },
        { render_id: renderId, estado: 'programado' },
        { render_id: renderId, estado: 'borrador' },
      ]);

      const result = (await service.listarPublicaciones({
        sub: 'usuario-1',
        email: 'a@b.com',
        rol: 'admin',
      })) as Array<{ destinos_resumen: Record<string, number> }>;

      expect(result[0].destinos_resumen.programado).toBe(2);
      expect(result[0].destinos_resumen.total).toBe(3);
    });

    it('filters trabajos by usuario_id for a regular usuario', async () => {
      const usuarioId = new Types.ObjectId().toString();
      trabajoFindExecMock.mockResolvedValue([]);

      await service.listarPublicaciones({
        sub: usuarioId,
        email: 'a@b.com',
        rol: 'regular',
      });

      const findModel = (
        service as unknown as { trabajoModel: { find: jest.Mock } }
      ).trabajoModel;
      expect(findModel.find).toHaveBeenCalledWith({
        usuario_id: new Types.ObjectId(usuarioId),
      });
    });
  });
});
