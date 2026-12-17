import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter } from 'node:events';
import archiver from 'archiver';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TrabajosController } from './trabajos.controller';
import { TrabajosService } from './trabajos.service';

jest.mock('archiver', () => jest.fn());

describe('TrabajosController', () => {
  let controller: TrabajosController;
  const crearMock = jest.fn();
  const crearDirectoMock = jest.fn();
  const crearDesdeUrlMock = jest.fn();
  const crearDirectoDesdeUrlMock = jest.fn();
  const listarPorUsuarioMock = jest.fn();
  const listarPublicacionesMock = jest.fn();
  const obtenerConRendersMock = jest.fn();
  const obtenerRendersParaDescargaMasivaMock = jest.fn();
  const configGetMock = jest.fn();

  beforeEach(async () => {
    crearMock.mockReset();
    crearDirectoMock.mockReset();
    crearDesdeUrlMock.mockReset();
    crearDirectoDesdeUrlMock.mockReset();
    listarPorUsuarioMock.mockReset();
    listarPublicacionesMock.mockReset();
    obtenerConRendersMock.mockReset();
    obtenerRendersParaDescargaMasivaMock.mockReset();
    configGetMock.mockReset().mockReturnValue('/render-service-root');
    (archiver as unknown as jest.Mock).mockReset();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [TrabajosController],
      providers: [
        {
          provide: TrabajosService,
          useValue: {
            crear: crearMock,
            crearDirecto: crearDirectoMock,
            crearDesdeUrl: crearDesdeUrlMock,
            crearDirectoDesdeUrl: crearDirectoDesdeUrlMock,
            listarPorUsuario: listarPorUsuarioMock,
            listarPublicaciones: listarPublicacionesMock,
            obtenerConRenders: obtenerConRendersMock,
            obtenerRendersParaDescargaMasiva:
              obtenerRendersParaDescargaMasivaMock,
          },
        },
        { provide: ConfigService, useValue: { get: configGetMock } },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<TrabajosController>(TrabajosController);
  });

  it('classifies a video file by extension and delegates to TrabajosService.crear', async () => {
    crearMock.mockResolvedValue({ id: 'trabajo-1' });
    const archivo = {
      originalname: 'clip.mp4',
      filename: 'generated-name.mp4',
    } as Express.Multer.File;

    const result = await controller.crear(
      archivo,
      { contexto: 'Titular', paginasIds: ['pagina-1', 'pagina-2'] },
      { user: { sub: 'usuario-1', email: 'a@b.com', rol: 'regular' } },
    );

    expect(result).toEqual({ id: 'trabajo-1' });
    expect(crearMock).toHaveBeenCalledWith({
      usuarioId: 'usuario-1',
      inputPath: expect.stringContaining('generated-name.mp4'),
      tipo: 'video',
      contexto: 'Titular',
      paginasIds: ['pagina-1', 'pagina-2'],
    });
  });

  it('passes modoRender through to TrabajosService.crear when provided', async () => {
    crearMock.mockResolvedValue({ id: 'trabajo-1' });
    const archivo = {
      originalname: 'clip.mp4',
      filename: 'generated-name.mp4',
    } as Express.Multer.File;

    await controller.crear(
      archivo,
      {
        contexto: 'Titular',
        paginasIds: ['pagina-1'],
        modoRender: 'ventana',
      },
      { user: { sub: 'usuario-1', email: 'a@b.com', rol: 'regular' } },
    );

    expect(crearMock).toHaveBeenCalledWith(
      expect.objectContaining({ modoRender: 'ventana' }),
    );
  });

  it('classifies an image file by extension', async () => {
    crearMock.mockResolvedValue({ id: 'trabajo-2' });
    const archivo = {
      originalname: 'foto.jpg',
      filename: 'generated-name.jpg',
    } as Express.Multer.File;

    await controller.crear(
      archivo,
      { contexto: 'Titular', paginasIds: ['pagina-1'] },
      { user: { sub: 'usuario-1', email: 'a@b.com', rol: 'regular' } },
    );

    expect(crearMock).toHaveBeenCalledWith(
      expect.objectContaining({ tipo: 'imagen' }),
    );
  });

  describe('crearDirecto', () => {
    it('classifies a video file and delegates to TrabajosService.crearDirecto', async () => {
      crearDirectoMock.mockResolvedValue({ id: 'trabajo-1', modo: 'directo' });
      const archivo = {
        originalname: 'clip.mp4',
        filename: 'generated-name.mp4',
      } as Express.Multer.File;

      const result = await controller.crearDirecto(
        archivo,
        {
          paginasIds: ['pagina-1', 'pagina-2'],
          captionCompartido: 'caption compartido',
          hashtagsCompartidos: ['#a'],
          overridesPorPagina: { 'pagina-2': { caption: 'propio' } },
        },
        { user: { sub: 'usuario-1', email: 'a@b.com', rol: 'regular' } },
      );

      expect(result).toEqual({ id: 'trabajo-1', modo: 'directo' });
      expect(crearDirectoMock).toHaveBeenCalledWith({
        usuarioId: 'usuario-1',
        inputPath: expect.stringContaining('generated-name.mp4'),
        tipo: 'video',
        paginasIds: ['pagina-1', 'pagina-2'],
        captionCompartido: 'caption compartido',
        hashtagsCompartidos: ['#a'],
        overridesPorPagina: { 'pagina-2': { caption: 'propio' } },
      });
    });

    it('con programar_inicio/fin pasa la ventana como fechas', async () => {
      crearDirectoMock.mockResolvedValue({ id: 'trabajo-1' });

      await controller.crearDirecto(
        { originalname: 'clip.mp4', filename: 'x.mp4' } as Express.Multer.File,
        {
          paginasIds: ['pagina-1'],
          captionCompartido: 'c',
          hashtagsCompartidos: ['#a'],
          programar_inicio: '2026-10-01T18:00:00-04:00',
          programar_fin: '2026-10-01T21:00:00-04:00',
        },
        { user: { sub: 'usuario-1' } } as any,
      );

      expect(crearDirectoMock).toHaveBeenCalledWith(
        expect.objectContaining({
          ventana: {
            inicio: new Date('2026-10-01T22:00:00Z'),
            fin: new Date('2026-10-02T01:00:00Z'),
          },
        }),
      );
    });

    it('con un solo campo de programación es un 400 y no llama al service', async () => {
      await expect(
        controller.crearDirecto(
          { originalname: 'clip.mp4', filename: 'x.mp4' } as Express.Multer.File,
          {
            paginasIds: ['pagina-1'],
            captionCompartido: 'c',
            hashtagsCompartidos: ['#a'],
            programar_inicio: '2026-10-01T18:00:00-04:00',
          },
          { user: { sub: 'usuario-1' } } as any,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(crearDirectoMock).not.toHaveBeenCalled();
    });

    it('defaults overridesPorPagina to {} when not provided', async () => {
      crearDirectoMock.mockResolvedValue({ id: 'trabajo-1' });
      const archivo = {
        originalname: 'foto.jpg',
        filename: 'generated-name.jpg',
      } as Express.Multer.File;

      await controller.crearDirecto(
        archivo,
        {
          paginasIds: ['pagina-1'],
          captionCompartido: 'caption',
          hashtagsCompartidos: ['#a'],
        },
        { user: { sub: 'usuario-1', email: 'a@b.com', rol: 'regular' } },
      );

      expect(crearDirectoMock).toHaveBeenCalledWith(
        expect.objectContaining({ tipo: 'imagen', overridesPorPagina: {} }),
      );
    });

    it('throws BadRequestException when archivo is undefined', async () => {
      await expect(
        controller.crearDirecto(
          undefined as unknown as Express.Multer.File,
          {
            paginasIds: ['pagina-1'],
            captionCompartido: 'caption',
            hashtagsCompartidos: ['#a'],
          },
          { user: { sub: 'usuario-1', email: 'a@b.com', rol: 'regular' } },
        ),
      ).rejects.toThrow(BadRequestException);

      expect(crearDirectoMock).not.toHaveBeenCalled();
    });
  });

  it('delegates GET / to TrabajosService.listarPorUsuario with the current usuario', async () => {
    const usuario = {
      sub: 'usuario-1',
      email: 'a@b.com',
      rol: 'regular' as const,
    };
    listarPorUsuarioMock.mockResolvedValue([{ id: 'trabajo-1' }]);

    const result = await controller.listar({ user: usuario });

    expect(result).toEqual([{ id: 'trabajo-1' }]);
    expect(listarPorUsuarioMock).toHaveBeenCalledWith(usuario, {});
  });

  it('passes page/limit parsed from the query to listarPorUsuario', async () => {
    const usuario = {
      sub: 'usuario-1',
      email: 'a@b.com',
      rol: 'regular' as const,
    };
    listarPorUsuarioMock.mockResolvedValue({ items: [], total: 0, page: 2, limit: 15 });

    await controller.listar({ user: usuario }, '2', '15');

    expect(listarPorUsuarioMock).toHaveBeenCalledWith(usuario, {
      page: 2,
      limit: 15,
    });
  });

  it('delegates GET /trabajos/publicaciones to TrabajosService.listarPublicaciones with the current usuario', async () => {
    const usuario = {
      sub: 'usuario-1',
      email: 'a@b.com',
      rol: 'regular' as const,
    };
    listarPublicacionesMock.mockResolvedValue([
      { trabajo_id: 'trabajo-1', destinos_resumen: { total: 1 } },
    ]);

    const result = await controller.listarPublicaciones({ user: usuario });

    expect(result).toEqual([
      { trabajo_id: 'trabajo-1', destinos_resumen: { total: 1 } },
    ]);
    expect(listarPublicacionesMock).toHaveBeenCalledWith(usuario, {});
  });

  it('throws BadRequestException when archivo is undefined (rejected by the fileFilter)', async () => {
    await expect(
      controller.crear(
        undefined as unknown as Express.Multer.File,
        { contexto: 'Titular', paginasIds: ['pagina-1'] },
        { user: { sub: 'usuario-1', email: 'a@b.com', rol: 'regular' } },
      ),
    ).rejects.toThrow(BadRequestException);

    expect(crearMock).not.toHaveBeenCalled();
  });

  it('delegates GET /:id to TrabajosService.obtenerConRenders', async () => {
    const usuario = {
      sub: 'usuario-1',
      email: 'a@b.com',
      rol: 'regular' as const,
    };
    obtenerConRendersMock.mockResolvedValue({
      trabajo: { id: 'trabajo-1' },
      renders: [],
    });

    const result = await controller.obtener('trabajo-1', { user: usuario });

    expect(result).toEqual({ trabajo: { id: 'trabajo-1' }, renders: [] });
    expect(obtenerConRendersMock).toHaveBeenCalledWith('trabajo-1', usuario);
  });

  describe('crearDesdeUrl (POST /trabajos/desde-url)', () => {
    it('delega en trabajosService.crearDesdeUrl con el usuario del JWT', async () => {
      const dto = {
        url: 'https://www.tiktok.com/@u/video/1',
        contexto: 'noticia',
        paginasIds: ['p1'],
      };
      crearDesdeUrlMock.mockResolvedValue({ id: 't1' });

      const res = await controller.crearDesdeUrl(dto as never, {
        user: { sub: 'u1', email: 'a@b.com', rol: 'regular' },
      });

      expect(crearDesdeUrlMock).toHaveBeenCalledWith(
        expect.objectContaining({
          usuarioId: 'u1',
          url: dto.url,
          contexto: 'noticia',
        }),
      );
      expect(res).toEqual({ id: 't1' });
    });
  });

  describe('crearDirectoDesdeUrl (POST /trabajos/directo/desde-url)', () => {
    it('delega en trabajosService.crearDirectoDesdeUrl', async () => {
      const dto = {
        url: 'https://fb.watch/abc/',
        paginasIds: ['p1'],
        captionCompartido: 'hola',
        hashtagsCompartidos: ['#a'],
      };
      crearDirectoDesdeUrlMock.mockResolvedValue({ id: 't2' });

      const res = await controller.crearDirectoDesdeUrl(dto as never, {
        user: { sub: 'u1', email: 'a@b.com', rol: 'regular' },
      });

      expect(crearDirectoDesdeUrlMock).toHaveBeenCalledWith(
        expect.objectContaining({ usuarioId: 'u1', captionCompartido: 'hola' }),
      );
      expect(res).toEqual({ id: 't2' });
    });

    it('con programar_inicio/fin pasa la ventana como fechas', async () => {
      crearDirectoDesdeUrlMock.mockResolvedValue({ id: 't2' });

      await controller.crearDirectoDesdeUrl(
        {
          url: 'https://fb.watch/abc/',
          paginasIds: ['p1'],
          captionCompartido: 'hola',
          hashtagsCompartidos: ['#a'],
          programar_inicio: '2026-10-01T22:00:00Z',
          programar_fin: '2026-10-02T01:00:00Z',
        } as never,
        { user: { sub: 'u1', email: 'a@b.com', rol: 'regular' } },
      );

      expect(crearDirectoDesdeUrlMock).toHaveBeenCalledWith(
        expect.objectContaining({
          ventana: {
            inicio: new Date('2026-10-01T22:00:00Z'),
            fin: new Date('2026-10-02T01:00:00Z'),
          },
        }),
      );
    });
  });

  describe('descargarTodos', () => {
    const usuario = { sub: 'usuario-1', email: 'a@b.com', rol: 'regular' as const };

    function fakeResponse() {
      return {
        setHeader: jest.fn(),
        status: jest.fn(() => ({ end: jest.fn() })),
        headersSent: false,
        end: jest.fn(),
      } as unknown as import('express').Response;
    }

    function fakeArchiveInstance() {
      const archive = new EventEmitter() as unknown as ReturnType<
        typeof archiver
      >;
      (archive as unknown as { pipe: jest.Mock }).pipe = jest.fn();
      (archive as unknown as { file: jest.Mock }).file = jest.fn();
      (archive as unknown as { finalize: jest.Mock }).finalize = jest
        .fn()
        .mockResolvedValue(undefined);
      return archive;
    }

    it('sets zip headers, streams every available render into the archive, and finalizes', async () => {
      const archiveInstance = fakeArchiveInstance();
      (archiver as unknown as jest.Mock).mockReturnValue(archiveInstance);
      obtenerRendersParaDescargaMasivaMock.mockResolvedValue({
        trabajo: { contexto: 'Ronaldo se despide del Mundial!' },
        archivos: [
          {
            pagina: { nombre: 'Radar Illimani' },
            renderJob: { output_path: 'rendered/1-pagina.mp4' },
          },
          {
            pagina: { nombre: 'Alteño Alerta' },
            renderJob: { output_path: 'rendered/2-pagina.png' },
          },
        ],
      });
      const res = fakeResponse();

      await controller.descargarTodos('trabajo-1', { user: usuario }, res);

      expect(res.setHeader).toHaveBeenCalledWith(
        'Content-Type',
        'application/zip',
      );
      expect(res.setHeader).toHaveBeenCalledWith(
        'Content-Disposition',
        'attachment; filename="ronaldo-se-despide-del-mundial.zip"',
      );
      expect(
        (archiveInstance as unknown as { file: jest.Mock }).file,
      ).toHaveBeenCalledWith(expect.stringContaining('1-pagina.mp4'), {
        name: 'radar-illimani.mp4',
      });
      expect(
        (archiveInstance as unknown as { file: jest.Mock }).file,
      ).toHaveBeenCalledWith(expect.stringContaining('2-pagina.png'), {
        name: 'alteno-alerta.png',
      });
      expect(
        (archiveInstance as unknown as { finalize: jest.Mock }).finalize,
      ).toHaveBeenCalled();
    });

    it('propagates NotFoundException from the service without instantiating the archiver', async () => {
      obtenerRendersParaDescargaMasivaMock.mockRejectedValue(
        new NotFoundException(
          'No hay renders disponibles para descargar en este trabajo.',
        ),
      );
      const res = fakeResponse();

      await expect(
        controller.descargarTodos('trabajo-2', { user: usuario }, res),
      ).rejects.toThrow(NotFoundException);
      expect(archiver).not.toHaveBeenCalled();
    });
  });
});
