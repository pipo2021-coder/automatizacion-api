import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, HttpException } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PERMISOS_KEY } from '../auth/permisos.decorator';
import { PermisosGuard } from '../auth/permisos.guard';
import {
  LineaGraficaClient,
  LineaGraficaClientError,
} from './linea-grafica-client';
import { LineaGraficaController } from './linea-grafica.controller';

describe('LineaGraficaController', () => {
  let controller: LineaGraficaController;
  const subirMock = jest.fn();

  beforeEach(async () => {
    subirMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [LineaGraficaController],
      providers: [
        { provide: LineaGraficaClient, useValue: { subir: subirMock } },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(PermisosGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<LineaGraficaController>(LineaGraficaController);
  });

  function fakeFile(): Express.Multer.File {
    return {
      originalname: 'linea-grafica.zip',
      buffer: Buffer.from('zip-bytes'),
    } as Express.Multer.File;
  }

  // El `.zip` pasó de admin-only al permiso `render` el 2026-09-02: es el
  // único camino para darle su primera línea gráfica a una página, así que
  // dejarlo cerrado obligaba a un admin para arrancar cualquier medio nuevo.
  it('exige el permiso render, no el rol admin', () => {
    expect(
      Reflect.getMetadata(PERMISOS_KEY, LineaGraficaController.prototype.subir),
    ).toEqual(['render']);
  });

  it('delegates to LineaGraficaClient.subir with the página id and the file', async () => {
    subirMock.mockResolvedValue({
      paginaId: 'pagina-1',
      formatosHabilitados: ['vertical'],
      formatosIncompletos: [],
      advertencias: [],
      fontPath: '/fuente.ttf',
      fontPreviewBase64: 'base64',
    });

    const result = await controller.subir('pagina-1', fakeFile());

    expect(result.formatosHabilitados).toEqual(['vertical']);
    expect(subirMock).toHaveBeenCalledWith('pagina-1', fakeFile());
  });

  it('rejects when no file is attached', async () => {
    await expect(
      controller.subir('pagina-1', undefined as unknown as Express.Multer.File),
    ).rejects.toThrow(BadRequestException);
    expect(subirMock).not.toHaveBeenCalled();
  });

  it('translates a LineaGraficaClientError into an HttpException with the same status code', async () => {
    subirMock.mockRejectedValue(
      new LineaGraficaClientError('Página no encontrada', 404),
    );

    let caught: unknown;
    try {
      await controller.subir('pagina-1', fakeFile());
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(HttpException);
    expect((caught as HttpException).getStatus()).toBe(404);
  });
});
