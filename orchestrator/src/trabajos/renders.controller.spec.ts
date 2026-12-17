import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { NotFoundException } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import * as childProcess from 'node:child_process';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RendersController } from './renders.controller';
import { TrabajosService } from './trabajos.service';

jest.mock('node:fs', () => ({
  createReadStream: jest.fn(),
  existsSync: jest.fn(),
}));
jest.mock('node:fs/promises', () => ({
  rename: jest.fn(),
  rm: jest.fn(),
}));
jest.mock('node:child_process', () => ({
  spawn: jest.fn(),
}));

describe('RendersController', () => {
  let controller: RendersController;
  const decidirRenderMock = jest.fn();
  const obtenerRenderParaPreviewMock = jest.fn();
  const obtenerRenderParaDescargaMock = jest.fn();
  const configGetMock = jest.fn();

  beforeEach(async () => {
    decidirRenderMock.mockReset();
    obtenerRenderParaPreviewMock.mockReset();
    obtenerRenderParaDescargaMock.mockReset();
    configGetMock.mockReset().mockReturnValue('/render-service-root');
    (fs.createReadStream as jest.Mock).mockReset();
    (fs.existsSync as jest.Mock).mockReset().mockReturnValue(false);
    (fsPromises.rename as jest.Mock).mockReset().mockResolvedValue(undefined);
    (fsPromises.rm as jest.Mock).mockReset().mockResolvedValue(undefined);
    (childProcess.spawn as jest.Mock).mockReset();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [RendersController],
      providers: [
        {
          provide: TrabajosService,
          useValue: {
            decidirRender: decidirRenderMock,
            obtenerRenderParaPreview: obtenerRenderParaPreviewMock,
            obtenerRenderParaDescarga: obtenerRenderParaDescargaMock,
          },
        },
        { provide: ConfigService, useValue: { get: configGetMock } },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<RendersController>(RendersController);
  });

  it('delegates to TrabajosService.decidirRender with the render id, usuario, and estado', async () => {
    decidirRenderMock.mockResolvedValue({ id: 'render-1', estado: 'aceptado' });
    const usuario = {
      sub: 'usuario-1',
      email: 'a@b.com',
      rol: 'regular' as const,
    };

    const result = await controller.decidir(
      'render-1',
      { estado: 'aceptado' },
      { user: usuario },
    );

    expect(result).toEqual({ id: 'render-1', estado: 'aceptado' });
    expect(decidirRenderMock).toHaveBeenCalledWith(
      'render-1',
      usuario,
      'aceptado',
    );
  });

  describe('preview', () => {
    const usuario = {
      sub: 'usuario-1',
      email: 'a@b.com',
      rol: 'regular' as const,
    };

    function fakeResponse() {
      return {
        setHeader: jest.fn(),
        headersSent: false,
        writableEnded: false,
        status: jest.fn(),
        json: jest.fn(),
        end: jest.fn(),
      } as unknown as import('express').Response;
    }

    function fakeStream() {
      const stream = new EventEmitter() as unknown as fs.ReadStream;
      (stream as unknown as { pipe: jest.Mock }).pipe = jest.fn();
      return stream;
    }

    function fakeFfmpegProcess() {
      const proc = new EventEmitter() as unknown as childProcess.ChildProcess;
      const stdout = new EventEmitter() as unknown as NodeJS.ReadableStream;
      (stdout as unknown as { pipe: jest.Mock }).pipe = jest.fn();
      const stderr = new EventEmitter();
      (proc as unknown as { stdout: unknown }).stdout = stdout;
      (proc as unknown as { stderr: unknown }).stderr = stderr;
      return { proc, stdout, stderr };
    }

    it('resolves the absolute path by joining RENDER_SERVICE_ROOT with the stored output_path, and streams it as inline video/mp4', async () => {
      obtenerRenderParaPreviewMock.mockResolvedValue({
        id: 'render-1',
        output_path: 'rendered/1-pagina.mp4',
      });
      const stream = fakeStream();
      (fs.createReadStream as jest.Mock).mockReturnValue(stream);
      const res = fakeResponse();

      await controller.preview('render-1', undefined, { user: usuario, headers: {} }, res);

      expect(configGetMock).toHaveBeenCalledWith('RENDER_SERVICE_ROOT');
      expect(fs.createReadStream).toHaveBeenCalledWith(
        '/render-service-root/rendered/1-pagina.mp4',
      );
      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'video/mp4');
      expect(res.setHeader).toHaveBeenCalledWith(
        'Content-Disposition',
        'inline',
      );
      expect(res.setHeader).not.toHaveBeenCalledWith(
        'Cache-Control',
        expect.anything(),
      );
      expect(
        (stream as unknown as { pipe: jest.Mock }).pipe,
      ).toHaveBeenCalledWith(res);
    });

    it('maps a .png output_path to image/png', async () => {
      obtenerRenderParaPreviewMock.mockResolvedValue({
        id: 'render-2',
        output_path: 'rendered/2-pagina.png',
      });
      const stream = fakeStream();
      (fs.createReadStream as jest.Mock).mockReturnValue(stream);
      const res = fakeResponse();

      await controller.preview('render-2', undefined, { user: usuario, headers: {} }, res);

      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'image/png');
    });

    it('propagates NotFoundException from the service (render missing, forbidden, or not-yet-generated)', async () => {
      obtenerRenderParaPreviewMock.mockRejectedValue(
        new NotFoundException(
          'El render todavía no tiene un archivo generado.',
        ),
      );
      const res = fakeResponse();

      await expect(
        controller.preview('render-3', undefined, { user: usuario, headers: {} }, res),
      ).rejects.toThrow(NotFoundException);
      expect(fs.createReadStream).not.toHaveBeenCalled();
    });

    it('responds 404 when the file stream errors out (e.g. file missing on disk despite output_path set)', async () => {
      obtenerRenderParaPreviewMock.mockResolvedValue({
        id: 'render-4',
        output_path: 'rendered/4-pagina.mp4',
      });
      const stream = fakeStream();
      (fs.createReadStream as jest.Mock).mockReturnValue(stream);
      const res = fakeResponse();

      await controller.preview('render-4', undefined, { user: usuario, headers: {} }, res);
      stream.emit('error', new Error('ENOENT'));

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalled();
      // El Content-Type/Cache-Control del video ya seteados antes del
      // stream (video/mp4, sin cache) no deben quedar mintiendo en la
      // respuesta de error.
      expect(res.setHeader).toHaveBeenCalledWith(
        'Content-Type',
        'application/json',
      );
      expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    });

    describe('thumbnail=true', () => {
      const CACHE_CONTROL_ESPERADO = 'private, max-age=86400, immutable';

      // Deja correr las microtareas para que preview() llegue hasta el spawn
      // antes de emitir eventos del proceso fake — con el flujo async nuevo,
      // await-ear preview() directo deadlockea (espera el close que el test
      // todavía no emitió).
      function tick() {
        return new Promise((r) => setImmediate(r));
      }

      it('serves the file directly (with Cache-Control + ETag) when the render is an image, since it is already lightweight', async () => {
        obtenerRenderParaPreviewMock.mockResolvedValue({
          id: 'render-5',
          output_path: 'rendered/5-pagina.png',
        });
        const stream = fakeStream();
        (fs.createReadStream as jest.Mock).mockReturnValue(stream);
        const res = fakeResponse();

        await controller.preview('render-5', 'true', { user: usuario, headers: {} }, res);

        expect(childProcess.spawn).not.toHaveBeenCalled();
        expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'image/png');
        expect(res.setHeader).toHaveBeenCalledWith(
          'Cache-Control',
          CACHE_CONTROL_ESPERADO,
        );
        expect(res.setHeader).toHaveBeenCalledWith('ETag', '"thumb-render-5"');
      });

      it('responds 304 without touching disk when If-None-Match matches the ETag', async () => {
        obtenerRenderParaPreviewMock.mockResolvedValue({
          id: 'render-6',
          output_path: 'rendered/6-pagina.mp4',
        });
        const res = fakeResponse();

        await controller.preview(
          'render-6',
          'true',
          { user: usuario, headers: { 'if-none-match': '"thumb-render-6"' } },
          res,
        );

        expect(res.status).toHaveBeenCalledWith(304);
        expect(childProcess.spawn).not.toHaveBeenCalled();
        expect(fs.createReadStream).not.toHaveBeenCalled();
        expect(res.setHeader).toHaveBeenCalledWith(
          'Cache-Control',
          CACHE_CONTROL_ESPERADO,
        );
      });

      it('streams the cached thumbnail from disk without spawning ffmpeg when it already exists', async () => {
        obtenerRenderParaPreviewMock.mockResolvedValue({
          id: 'render-6',
          output_path: 'rendered/6-pagina.mp4',
        });
        (fs.existsSync as jest.Mock).mockReturnValue(true);
        const stream = fakeStream();
        (fs.createReadStream as jest.Mock).mockReturnValue(stream);
        const res = fakeResponse();

        await controller.preview('render-6', 'true', { user: usuario, headers: {} }, res);

        expect(childProcess.spawn).not.toHaveBeenCalled();
        expect(fs.createReadStream).toHaveBeenCalledWith(
          '/render-service-root/rendered/6-pagina.mp4.thumb.jpg',
        );
        expect(res.setHeader).toHaveBeenCalledWith(
          'Content-Type',
          'image/jpeg',
        );
        expect(res.setHeader).toHaveBeenCalledWith(
          'Cache-Control',
          CACHE_CONTROL_ESPERADO,
        );
      });

      it('generates the thumbnail with ffmpeg to a tmp file, renames it, and streams it on first request', async () => {
        obtenerRenderParaPreviewMock.mockResolvedValue({
          id: 'render-6',
          output_path: 'rendered/6-pagina.mp4',
        });
        const { proc } = fakeFfmpegProcess();
        (childProcess.spawn as jest.Mock).mockReturnValue(proc);
        const stream = fakeStream();
        (fs.createReadStream as jest.Mock).mockReturnValue(stream);
        const res = fakeResponse();

        const promesa = controller.preview(
          'render-6',
          'true',
          { user: usuario, headers: {} },
          res,
        );
        await tick();
        proc.emit('close', 0);
        await promesa;

        const [comando, args] = (childProcess.spawn as jest.Mock).mock
          .calls[0] as [string, string[]];
        expect(comando).toBe('ffmpeg');
        expect(args).toEqual(
          expect.arrayContaining([
            '-i',
            '/render-service-root/rendered/6-pagina.mp4',
            '-vframes',
            '-f',
            'image2',
          ]),
        );
        expect(args[args.length - 1]).toMatch(/\.thumb\.jpg\.tmp-/);
        expect(fsPromises.rename).toHaveBeenCalledWith(
          expect.stringMatching(/\.thumb\.jpg\.tmp-/),
          '/render-service-root/rendered/6-pagina.mp4.thumb.jpg',
        );
        expect(fs.createReadStream).toHaveBeenCalledWith(
          '/render-service-root/rendered/6-pagina.mp4.thumb.jpg',
        );
        expect(res.setHeader).toHaveBeenCalledWith(
          'Content-Type',
          'image/jpeg',
        );
        expect(res.setHeader).toHaveBeenCalledWith(
          'Cache-Control',
          CACHE_CONTROL_ESPERADO,
        );
      });

      it('responds 500 with a clear message when ffmpeg exits non-zero (e.g. corrupt video)', async () => {
        obtenerRenderParaPreviewMock.mockResolvedValue({
          id: 'render-7',
          output_path: 'rendered/7-pagina.mp4',
        });
        const { proc, stderr } = fakeFfmpegProcess();
        (childProcess.spawn as jest.Mock).mockReturnValue(proc);
        const res = fakeResponse();

        const promesa = controller.preview(
          'render-7',
          'true',
          { user: usuario, headers: {} },
          res,
        );
        await tick();
        stderr.emit(
          'data',
          Buffer.from('Invalid data found when processing input'),
        );
        proc.emit('close', 1);
        await promesa;

        expect(res.status).toHaveBeenCalledWith(500);
        expect(res.json).toHaveBeenCalledWith(
          expect.objectContaining({
            message: expect.stringContaining(
              'Invalid data found when processing input',
            ),
          }),
        );
        // Pisa el Content-Type/Cache-Control del caso feliz (image/jpeg,
        // cacheable 24h) — si no, Express no sobreescribe un Content-Type
        // ya seteado y el error viaja mentindo ser un thumbnail cacheable,
        // el browser lo guarda como si fuera válido (bug real).
        expect(res.setHeader).toHaveBeenCalledWith(
          'Content-Type',
          'application/json',
        );
        expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
        expect(fsPromises.rm).toHaveBeenCalled();
      });

      it('responds 500 when ffmpeg itself fails to spawn', async () => {
        obtenerRenderParaPreviewMock.mockResolvedValue({
          id: 'render-8',
          output_path: 'rendered/8-pagina.mp4',
        });
        const { proc } = fakeFfmpegProcess();
        (childProcess.spawn as jest.Mock).mockReturnValue(proc);
        const res = fakeResponse();

        const promesa = controller.preview(
          'render-8',
          'true',
          { user: usuario, headers: {} },
          res,
        );
        await tick();
        proc.emit('error', new Error('ENOENT: ffmpeg not found'));
        await promesa;

        expect(res.status).toHaveBeenCalledWith(500);
        expect(res.json).toHaveBeenCalledWith(
          expect.objectContaining({
            message: expect.stringContaining('ENOENT: ffmpeg not found'),
          }),
        );
        expect(res.setHeader).toHaveBeenCalledWith(
          'Content-Type',
          'application/json',
        );
        expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
      });
    });
  });

  describe('descargar', () => {
    const usuario = {
      sub: 'usuario-1',
      email: 'a@b.com',
      rol: 'regular' as const,
    };

    function fakeResponse() {
      return {
        setHeader: jest.fn(),
        headersSent: false,
        writableEnded: false,
        status: jest.fn(),
        json: jest.fn(),
        end: jest.fn(),
      } as unknown as import('express').Response;
    }

    function fakeStream() {
      const stream = new EventEmitter() as unknown as fs.ReadStream;
      (stream as unknown as { pipe: jest.Mock }).pipe = jest.fn();
      return stream;
    }

    it('sets Content-Disposition to attachment with a slugified filename from página + descripción', async () => {
      obtenerRenderParaDescargaMock.mockResolvedValue({
        renderJob: { id: 'render-1', output_path: 'rendered/1-pagina.mp4' },
        trabajo: { contexto: 'Ronaldo se despide del Mundial!' },
        pagina: { nombre: 'Radar Illimani' },
      });
      const stream = fakeStream();
      (fs.createReadStream as jest.Mock).mockReturnValue(stream);
      const res = fakeResponse();

      await controller.descargar('render-1', { user: usuario }, res);

      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'video/mp4');
      expect(res.setHeader).toHaveBeenCalledWith(
        'Content-Disposition',
        'attachment; filename="radar-illimani-ronaldo-se-despide-del-mundial.mp4"',
      );
    });

    it('propagates NotFoundException from the service (render missing, forbidden, or not-yet-generated)', async () => {
      obtenerRenderParaDescargaMock.mockRejectedValue(
        new NotFoundException(
          'El render todavía no tiene un archivo generado.',
        ),
      );
      const res = fakeResponse();

      await expect(
        controller.descargar('render-2', { user: usuario }, res),
      ).rejects.toThrow(NotFoundException);
      expect(fs.createReadStream).not.toHaveBeenCalled();
    });

    it('responds 404 when the file stream errors out', async () => {
      obtenerRenderParaDescargaMock.mockResolvedValue({
        renderJob: { id: 'render-3', output_path: 'rendered/3-pagina.mp4' },
        trabajo: { contexto: 'prueba' },
        pagina: { nombre: 'Alteño Alerta' },
      });
      const stream = fakeStream();
      (fs.createReadStream as jest.Mock).mockReturnValue(stream);
      const res = fakeResponse();

      await controller.descargar('render-3', { user: usuario }, res);
      stream.emit('error', new Error('ENOENT'));

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalled();
      expect(res.setHeader).toHaveBeenCalledWith(
        'Content-Type',
        'application/json',
      );
      expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    });
  });
});
