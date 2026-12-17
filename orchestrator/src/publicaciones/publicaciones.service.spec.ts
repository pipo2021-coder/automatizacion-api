import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { ConfigService } from '@nestjs/config';
import { Destino } from './destino.schema';
import { PublicacionesService } from './publicaciones.service';
import { PublishQueueService } from '../publish-queue/publish-queue.service';
import {
  MetaGraphClient,
  MetaGraphClientError,
} from '../publish-queue/meta-graph-client';
import { RenderEventsGateway } from '../events/render-events.gateway';
import { Pagina } from '../paginas/pagina.schema';
import { RenderJob } from '../trabajos/render-job.schema';
import { Trabajo } from '../trabajos/trabajo.schema';
import { HashtagsService } from '../hashtags/hashtags.service';
import { TextosIaService } from '../textos-ia/textos-ia.service';

describe('PublicacionesService', () => {
  let service: PublicacionesService;

  // Los ids que se le pasan al service deben ser hex de 24 caracteres
  // válidos para Mongoose (validarObjectId corta antes de llegar al mock
  // si no lo son) — usar esto en vez de placeholders como 'trabajo-1'.
  const idValido = () => new Types.ObjectId().toString();

  const trabajoFindByIdExecMock = jest.fn();
  const renderJobFindExecMock = jest.fn();
  const renderJobFindByIdExecMock = jest.fn();
  const paginaFindByIdExecMock = jest.fn();
  const destinoFindOneExecMock = jest.fn();
  const destinoFindByIdExecMock = jest.fn();
  const destinoCreateMock = jest.fn();
  const destinoFindExecMock = jest.fn();
  const destinoFindOneAndUpdateExecMock = jest.fn();
  const enqueueMock = jest.fn();
  const emitirCambioPublicacionMock = jest.fn();
  const obtenerTokenDePaginaMock = jest.fn();
  const eliminarPublicacionMock = jest.fn();
  const registrarUsosMock = jest.fn();
  const generarVariacionesCaptionMock = jest.fn();
  const paginaFindExecMock = jest.fn();

  const trabajoModelMock = {
    findById: jest.fn(() => ({ exec: trabajoFindByIdExecMock })),
  } as any;
  const renderJobModelMock = {
    find: jest.fn(() => ({ exec: renderJobFindExecMock })),
    findById: jest.fn(() => ({ exec: renderJobFindByIdExecMock })),
  } as any;
  const paginaModelMock = {
    findById: jest.fn(() => ({ exec: paginaFindByIdExecMock })),
    find: jest.fn(() => ({ exec: paginaFindExecMock })),
  } as any;
  const destinoUpdateOneExecMock = jest.fn();
  const destinoModelMock = {
    findOne: jest.fn(() => ({ exec: destinoFindOneExecMock })),
    findById: jest.fn(() => ({ exec: destinoFindByIdExecMock })),
    create: destinoCreateMock,
    find: jest.fn(() => ({ exec: destinoFindExecMock })),
    findOneAndUpdate: jest.fn(() => ({ exec: destinoFindOneAndUpdateExecMock })),
    updateOne: jest.fn(() => ({ exec: destinoUpdateOneExecMock })),
  } as any;

  beforeEach(async () => {
    trabajoFindByIdExecMock.mockReset();
    renderJobFindExecMock.mockReset();
    renderJobFindByIdExecMock.mockReset();
    paginaFindByIdExecMock.mockReset();
    destinoFindOneExecMock.mockReset();
    destinoFindByIdExecMock.mockReset();
    destinoCreateMock.mockReset();
    destinoFindExecMock.mockReset();
    destinoFindOneAndUpdateExecMock.mockReset();
    destinoUpdateOneExecMock.mockReset().mockResolvedValue({ matchedCount: 1 });
    destinoModelMock.updateOne.mockClear();
    enqueueMock.mockReset();
    emitirCambioPublicacionMock.mockReset();
    obtenerTokenDePaginaMock.mockReset();
    eliminarPublicacionMock.mockReset();
    registrarUsosMock.mockReset();
    registrarUsosMock.mockResolvedValue(undefined);
    generarVariacionesCaptionMock.mockReset();
    paginaFindExecMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PublicacionesService,
        { provide: getModelToken(Trabajo.name), useValue: trabajoModelMock },
        {
          provide: getModelToken(RenderJob.name),
          useValue: renderJobModelMock,
        },
        { provide: getModelToken(Pagina.name), useValue: paginaModelMock },
        { provide: getModelToken(Destino.name), useValue: destinoModelMock },
        { provide: PublishQueueService, useValue: { enqueue: enqueueMock } },
        {
          provide: RenderEventsGateway,
          useValue: { emitirCambioPublicacion: emitirCambioPublicacionMock },
        },
        {
          provide: MetaGraphClient,
          useValue: {
            obtenerTokenDePagina: obtenerTokenDePaginaMock,
            eliminarPublicacion: eliminarPublicacionMock,
          },
        },
        {
          provide: HashtagsService,
          useValue: { registrarUsos: registrarUsosMock },
        },
        {
          provide: TextosIaService,
          useValue: { generarVariacionesCaption: generarVariacionesCaptionMock },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) =>
              key === 'ORCHESTRATOR_PUBLIC_URL'
                ? 'https://api.example.com'
                : key === 'MEDIA_URL_SECRET'
                  ? 'test-secret'
                  : undefined,
            ),
          },
        },
      ],
    }).compile();

    service = module.get<PublicacionesService>(PublicacionesService);
  });

  describe('prepararDestinos', () => {
    it('throws NotFoundException when the trabajo does not exist', async () => {
      trabajoFindByIdExecMock.mockResolvedValue(null);

      await expect(
        service.prepararDestinos('trabajo-1', {
          sub: 'usuario-1',
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it("throws ForbiddenException when a regular usuario doesn't own the trabajo", async () => {
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: new Types.ObjectId(),
        usuario_id: new Types.ObjectId(),
      });

      await expect(
        service.prepararDestinos(idValido(), {
          sub: 'usuario-1',
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('creates a borrador facebook Destino for each aceptado render, skips instagram when ig_business_id is empty', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      const paginaId = new Types.ObjectId();

      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      renderJobFindExecMock.mockResolvedValue([
        { _id: renderId, pagina_id: paginaId, estado: 'aceptado' },
      ]);
      paginaFindByIdExecMock.mockResolvedValue({
        _id: paginaId,
        fb_page_id: '1234567890',
        ig_business_id: '',
      });
      destinoFindOneExecMock.mockResolvedValue(null);
      const creado = {
        id: 'destino-1',
        plataforma: 'facebook',
        estado: 'borrador',
      };
      destinoCreateMock.mockResolvedValue(creado);
      destinoFindExecMock.mockResolvedValue([creado]);

      const resultado = await service.prepararDestinos(trabajoId.toString(), {
        sub: usuarioId.toString(),
        email: 'a@b.com',
        rol: 'regular',
      });

      expect(destinoCreateMock).toHaveBeenCalledTimes(1);
      expect(destinoCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          plataforma: 'facebook',
          render_id: renderId,
          estado: 'borrador',
          incluido: true,
          tipo_publicacion: 'post',
          caption: '',
          hashtags: [],
        }),
      );
      expect(resultado).toEqual([creado]);
      expect(emitirCambioPublicacionMock).not.toHaveBeenCalled();
    });

    it('defaults tipo_publicacion to reel for a video trabajo', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      const paginaId = new Types.ObjectId();

      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
        tipo: 'video',
      });
      renderJobFindExecMock.mockResolvedValue([
        { _id: renderId, pagina_id: paginaId, estado: 'aceptado' },
      ]);
      paginaFindByIdExecMock.mockResolvedValue({
        _id: paginaId,
        fb_page_id: '1234567890',
        ig_business_id: '',
      });
      destinoFindOneExecMock.mockResolvedValue(null);
      const creado = {
        id: 'destino-1',
        plataforma: 'facebook',
        estado: 'borrador',
      };
      destinoCreateMock.mockResolvedValue(creado);
      destinoFindExecMock.mockResolvedValue([creado]);

      await service.prepararDestinos(trabajoId.toString(), {
        sub: usuarioId.toString(),
        email: 'a@b.com',
        rol: 'regular',
      });

      expect(destinoCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({ tipo_publicacion: 'reel' }),
      );
    });

    it('keeps tipo_publicacion as post for an imagen trabajo, since reel is never valid for one', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      const paginaId = new Types.ObjectId();

      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
        tipo: 'imagen',
      });
      renderJobFindExecMock.mockResolvedValue([
        { _id: renderId, pagina_id: paginaId, estado: 'aceptado' },
      ]);
      paginaFindByIdExecMock.mockResolvedValue({
        _id: paginaId,
        fb_page_id: '1234567890',
        ig_business_id: '',
      });
      destinoFindOneExecMock.mockResolvedValue(null);
      const creado = {
        id: 'destino-1',
        plataforma: 'facebook',
        estado: 'borrador',
      };
      destinoCreateMock.mockResolvedValue(creado);
      destinoFindExecMock.mockResolvedValue([creado]);

      await service.prepararDestinos(trabajoId.toString(), {
        sub: usuarioId.toString(),
        email: 'a@b.com',
        rol: 'regular',
      });

      expect(destinoCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({ tipo_publicacion: 'post' }),
      );
    });

    it('also creates an instagram borrador Destino when the página has ig_business_id', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      const paginaId = new Types.ObjectId();

      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      renderJobFindExecMock.mockResolvedValue([
        { _id: renderId, pagina_id: paginaId, estado: 'aceptado' },
      ]);
      paginaFindByIdExecMock.mockResolvedValue({
        _id: paginaId,
        fb_page_id: '1234567890',
        ig_business_id: '17841400000000000',
      });
      destinoFindOneExecMock.mockResolvedValue(null);
      destinoFindExecMock.mockResolvedValue([]);

      await service.prepararDestinos(trabajoId.toString(), {
        sub: usuarioId.toString(),
        email: 'a@b.com',
        rol: 'regular',
      });

      expect(destinoCreateMock).toHaveBeenCalledTimes(2);
      expect(destinoCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({ plataforma: 'facebook' }),
      );
      expect(destinoCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({ plataforma: 'instagram' }),
      );
    });

    it('does not create a new Destino when one already exists for that render/plataforma, regardless of its estado', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      const paginaId = new Types.ObjectId();

      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      renderJobFindExecMock.mockResolvedValue([
        { _id: renderId, pagina_id: paginaId, estado: 'aceptado' },
      ]);
      paginaFindByIdExecMock.mockResolvedValue({
        _id: paginaId,
        fb_page_id: '1234567890',
        ig_business_id: '',
      });
      const existente = { id: 'ya-existe', estado: 'error' };
      destinoFindOneExecMock.mockResolvedValue(existente);
      destinoFindExecMock.mockResolvedValue([existente]);

      const resultado = await service.prepararDestinos(trabajoId.toString(), {
        sub: usuarioId.toString(),
        email: 'a@b.com',
        rol: 'regular',
      });

      expect(destinoCreateMock).not.toHaveBeenCalled();
      expect(resultado).toEqual([existente]);
    });

    it('treats a duplicate-key error on create as a benign race (another call already created it) instead of failing', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      const paginaId = new Types.ObjectId();

      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      renderJobFindExecMock.mockResolvedValue([
        { _id: renderId, pagina_id: paginaId, estado: 'aceptado' },
      ]);
      paginaFindByIdExecMock.mockResolvedValue({
        _id: paginaId,
        fb_page_id: '1234567890',
        ig_business_id: '',
      });
      destinoFindOneExecMock.mockResolvedValue(null);
      destinoCreateMock.mockRejectedValue({
        name: 'MongoServerError',
        code: 11000,
        message: 'E11000 duplicate key error',
      });
      destinoFindExecMock.mockResolvedValue([]);

      await expect(
        service.prepararDestinos(trabajoId.toString(), {
          sub: usuarioId.toString(),
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).resolves.not.toThrow();
    });

    it('re-throws a create error that is not a duplicate-key conflict', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      const paginaId = new Types.ObjectId();

      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      renderJobFindExecMock.mockResolvedValue([
        { _id: renderId, pagina_id: paginaId, estado: 'aceptado' },
      ]);
      paginaFindByIdExecMock.mockResolvedValue({
        _id: paginaId,
        fb_page_id: '1234567890',
        ig_business_id: '',
      });
      destinoFindOneExecMock.mockResolvedValue(null);
      destinoCreateMock.mockRejectedValue(new Error('conexión perdida'));

      await expect(
        service.prepararDestinos(trabajoId.toString(), {
          sub: usuarioId.toString(),
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow('conexión perdida');
    });

    it('only considers renders with estado aceptado', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();

      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      renderJobFindExecMock.mockResolvedValue([]);
      destinoFindExecMock.mockResolvedValue([]);

      await service.prepararDestinos(trabajoId.toString(), {
        sub: usuarioId.toString(),
        email: 'a@b.com',
        rol: 'regular',
      });

      expect(renderJobModelMock.find).toHaveBeenCalledWith({
        trabajo_id: trabajoId,
        estado: 'aceptado',
      });
    });

    it('creates exactly 1 Destino using the RenderJob own plataforma when it is set, without looping over the página configured networks', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      const paginaId = new Types.ObjectId();

      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
        tipo: 'video',
      });
      renderJobFindExecMock.mockResolvedValue([
        {
          _id: renderId,
          pagina_id: paginaId,
          estado: 'aceptado',
          plataforma: 'instagram',
        },
      ]);
      // La página tiene AMBAS redes configuradas — si el código todavía
      // loopeara sobre las plataformas de la página en vez de usar
      // render.plataforma, crearía 2 Destinos (fb+ig) en vez de 1 (solo ig).
      paginaFindByIdExecMock.mockResolvedValue({
        _id: paginaId,
        fb_page_id: '1234567890',
        ig_business_id: '17841400000000000',
      });
      destinoFindOneExecMock.mockResolvedValue(null);
      const creado = { id: 'destino-1', plataforma: 'instagram', estado: 'borrador' };
      destinoCreateMock.mockResolvedValue(creado);
      destinoFindExecMock.mockResolvedValue([creado]);

      const resultado = await service.prepararDestinos(trabajoId.toString(), {
        sub: usuarioId.toString(),
        email: 'a@b.com',
        rol: 'regular',
      });

      expect(destinoCreateMock).toHaveBeenCalledTimes(1);
      expect(destinoCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({ plataforma: 'instagram', render_id: renderId }),
      );
      expect(resultado).toEqual([creado]);
    });

    it('falls back to looping over the página configured networks when render.plataforma is undefined (modo directo or legacy RenderJob)', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      const paginaId = new Types.ObjectId();

      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
        tipo: 'video',
      });
      renderJobFindExecMock.mockResolvedValue([
        { _id: renderId, pagina_id: paginaId, estado: 'aceptado' }, // sin plataforma
      ]);
      paginaFindByIdExecMock.mockResolvedValue({
        _id: paginaId,
        fb_page_id: '1234567890',
        ig_business_id: '17841400000000000',
      });
      destinoFindOneExecMock.mockResolvedValue(null);
      destinoFindExecMock.mockResolvedValue([]);

      await service.prepararDestinos(trabajoId.toString(), {
        sub: usuarioId.toString(),
        email: 'a@b.com',
        rol: 'regular',
      });

      expect(destinoCreateMock).toHaveBeenCalledTimes(2);
      expect(destinoCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({ plataforma: 'facebook' }),
      );
      expect(destinoCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({ plataforma: 'instagram' }),
      );
    });
  });

  // Bug real visto en producción (2026-08-04): "El Pulso de Sucre" y
  // "Quirquincho Digital" quedaron sembradas con el literal "PENDIENTE" en
  // fb_page_id. Ese valor llegaba a la Graph API y la publicación fallaba con
  // «Object with ID 'PENDIENTE' does not exist» —el error crudo de Meta, en
  // inglés, ilegible para quien lo ve en la app— después de gastar los 3
  // intentos de la cola.
  // Bug real visto en producción (2026-08-04): "El Pulso de Sucre" y
  // "Quirquincho Digital" quedaron sembradas con el literal "PENDIENTE" en
  // fb_page_id. Ese valor llegaba a la Graph API y la publicación fallaba con
  // «Object with ID 'PENDIENTE' does not exist» —el error crudo de Meta, en
  // inglés, ilegible para quien lo ve en la app— después de gastar los 3
  // intentos de la cola.
  describe('páginas con id de Meta sin resolver', () => {
    async function prepararCon(fbPageId: string): Promise<void> {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      const paginaId = new Types.ObjectId();

      trabajoFindByIdExecMock.mockResolvedValue({ _id: trabajoId, usuario_id: usuarioId });
      renderJobFindExecMock.mockResolvedValue([
        { _id: renderId, pagina_id: paginaId, estado: 'aceptado' },
      ]);
      paginaFindByIdExecMock.mockResolvedValue({
        _id: paginaId,
        nombre: 'El Pulso de Sucre',
        fb_page_id: fbPageId,
        ig_business_id: '',
      });
      destinoFindOneExecMock.mockResolvedValue(null);
      destinoCreateMock.mockResolvedValue({ id: 'd1', plataforma: 'facebook', estado: 'borrador' });
      destinoFindExecMock.mockResolvedValue([]);

      await service.prepararDestinos(String(trabajoId), {
        sub: String(usuarioId),
        email: 'a@a.com',
        rol: 'regular',
      });
    }

    it('no crea destino de Facebook si fb_page_id es un placeholder del sembrado', async () => {
      await prepararCon('PENDIENTE');

      expect(destinoCreateMock).not.toHaveBeenCalled();
    });

    it('un id numérico real sí crea el destino', async () => {
      await prepararCon('1234567890');

      expect(destinoCreateMock).toHaveBeenCalled();
    });
  });

  describe('prepararYPublicarDirecto', () => {
    it('crea un Destino por plataforma con el caption/hashtags resuelto (compartido u override) y los publica de una', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      const renderId1 = new Types.ObjectId();
      const renderId2 = new Types.ObjectId();
      const paginaId1 = new Types.ObjectId();
      const paginaId2 = new Types.ObjectId();

      const trabajo = {
        id: trabajoId.toString(),
        _id: trabajoId,
        usuario_id: usuarioId,
        tipo: 'video',
      };
      const renders = [
        { _id: renderId1, pagina_id: paginaId1, estado: 'aceptado' },
        { _id: renderId2, pagina_id: paginaId2, estado: 'aceptado' },
      ];

      paginaFindByIdExecMock
        .mockResolvedValueOnce({
          _id: paginaId1,
          fb_page_id: '1234567890',
          ig_business_id: '',
        })
        .mockResolvedValueOnce({
          _id: paginaId2,
          fb_page_id: '2233445566',
          ig_business_id: '17841400000000001',
        });

      destinoFindOneExecMock.mockResolvedValue(null);

      const destino1 = {
        id: 'destino-1',
        render_id: renderId1,
        pagina_id: paginaId1,
        plataforma: 'facebook',
        estado: 'borrador',
        save: jest.fn().mockResolvedValue(undefined),
      };
      const destino2fb = {
        id: 'destino-2',
        render_id: renderId2,
        pagina_id: paginaId2,
        plataforma: 'facebook',
        estado: 'borrador',
        save: jest.fn().mockResolvedValue(undefined),
      };
      const destino2ig = {
        id: 'destino-3',
        render_id: renderId2,
        pagina_id: paginaId2,
        plataforma: 'instagram',
        estado: 'borrador',
        save: jest.fn().mockResolvedValue(undefined),
      };
      destinoCreateMock
        .mockResolvedValueOnce(destino1)
        .mockResolvedValueOnce(destino2fb)
        .mockResolvedValueOnce(destino2ig);

      const overrides = {
        [paginaId2.toString()]: { caption: 'propio de p2' },
      };

      const resultado = await service.prepararYPublicarDirecto(
        trabajo as any,
        renders as any,
        'caption compartido',
        ['#a'],
        overrides,
      );

      expect(destinoCreateMock).toHaveBeenCalledTimes(3);
      expect(destinoCreateMock).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          caption: 'caption compartido',
          hashtags: ['#a'],
          plataforma: 'facebook',
        }),
      );
      expect(destinoCreateMock).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          caption: 'propio de p2',
          hashtags: ['#a'],
          plataforma: 'facebook',
        }),
      );
      expect(destinoCreateMock).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({
          caption: 'propio de p2',
          plataforma: 'instagram',
        }),
      );

      expect(resultado).toEqual([destino1, destino2fb, destino2ig]);
      expect(destino1.estado).toBe('pendiente');
      expect(destino2fb.estado).toBe('pendiente');
      expect(destino2ig.estado).toBe('pendiente');
      expect(destino1.save).toHaveBeenCalled();
      expect(destino2fb.save).toHaveBeenCalled();
      expect(destino2ig.save).toHaveBeenCalled();
      expect(enqueueMock).toHaveBeenCalledTimes(3);
    });

    it('salta un render cuya página ya no existe, sin crear ningún Destino', async () => {
      const trabajo = {
        id: 'trabajo-1',
        _id: new Types.ObjectId(),
        tipo: 'video',
      };
      const renders = [
        {
          _id: new Types.ObjectId(),
          pagina_id: new Types.ObjectId(),
          estado: 'aceptado',
        },
      ];
      paginaFindByIdExecMock.mockResolvedValue(null);

      const resultado = await service.prepararYPublicarDirecto(
        trabajo as any,
        renders as any,
        'caption',
        ['#a'],
        {},
      );

      expect(resultado).toEqual([]);
      expect(destinoCreateMock).not.toHaveBeenCalled();
    });
  });

  describe('prepararYPublicarDirecto con programación', () => {
    const enHoras = (h: number) => new Date(Date.now() + h * 3_600_000);

    function arrange() {
      const trabajoId = new Types.ObjectId();
      const paginaId1 = new Types.ObjectId();
      const paginaId2 = new Types.ObjectId();
      const renderId1 = new Types.ObjectId();
      const renderId2 = new Types.ObjectId();
      const trabajo = {
        id: trabajoId.toString(),
        _id: trabajoId,
        usuario_id: new Types.ObjectId(),
        tipo: 'video',
      };
      const renders = [
        { _id: renderId1, pagina_id: paginaId1, estado: 'aceptado' },
        { _id: renderId2, pagina_id: paginaId2, estado: 'aceptado' },
      ];
      paginaFindByIdExecMock
        .mockResolvedValueOnce({ _id: paginaId1, fb_page_id: '1234567890', ig_business_id: '' })
        .mockResolvedValueOnce({
          _id: paginaId2,
          fb_page_id: '2233445566',
          ig_business_id: '17841400000000001',
        });
      destinoFindOneExecMock.mockResolvedValue(null);
      const destinos = [
        { render_id: renderId1, pagina_id: paginaId1, plataforma: 'facebook' },
        { render_id: renderId2, pagina_id: paginaId2, plataforma: 'facebook' },
        { render_id: renderId2, pagina_id: paginaId2, plataforma: 'instagram' },
      ].map((d) => {
        const _id = new Types.ObjectId();
        return { ...d, _id, id: _id.toString(), estado: 'borrador', save: jest.fn() };
      });
      for (const d of destinos) {
        destinoCreateMock.mockResolvedValueOnce(d);
      }
      // El update atómico devuelve el destino ya programado, como Mongo. Se
      // limpia acá porque el mock del modelo no se resetea entre tests.
      destinoModelMock.findOneAndUpdate.mockClear();
      destinoModelMock.findOneAndUpdate.mockImplementation(
        (filtro: { _id: Types.ObjectId }, update: { $set: Record<string, unknown> }) => ({
          exec: async () => ({
            ...destinos.find((d) => d._id.equals(filtro._id)),
            ...update.$set,
          }),
        }),
      );
      return { trabajo, renders, destinos };
    }

    afterEach(() => {
      destinoModelMock.findOneAndUpdate.mockImplementation(() => ({
        exec: destinoFindOneAndUpdateExecMock,
      }));
    });

    it('con ventana, los destinos quedan programados dentro de ella y no se encolan', async () => {
      const { trabajo, renders, destinos } = arrange();
      const inicio = enHoras(1);
      const fin = enHoras(3);

      const resultado = await service.prepararYPublicarDirecto(
        trabajo as any,
        renders as any,
        'caption',
        ['#a'],
        {},
        { ventana: { inicio, fin }, solicitadaEn: new Date() },
      );

      expect(destinoCreateMock).toHaveBeenCalledTimes(3);
      expect(enqueueMock).not.toHaveBeenCalled();
      for (const d of destinos) {
        expect(d.save).not.toHaveBeenCalled();
      }
      expect(destinoModelMock.findOneAndUpdate).toHaveBeenCalledTimes(3);
      expect(destinoModelMock.findOneAndUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ estado: { $in: ['borrador'] } }),
        expect.objectContaining({ $set: expect.objectContaining({ estado: 'programado' }) }),
        { new: true },
      );
      expect(resultado).toHaveLength(3);
      for (const d of resultado as unknown as Array<{ estado: string; programado_para: Date }>) {
        expect(d.estado).toBe('programado');
        expect(d.programado_para.getTime()).toBeGreaterThanOrEqual(inicio.getTime());
        expect(d.programado_para.getTime()).toBeLessThanOrEqual(fin.getTime());
      }
      expect(emitirCambioPublicacionMock).toHaveBeenCalledTimes(3);
    });

    it('una ventana inválida es un 400 y no crea ningún destino', async () => {
      const { trabajo, renders } = arrange();

      await expect(
        service.prepararYPublicarDirecto(trabajo as any, renders as any, 'c', ['#a'], {}, {
          ventana: { inicio: new Date(Date.now() + 30_000), fin: enHoras(1) },
          solicitadaEn: new Date(),
        }),
      ).rejects.toThrow(BadRequestException);

      expect(destinoCreateMock).not.toHaveBeenCalled();
      expect(enqueueMock).not.toHaveBeenCalled();
    });

    it('valida contra el momento del pedido: una descarga lenta no invalida la ventana', async () => {
      const { trabajo, renders } = arrange();
      // Pedido hace 1 h con una ventana que empezaba 5 min después del pedido:
      // hoy ya pasó, pero era válida cuando se pidió.
      const solicitadaEn = enHoras(-1);
      const inicio = new Date(solicitadaEn.getTime() + 5 * 60_000);
      const fin = new Date(solicitadaEn.getTime() + 20 * 60_000);

      await expect(
        service.prepararYPublicarDirecto(trabajo as any, renders as any, 'c', ['#a'], {}, {
          ventana: { inicio, fin },
          solicitadaEn,
        }),
      ).resolves.toHaveLength(3);
      expect(enqueueMock).not.toHaveBeenCalled();
      // Horas ya pasadas a propósito: el liberador las suelta en su tick.
      const [, update] = destinoModelMock.findOneAndUpdate.mock.calls[0];
      expect(update.$set.programado_para.getTime()).toBeLessThan(Date.now());
    });
  });

  describe('validarVentanaDirecta', () => {
    const pagina = (fb: string, ig = '') => ({
      _id: new Types.ObjectId(),
      fb_page_id: fb,
      ig_business_id: ig,
    });

    it('cuenta un destino por red con id de Meta real: 3 destinos no entran en 40 s', () => {
      const inicio = new Date(Date.now() + 10 * 60_000);
      expect(() =>
        service.validarVentanaDirecta(
          [pagina('1234567890'), pagina('2233445566', '17841400000000001')] as any,
          { ventana: { inicio, fin: new Date(inicio.getTime() + 40_000) }, solicitadaEn: new Date() },
        ),
      ).toThrow(/3 destinos/);
    });

    it('ignora las redes con id placeholder al contar', () => {
      const inicio = new Date(Date.now() + 10 * 60_000);
      expect(() =>
        service.validarVentanaDirecta(
          [pagina('1234567890', 'PENDIENTE'), pagina('2233445566')] as any,
          { ventana: { inicio, fin: new Date(inicio.getTime() + 40_000) }, solicitadaEn: new Date() },
        ),
      ).not.toThrow();
    });
  });

  describe('publicar', () => {
    it('throws NotFoundException when the trabajo does not exist', async () => {
      trabajoFindByIdExecMock.mockResolvedValue(null);

      await expect(
        service.publicar('trabajo-1', {
          sub: 'usuario-1',
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it("throws ForbiddenException when a regular usuario doesn't own the trabajo", async () => {
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: new Types.ObjectId(),
        usuario_id: new Types.ObjectId(),
      });

      await expect(
        service.publicar(idValido(), {
          sub: 'usuario-1',
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('moves every borrador + incluido Destino of the trabajo to pendiente, enqueues it, and emits publicacionActualizada', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();

      trabajoFindByIdExecMock.mockResolvedValue({
        id: trabajoId.toString(),
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      renderJobFindExecMock.mockResolvedValue([{ _id: new Types.ObjectId() }]);
      const destino1 = {
        id: 'destino-1',
        estado: 'borrador',
        render_id: new Types.ObjectId(),
        pagina_id: new Types.ObjectId(),
        plataforma: 'facebook',
        save: jest.fn().mockResolvedValue(undefined),
      };
      const destino2 = {
        id: 'destino-2',
        estado: 'borrador',
        render_id: new Types.ObjectId(),
        pagina_id: new Types.ObjectId(),
        plataforma: 'instagram',
        save: jest.fn().mockResolvedValue(undefined),
      };
      destinoFindExecMock.mockResolvedValue([destino1, destino2]);

      const resultado = await service.publicar(trabajoId.toString(), {
        sub: usuarioId.toString(),
        email: 'a@b.com',
        rol: 'regular',
      });

      expect(destinoModelMock.find).toHaveBeenCalledWith(
        expect.objectContaining({ estado: 'borrador', incluido: true }),
      );
      expect(destino1.estado).toBe('pendiente');
      expect(destino2.estado).toBe('pendiente');
      expect(destino1.save).toHaveBeenCalled();
      expect(destino2.save).toHaveBeenCalled();
      expect(enqueueMock).toHaveBeenCalledWith('destino-1', expect.any(Number));
      expect(enqueueMock).toHaveBeenCalledWith('destino-2', expect.any(Number));
      // El primer Destino no lleva espaciado (índice 0, sin jitter de índices
      // posteriores) — el segundo sí, para no publicar ambos en el mismo
      // instante (ver calcularDelayEscalonado).
      expect(enqueueMock.mock.calls[1][1]).toBeGreaterThan(0);
      expect(emitirCambioPublicacionMock).toHaveBeenCalledTimes(2);
      expect(emitirCambioPublicacionMock).toHaveBeenCalledWith(
        expect.objectContaining({
          destinoId: 'destino-1',
          estado: 'pendiente',
        }),
      );
      expect(resultado).toEqual([destino1, destino2]);
    });

    it('does nothing when there are no borrador + incluido Destinos', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();

      trabajoFindByIdExecMock.mockResolvedValue({
        id: trabajoId.toString(),
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      renderJobFindExecMock.mockResolvedValue([]);
      destinoFindExecMock.mockResolvedValue([]);

      const resultado = await service.publicar(trabajoId.toString(), {
        sub: usuarioId.toString(),
        email: 'a@b.com',
        rol: 'regular',
      });

      expect(resultado).toEqual([]);
      expect(enqueueMock).not.toHaveBeenCalled();
      expect(emitirCambioPublicacionMock).not.toHaveBeenCalled();
    });
  });

  describe('editarDestino', () => {
    it('throws NotFoundException when the destino does not exist', async () => {
      const usuarioId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: new Types.ObjectId(),
        usuario_id: usuarioId,
      });
      destinoFindByIdExecMock.mockResolvedValue(null);

      await expect(
        service.editarDestino(
          idValido(),
          idValido(),
          {
            sub: usuarioId.toString(),
            email: 'a@b.com',
            rol: 'regular',
          },
          {},
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws NotFoundException without querying the model when destinoId is not a valid ObjectId', async () => {
      const usuarioId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: new Types.ObjectId(),
        usuario_id: usuarioId,
      });

      await expect(
        service.editarDestino(
          idValido(),
          'undefined',
          {
            sub: usuarioId.toString(),
            email: 'a@b.com',
            rol: 'regular',
          },
          {},
        ),
      ).rejects.toThrow(NotFoundException);
      expect(destinoFindByIdExecMock).not.toHaveBeenCalled();
    });

    it('throws NotFoundException without querying the model when trabajoId is not a valid ObjectId', async () => {
      await expect(
        service.editarDestino(
          'undefined',
          idValido(),
          {
            sub: 'usuario-1',
            email: 'a@b.com',
            rol: 'regular',
          },
          {},
        ),
      ).rejects.toThrow(NotFoundException);
      expect(trabajoFindByIdExecMock).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when the destino belongs to a different trabajo', async () => {
      const trabajoId = new Types.ObjectId();
      const usuarioId = new Types.ObjectId();
      const otroRenderId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      destinoFindByIdExecMock.mockResolvedValue({
        id: 'destino-1',
        render_id: otroRenderId,
        estado: 'borrador',
      });
      renderJobFindExecMock.mockResolvedValue([]);
      renderJobFindByIdExecMock.mockResolvedValue({
        trabajo_id: new Types.ObjectId(),
      });

      await expect(
        service.editarDestino(
          trabajoId.toString(),
          idValido(),
          {
            sub: usuarioId.toString(),
            email: 'a@b.com',
            rol: 'regular',
          },
          {},
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequestException when the destino is not in borrador', async () => {
      const trabajoId = new Types.ObjectId();
      const usuarioId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      destinoFindByIdExecMock.mockResolvedValue({
        id: 'destino-1',
        render_id: renderId,
        estado: 'publicado',
      });
      renderJobFindByIdExecMock.mockResolvedValue({ trabajo_id: trabajoId });

      await expect(
        service.editarDestino(
          trabajoId.toString(),
          idValido(),
          {
            sub: usuarioId.toString(),
            email: 'a@b.com',
            rol: 'regular',
          },
          { caption: 'nuevo' },
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws BadRequestException when setting tipo_publicacion reel on an imagen trabajo', async () => {
      const trabajoId = new Types.ObjectId();
      const usuarioId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
        tipo: 'imagen',
      });
      destinoFindByIdExecMock.mockResolvedValue({
        id: 'destino-1',
        render_id: renderId,
        estado: 'borrador',
      });
      renderJobFindByIdExecMock.mockResolvedValue({ trabajo_id: trabajoId });

      await expect(
        service.editarDestino(
          trabajoId.toString(),
          idValido(),
          {
            sub: usuarioId.toString(),
            email: 'a@b.com',
            rol: 'regular',
          },
          { tipo_publicacion: 'reel' },
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('applies only the fields present in the dto and saves', async () => {
      const trabajoId = new Types.ObjectId();
      const usuarioId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
        tipo: 'video',
      });
      const destinoDoc = {
        id: 'destino-1',
        render_id: renderId,
        estado: 'borrador',
        caption: 'viejo',
        hashtags: ['#viejo'],
        incluido: true,
        tipo_publicacion: 'post',
        save: jest.fn().mockResolvedValue(undefined),
      };
      destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
      renderJobFindByIdExecMock.mockResolvedValue({ trabajo_id: trabajoId });

      const resultado = await service.editarDestino(
        trabajoId.toString(),
        idValido(),
        {
          sub: usuarioId.toString(),
          email: 'a@b.com',
          rol: 'regular',
        },
        { tipo_publicacion: 'reel' },
      );

      expect(destinoDoc.tipo_publicacion).toBe('reel');
      expect(destinoDoc.caption).toBe('viejo');
      expect(destinoDoc.save).toHaveBeenCalled();
      expect(resultado).toBe(destinoDoc);
      expect(registrarUsosMock).not.toHaveBeenCalled();
    });

    it('calls registrarUsos with the new hashtags when the dto includes hashtags', async () => {
      const trabajoId = new Types.ObjectId();
      const usuarioId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
        tipo: 'video',
      });
      const destinoDoc = {
        id: 'destino-1',
        render_id: renderId,
        estado: 'borrador',
        caption: 'viejo',
        hashtags: ['#viejo'],
        incluido: true,
        tipo_publicacion: 'post',
        save: jest.fn().mockResolvedValue(undefined),
      };
      destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
      renderJobFindByIdExecMock.mockResolvedValue({ trabajo_id: trabajoId });

      await service.editarDestino(
        trabajoId.toString(),
        idValido(),
        {
          sub: usuarioId.toString(),
          email: 'a@b.com',
          rol: 'regular',
        },
        { hashtags: ['#Bolivia', '#LaPaz'] },
      );

      expect(registrarUsosMock).toHaveBeenCalledWith(['#Bolivia', '#LaPaz']);
    });
  });

  describe('aplicarCaptionMasivo', () => {
    it('applies the literal caption/hashtags to every borrador Destino when the IA has no variante for it', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      const paginaId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
        contexto: 'Contexto del trabajo',
      });
      renderJobFindExecMock.mockResolvedValue([{ _id: new Types.ObjectId() }]);
      const destino1 = {
        _id: new Types.ObjectId(),
        id: 'destino-1',
        pagina_id: paginaId,
        plataforma: 'facebook',
        caption: '',
        hashtags: [],
        save: jest.fn().mockResolvedValue(undefined),
      };
      const destino2 = {
        _id: new Types.ObjectId(),
        id: 'destino-2',
        pagina_id: paginaId,
        plataforma: 'instagram',
        caption: '',
        hashtags: [],
        save: jest.fn().mockResolvedValue(undefined),
      };
      destinoFindExecMock.mockResolvedValue([destino1, destino2]);
      paginaFindExecMock.mockResolvedValue([
        { _id: paginaId, nombre: 'Radar Illimani' },
      ]);
      generarVariacionesCaptionMock.mockResolvedValue({
        generados: [],
        faltantes: ['destino-1', 'destino-2'],
      });

      const resultado = await service.aplicarCaptionMasivo(
        trabajoId.toString(),
        {
          sub: usuarioId.toString(),
          email: 'a@b.com',
          rol: 'regular',
        },
        { caption: 'Nuevo texto', hashtags: ['#Bolivia'] },
      );

      expect(destinoModelMock.find).toHaveBeenCalledWith(
        expect.objectContaining({ estado: { $in: ['borrador', 'programado'] } }),
      );
      expect(destino1.caption).toBe('Nuevo texto');
      expect(destino1.hashtags).toEqual(['#Bolivia']);
      // Update condicionado al estado, nunca save() sobre lo leído.
      for (const d of [destino1, destino2]) {
        expect(destinoModelMock.updateOne).toHaveBeenCalledWith(
          { _id: d._id, estado: { $in: ['borrador', 'programado'] } },
          { $set: { caption: 'Nuevo texto', hashtags: ['#Bolivia'] } },
        );
        expect(d.save).not.toHaveBeenCalled();
      }
      expect(registrarUsosMock).toHaveBeenCalledTimes(2);
      expect(registrarUsosMock).toHaveBeenCalledWith(['#Bolivia']);
      expect(resultado).toEqual([destino1, destino2]);
    });

    it('applies the IA-generated variante as the caption for each destino when the IA covers all of them', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      const paginaId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
        contexto: 'Contexto del trabajo',
      });
      renderJobFindExecMock.mockResolvedValue([{ _id: new Types.ObjectId() }]);
      const destino1 = {
        _id: new Types.ObjectId(),
        id: 'destino-1',
        pagina_id: paginaId,
        plataforma: 'facebook',
        caption: '',
        hashtags: [],
        save: jest.fn().mockResolvedValue(undefined),
      };
      const destino2 = {
        _id: new Types.ObjectId(),
        id: 'destino-2',
        pagina_id: paginaId,
        plataforma: 'instagram',
        caption: '',
        hashtags: [],
        save: jest.fn().mockResolvedValue(undefined),
      };
      destinoFindExecMock.mockResolvedValue([destino1, destino2]);
      paginaFindExecMock.mockResolvedValue([
        { _id: paginaId, nombre: 'Radar Illimani' },
      ]);
      generarVariacionesCaptionMock.mockResolvedValue({
        generados: [
          { destinoId: 'destino-1', caption: 'Variante para Facebook' },
          { destinoId: 'destino-2', caption: 'Variante para Instagram' },
        ],
        faltantes: [],
      });

      await service.aplicarCaptionMasivo(
        trabajoId.toString(),
        { sub: usuarioId.toString(), email: 'a@b.com', rol: 'regular' },
        { caption: 'Nuevo texto', hashtags: ['#Bolivia'] },
      );

      expect(destino1.caption).toBe('Variante para Facebook');
      expect(destino2.caption).toBe('Variante para Instagram');
      expect(destinoModelMock.updateOne).toHaveBeenCalledWith(
        { _id: destino1._id, estado: { $in: ['borrador', 'programado'] } },
        { $set: { caption: 'Variante para Facebook', hashtags: ['#Bolivia'] } },
      );
      expect(destinoModelMock.updateOne).toHaveBeenCalledWith(
        { _id: destino2._id, estado: { $in: ['borrador', 'programado'] } },
        { $set: { caption: 'Variante para Instagram', hashtags: ['#Bolivia'] } },
      );
      // hashtags siempre literal, sin pasar por IA
      expect(destino1.hashtags).toEqual(['#Bolivia']);
      expect(destino2.hashtags).toEqual(['#Bolivia']);
    });

    it('falls back to the literal caption for every destino when the IA call fails entirely', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      const paginaId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
        contexto: 'Contexto del trabajo',
      });
      renderJobFindExecMock.mockResolvedValue([{ _id: new Types.ObjectId() }]);
      const destino1 = {
        _id: new Types.ObjectId(),
        id: 'destino-1',
        pagina_id: paginaId,
        plataforma: 'facebook',
        caption: '',
        hashtags: [],
        save: jest.fn().mockResolvedValue(undefined),
      };
      destinoFindExecMock.mockResolvedValue([destino1]);
      paginaFindExecMock.mockResolvedValue([
        { _id: paginaId, nombre: 'Radar Illimani' },
      ]);
      generarVariacionesCaptionMock.mockRejectedValue(new Error('OpenAI caído'));

      await service.aplicarCaptionMasivo(
        trabajoId.toString(),
        { sub: usuarioId.toString(), email: 'a@b.com', rol: 'regular' },
        { caption: 'Nuevo texto', hashtags: ['#Bolivia'] },
      );

      expect(destino1.caption).toBe('Nuevo texto');
      expect(destinoModelMock.updateOne).toHaveBeenCalledWith(
        { _id: destino1._id, estado: { $in: ['borrador', 'programado'] } },
        { $set: { caption: 'Nuevo texto', hashtags: ['#Bolivia'] } },
      );
    });

    it('does not call the IA when there are no borrador destinos', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
        contexto: 'Contexto del trabajo',
      });
      renderJobFindExecMock.mockResolvedValue([{ _id: new Types.ObjectId() }]);
      destinoFindExecMock.mockResolvedValue([]);

      const resultado = await service.aplicarCaptionMasivo(
        trabajoId.toString(),
        { sub: usuarioId.toString(), email: 'a@b.com', rol: 'regular' },
        { caption: 'Nuevo texto', hashtags: ['#Bolivia'] },
      );

      expect(generarVariacionesCaptionMock).not.toHaveBeenCalled();
      expect(resultado).toEqual([]);
    });

    it('applies the IA variante to the destino it covers and falls back to literal for the one it does not, in the same call', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      const paginaId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
        contexto: 'Contexto del trabajo',
      });
      renderJobFindExecMock.mockResolvedValue([{ _id: new Types.ObjectId() }]);
      const destino1 = {
        _id: new Types.ObjectId(),
        id: 'destino-1',
        pagina_id: paginaId,
        plataforma: 'facebook',
        caption: '',
        hashtags: [],
        save: jest.fn().mockResolvedValue(undefined),
      };
      const destino2 = {
        _id: new Types.ObjectId(),
        id: 'destino-2',
        pagina_id: paginaId,
        plataforma: 'instagram',
        caption: '',
        hashtags: [],
        save: jest.fn().mockResolvedValue(undefined),
      };
      destinoFindExecMock.mockResolvedValue([destino1, destino2]);
      paginaFindExecMock.mockResolvedValue([
        { _id: paginaId, nombre: 'Radar Illimani' },
      ]);
      generarVariacionesCaptionMock.mockResolvedValue({
        generados: [{ destinoId: 'destino-1', caption: 'Variante para Facebook' }],
        faltantes: ['destino-2'],
      });

      await service.aplicarCaptionMasivo(
        trabajoId.toString(),
        { sub: usuarioId.toString(), email: 'a@b.com', rol: 'regular' },
        { caption: 'Nuevo texto', hashtags: ['#Bolivia'] },
      );

      expect(destino1.caption).toBe('Variante para Facebook');
      expect(destino2.caption).toBe('Nuevo texto');
    });
  
    it('un destino que dejó de ser editable mientras se esperaba a la IA no se pisa ni se devuelve', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      const paginaId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
        contexto: 'Contexto del trabajo',
      });
      renderJobFindExecMock.mockResolvedValue([{ _id: new Types.ObjectId() }]);
      const liberado = {
        _id: new Types.ObjectId(),
        id: 'destino-1',
        pagina_id: paginaId,
        plataforma: 'facebook',
        caption: 'original',
        hashtags: [],
        save: jest.fn(),
      };
      const editable = {
        _id: new Types.ObjectId(),
        id: 'destino-2',
        pagina_id: paginaId,
        plataforma: 'instagram',
        caption: '',
        hashtags: [],
        save: jest.fn(),
      };
      destinoFindExecMock.mockResolvedValue([liberado, editable]);
      paginaFindExecMock.mockResolvedValue([{ _id: paginaId, nombre: 'Radar Illimani' }]);
      generarVariacionesCaptionMock.mockResolvedValue({ generados: [], faltantes: [] });
      // El liberador lo soltó entre la lectura y el update: no matchea.
      destinoUpdateOneExecMock
        .mockResolvedValueOnce({ matchedCount: 0 })
        .mockResolvedValueOnce({ matchedCount: 1 });

      const resultado = await service.aplicarCaptionMasivo(
        trabajoId.toString(),
        { sub: usuarioId.toString(), email: 'a@b.com', rol: 'regular' },
        { caption: 'Nuevo texto', hashtags: ['#Bolivia'] },
      );

      expect(resultado).toEqual([editable]);
      expect(liberado.caption).toBe('original');
      expect(liberado.save).not.toHaveBeenCalled();
      expect(registrarUsosMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('emitirCambio — programadoPara', () => {
    const trabajo = { id: 't1', usuario_id: new Types.ObjectId() } as any;
    const hora = new Date('2026-09-23T22:00:00Z');
    const destinoEn = (estado: string) =>
      ({
        id: 'd1',
        render_id: new Types.ObjectId(),
        pagina_id: new Types.ObjectId(),
        plataforma: 'facebook',
        estado,
        programado_para: hora,
      }) as any;

    it('lo manda mientras el destino está programado', () => {
      service.emitirCambio(destinoEn('programado'), trabajo);
      expect(emitirCambioPublicacionMock).toHaveBeenCalledWith(
        expect.objectContaining({ programadoPara: hora.toISOString() }),
      );
    });

    it('no manda la hora vieja que queda guardada tras liberar (p. ej. borrador tras reintentar)', () => {
      service.emitirCambio(destinoEn('borrador'), trabajo);
      expect(emitirCambioPublicacionMock.mock.calls[0][0].programadoPara).toBeUndefined();
    });
  });

  describe('publicarDestino', () => {
    it('throws BadRequestException when the destino is not borrador', async () => {
      const trabajoId = new Types.ObjectId();
      const usuarioId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      destinoFindByIdExecMock.mockResolvedValue({
        id: 'destino-1',
        render_id: renderId,
        estado: 'publicado',
        incluido: true,
      });
      renderJobFindByIdExecMock.mockResolvedValue({ trabajo_id: trabajoId });

      await expect(
        service.publicarDestino(trabajoId.toString(), idValido(), {
          sub: usuarioId.toString(),
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws BadRequestException when the destino is borrador but not incluido', async () => {
      const trabajoId = new Types.ObjectId();
      const usuarioId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      destinoFindByIdExecMock.mockResolvedValue({
        id: 'destino-1',
        render_id: renderId,
        estado: 'borrador',
        incluido: false,
      });
      renderJobFindByIdExecMock.mockResolvedValue({ trabajo_id: trabajoId });

      await expect(
        service.publicarDestino(trabajoId.toString(), idValido(), {
          sub: usuarioId.toString(),
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('moves a borrador+incluido destino to pendiente, enqueues it, and emits', async () => {
      const trabajoId = new Types.ObjectId();
      const usuarioId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        id: trabajoId.toString(),
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      const destinoDoc = {
        id: 'destino-1',
        render_id: renderId,
        pagina_id: new Types.ObjectId(),
        plataforma: 'facebook',
        estado: 'borrador',
        incluido: true,
        save: jest.fn().mockResolvedValue(undefined),
      };
      destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
      renderJobFindByIdExecMock.mockResolvedValue({ trabajo_id: trabajoId });

      const resultado = await service.publicarDestino(
        trabajoId.toString(),
        idValido(),
        {
          sub: usuarioId.toString(),
          email: 'a@b.com',
          rol: 'regular',
        },
      );

      expect(destinoDoc.estado).toBe('pendiente');
      expect(destinoDoc.save).toHaveBeenCalled();
      expect(enqueueMock).toHaveBeenCalledWith('destino-1', 0);
      expect(emitirCambioPublicacionMock).toHaveBeenCalledWith(
        expect.objectContaining({
          destinoId: 'destino-1',
          estado: 'pendiente',
        }),
      );
      expect(resultado).toBe(destinoDoc);
    });
  });

  describe('publicarRender', () => {
    it('throws NotFoundException when the render belongs to a different trabajo', async () => {
      const trabajoId = new Types.ObjectId();
      const usuarioId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      renderJobFindByIdExecMock.mockResolvedValue({
        trabajo_id: new Types.ObjectId(),
      });

      await expect(
        service.publicarRender(trabajoId.toString(), idValido(), {
          sub: usuarioId.toString(),
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws NotFoundException without querying the render when renderId is not a valid ObjectId', async () => {
      const trabajoId = new Types.ObjectId();
      const usuarioId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
      });

      await expect(
        service.publicarRender(trabajoId.toString(), 'undefined', {
          sub: usuarioId.toString(),
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(NotFoundException);
      expect(renderJobFindByIdExecMock).not.toHaveBeenCalled();
    });

    it('publishes both borrador+incluido destinos of that render, leaves others alone', async () => {
      const trabajoId = new Types.ObjectId();
      const usuarioId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        id: trabajoId.toString(),
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      renderJobFindByIdExecMock.mockResolvedValue({
        _id: renderId,
        trabajo_id: trabajoId,
      });
      const destinoFb = {
        id: 'destino-fb',
        render_id: renderId,
        pagina_id: new Types.ObjectId(),
        plataforma: 'facebook',
        estado: 'borrador',
        save: jest.fn().mockResolvedValue(undefined),
      };
      const destinoIg = {
        id: 'destino-ig',
        render_id: renderId,
        pagina_id: new Types.ObjectId(),
        plataforma: 'instagram',
        estado: 'borrador',
        save: jest.fn().mockResolvedValue(undefined),
      };
      destinoFindExecMock.mockResolvedValue([destinoFb, destinoIg]);

      const resultado = await service.publicarRender(
        trabajoId.toString(),
        renderId.toString(),
        {
          sub: usuarioId.toString(),
          email: 'a@b.com',
          rol: 'regular',
        },
      );

      expect(destinoModelMock.find).toHaveBeenCalledWith(
        expect.objectContaining({
          render_id: renderId,
          estado: { $in: ['borrador', 'programado'] },
          incluido: true,
        }),
      );
      expect(destinoFb.estado).toBe('pendiente');
      expect(destinoIg.estado).toBe('pendiente');
      expect(enqueueMock).toHaveBeenCalledWith('destino-fb', 0);
      expect(enqueueMock).toHaveBeenCalledWith('destino-ig', 0);
      expect(resultado).toEqual([destinoFb, destinoIg]);
    });
  });

  describe('publicarRender — bucle mixto borrador + programado', () => {
    it('publica el borrador y omite el programado que el liberador ya reclamó (sin encolarlo dos veces)', async () => {
      const trabajoId = new Types.ObjectId();
      const usuarioId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        id: trabajoId.toString(),
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      renderJobFindByIdExecMock.mockResolvedValue({ _id: renderId, trabajo_id: trabajoId });
      const programadoId = new Types.ObjectId();
      const programado = {
        _id: programadoId,
        id: programadoId.toString(),
        render_id: renderId,
        pagina_id: new Types.ObjectId(),
        plataforma: 'instagram',
        estado: 'programado',
        save: jest.fn(),
      };
      const borrador = {
        id: 'destino-borrador',
        render_id: renderId,
        pagina_id: new Types.ObjectId(),
        plataforma: 'facebook',
        estado: 'borrador',
        save: jest.fn().mockResolvedValue(undefined),
      };
      destinoFindExecMock.mockResolvedValue([programado, borrador]);
      // El reclamo atómico no matchea: el liberador lo soltó primero.
      destinoFindOneAndUpdateExecMock.mockResolvedValue(null);

      const resultado = await service.publicarRender(trabajoId.toString(), renderId.toString(), {
        sub: usuarioId.toString(),
        email: 'a@b.com',
        rol: 'regular',
      });

      expect(destinoModelMock.findOneAndUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ _id: programadoId, estado: 'programado' }),
        expect.anything(),
        expect.anything(),
      );
      expect(enqueueMock).toHaveBeenCalledTimes(1);
      expect(enqueueMock).toHaveBeenCalledWith('destino-borrador', 0);
      expect(programado.save).not.toHaveBeenCalled();
      expect(resultado).toEqual([borrador]);
    });
  });

  describe('reintentarDestino', () => {
    it('throws BadRequestException when the destino is not in error', async () => {
      const trabajoId = new Types.ObjectId();
      const usuarioId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      destinoFindByIdExecMock.mockResolvedValue({
        id: 'destino-1',
        render_id: renderId,
        estado: 'borrador',
      });
      renderJobFindByIdExecMock.mockResolvedValue({ trabajo_id: trabajoId });

      await expect(
        service.reintentarDestino(trabajoId.toString(), idValido(), {
          sub: usuarioId.toString(),
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('moves an error destino back to borrador without touching its fields, and emits', async () => {
      const trabajoId = new Types.ObjectId();
      const usuarioId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        id: trabajoId.toString(),
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      const destinoDoc = {
        id: 'destino-1',
        render_id: renderId,
        pagina_id: new Types.ObjectId(),
        plataforma: 'facebook',
        estado: 'error',
        error_message: 'algo falló',
        caption: 'sigue igual',
        save: jest.fn().mockResolvedValue(undefined),
      };
      destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
      renderJobFindByIdExecMock.mockResolvedValue({ trabajo_id: trabajoId });

      const resultado = await service.reintentarDestino(
        trabajoId.toString(),
        idValido(),
        {
          sub: usuarioId.toString(),
          email: 'a@b.com',
          rol: 'regular',
        },
      );

      expect(destinoDoc.estado).toBe('borrador');
      expect(destinoDoc.caption).toBe('sigue igual');
      expect(destinoDoc.save).toHaveBeenCalled();
      expect(emitirCambioPublicacionMock).toHaveBeenCalledWith(
        expect.objectContaining({ destinoId: 'destino-1', estado: 'borrador' }),
      );
      expect(resultado).toBe(destinoDoc);
    });
  });

  describe('listarDestinos', () => {
    it('throws ForbiddenException when a regular usuario requests a trabajo that is not theirs', async () => {
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: new Types.ObjectId(),
        usuario_id: new Types.ObjectId(),
      });

      await expect(
        service.listarDestinos(idValido(), {
          sub: 'usuario-1',
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('returns the destinos for the trabajo when the owner requests them', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      renderJobFindExecMock.mockResolvedValue([]);
      destinoFindExecMock.mockResolvedValue([{ id: 'destino-1' }]);

      const resultado = await service.listarDestinos(trabajoId.toString(), {
        sub: usuarioId.toString(),
        email: 'a@b.com',
        rol: 'regular',
      });

      expect(resultado).toEqual([{ id: 'destino-1' }]);
    });
  });

  describe('eliminarPublicacion', () => {
    it('throws BadRequestException when the destino is not publicado', async () => {
      const trabajoId = new Types.ObjectId();
      const usuarioId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      destinoFindByIdExecMock.mockResolvedValue({
        id: 'destino-1',
        render_id: renderId,
        estado: 'borrador',
      });
      renderJobFindByIdExecMock.mockResolvedValue({ trabajo_id: trabajoId });

      await expect(
        service.eliminarPublicacion(trabajoId.toString(), idValido(), {
          sub: usuarioId.toString(),
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('deletes the real post, then resets the destino to borrador (Facebook — Instagram deletion is a separate, unsupported case, see below)', async () => {
      const trabajoId = new Types.ObjectId();
      const usuarioId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      const paginaId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        id: trabajoId.toString(),
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      const destinoDoc = {
        id: 'destino-1',
        render_id: renderId,
        pagina_id: paginaId,
        plataforma: 'facebook',
        estado: 'publicado',
        external_post_id: 'fb-post-1',
        save: jest.fn().mockResolvedValue(undefined),
      };
      destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
      renderJobFindByIdExecMock.mockResolvedValue({ trabajo_id: trabajoId });
      paginaFindByIdExecMock.mockResolvedValue({
        _id: paginaId,
        fb_page_id: '1234567890',
      });
      obtenerTokenDePaginaMock.mockResolvedValue('page-token');
      eliminarPublicacionMock.mockResolvedValue(undefined);

      const resultado = await service.eliminarPublicacion(
        trabajoId.toString(),
        idValido(),
        {
          sub: usuarioId.toString(),
          email: 'a@b.com',
          rol: 'regular',
        },
      );

      expect(eliminarPublicacionMock).toHaveBeenCalledWith(
        'fb-post-1',
        'page-token',
      );
      expect(destinoDoc.estado).toBe('borrador');
      expect(destinoDoc.external_post_id).toBeUndefined();
      expect(destinoDoc.save).toHaveBeenCalled();
      expect(emitirCambioPublicacionMock).toHaveBeenCalledWith(
        expect.objectContaining({ destinoId: 'destino-1', estado: 'borrador' }),
      );
      expect(resultado).toBe(destinoDoc);
    });

    it('throws BadRequestException for Instagram without even attempting the Meta call, since Instagram never supports deleting published media via the Graph API', async () => {
      const trabajoId = new Types.ObjectId();
      const usuarioId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      destinoFindByIdExecMock.mockResolvedValue({
        id: 'destino-1',
        render_id: renderId,
        plataforma: 'instagram',
        estado: 'publicado',
        external_post_id: 'ig-post-1',
        save: jest.fn(),
      });
      renderJobFindByIdExecMock.mockResolvedValue({ trabajo_id: trabajoId });

      await expect(
        service.eliminarPublicacion(trabajoId.toString(), idValido(), {
          sub: usuarioId.toString(),
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(BadRequestException);

      expect(paginaFindByIdExecMock).not.toHaveBeenCalled();
      expect(obtenerTokenDePaginaMock).not.toHaveBeenCalled();
      expect(eliminarPublicacionMock).not.toHaveBeenCalled();
    });

    it('leaves the destino unchanged and throws BadGatewayException when Meta fails', async () => {
      const trabajoId = new Types.ObjectId();
      const usuarioId = new Types.ObjectId();
      const renderId = new Types.ObjectId();
      const paginaId = new Types.ObjectId();
      trabajoFindByIdExecMock.mockResolvedValue({
        id: trabajoId.toString(),
        _id: trabajoId,
        usuario_id: usuarioId,
      });
      const destinoDoc = {
        id: 'destino-1',
        render_id: renderId,
        pagina_id: paginaId,
        plataforma: 'facebook',
        estado: 'publicado',
        external_post_id: 'fb-post-1',
        save: jest.fn().mockResolvedValue(undefined),
      };
      destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
      renderJobFindByIdExecMock.mockResolvedValue({ trabajo_id: trabajoId });
      paginaFindByIdExecMock.mockResolvedValue({
        _id: paginaId,
        fb_page_id: '1234567890',
      });
      obtenerTokenDePaginaMock.mockResolvedValue('page-token');
      eliminarPublicacionMock.mockRejectedValue(
        new MetaGraphClientError('Token inválido', 400, 190),
      );

      await expect(
        service.eliminarPublicacion(trabajoId.toString(), idValido(), {
          sub: usuarioId.toString(),
          email: 'a@b.com',
          rol: 'regular',
        }),
      ).rejects.toThrow('Token inválido');
      expect(destinoDoc.estado).toBe('publicado');
      expect(destinoDoc.save).not.toHaveBeenCalled();
    });
  });

  describe('construirUrlPublica', () => {
    it('builds a URL with the public base, exp, and sig query params', () => {
      const url = service.construirUrlPublica('render-1');

      expect(url).toMatch(
        /^https:\/\/api\.example\.com\/renders\/render-1\/media-publico\?exp=\d+&sig=[0-9a-f]{64}$/,
      );
    });
  });

  describe('destinos programados', () => {
    const trabajoId = idValido();
    const destinoId = idValido();
    const usuario = { sub: 'u1', email: 'a@b.c', rol: 'admin' as const };

    function arrangeOwnership(destino: Record<string, unknown>) {
      const trabajo = { _id: new Types.ObjectId(trabajoId), id: trabajoId, usuario_id: new Types.ObjectId(), tipo: 'video' };
      trabajoFindByIdExecMock.mockResolvedValue(trabajo);
      destinoFindByIdExecMock.mockResolvedValue(destino);
      renderJobFindByIdExecMock.mockResolvedValue({ trabajo_id: trabajo._id });
      return trabajo;
    }

    it('editar caption de un destino programado está permitido', async () => {
      const destino = { id: destinoId, estado: 'programado', incluido: true, caption: '', hashtags: [], save: jest.fn() };
      arrangeOwnership(destino);

      await service.editarDestino(trabajoId, destinoId, usuario, { caption: 'nuevo' });

      expect(destino.caption).toBe('nuevo');
      expect(destino.save).toHaveBeenCalled();
    });

    it('excluir un destino programado se rechaza: hay que cancelar la programación', async () => {
      arrangeOwnership({ id: destinoId, estado: 'programado', incluido: true, save: jest.fn() });

      await expect(
        service.editarDestino(trabajoId, destinoId, usuario, { incluido: false }),
      ).rejects.toThrow(BadRequestException);
    });

    it('publicar ahora un programado lo reclama atómicamente y lo encola', async () => {
      const destino = { _id: new Types.ObjectId(destinoId), id: destinoId, estado: 'programado', incluido: true, render_id: new Types.ObjectId(), pagina_id: new Types.ObjectId() };
      arrangeOwnership(destino);
      destinoFindOneAndUpdateExecMock.mockResolvedValue({ ...destino, estado: 'pendiente' });

      await service.publicarDestino(trabajoId, destinoId, usuario);

      expect(destinoModelMock.findOneAndUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ estado: 'programado' }),
        expect.anything(),
        { new: true },
      );
      expect(enqueueMock).toHaveBeenCalledWith(destinoId);
    });

    it('publicar ahora un programado que el liberador ya soltó es un 409 y no encola dos veces', async () => {
      arrangeOwnership({ _id: new Types.ObjectId(destinoId), id: destinoId, estado: 'programado', incluido: true });
      destinoFindOneAndUpdateExecMock.mockResolvedValue(null);

      await expect(service.publicarDestino(trabajoId, destinoId, usuario)).rejects.toThrow(
        ConflictException,
      );
      expect(enqueueMock).not.toHaveBeenCalled();
    });
  });
});
