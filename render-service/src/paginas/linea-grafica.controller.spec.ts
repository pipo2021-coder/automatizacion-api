import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { LineaGraficaController } from './linea-grafica.controller';
import { LineaGraficaService } from './linea-grafica.service';

describe('LineaGraficaController', () => {
  let controller: LineaGraficaController;
  const aplicarMock = jest.fn();

  beforeEach(async () => {
    aplicarMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [LineaGraficaController],
      providers: [
        { provide: LineaGraficaService, useValue: { aplicar: aplicarMock } },
      ],
    }).compile();

    controller = module.get<LineaGraficaController>(LineaGraficaController);
  });

  function fakeFile(originalname: string): Express.Multer.File {
    return {
      originalname,
      buffer: Buffer.from('zip-bytes'),
    } as Express.Multer.File;
  }

  it('delegates to LineaGraficaService.aplicar with the página id and the file buffer', async () => {
    aplicarMock.mockResolvedValue({
      paginaId: 'pagina-1',
      formatosHabilitados: ['vertical'],
      formatosIncompletos: [],
      advertencias: [],
      fontPath: '/fuente.ttf',
      fontPreviewBase64: 'base64',
    });

    const result = await controller.subir(
      'pagina-1',
      fakeFile('linea-grafica.zip'),
    );

    expect(result.formatosHabilitados).toEqual(['vertical']);
    expect(aplicarMock).toHaveBeenCalledWith(
      'pagina-1',
      Buffer.from('zip-bytes'),
    );
  });

  it('rejects when no file is attached', async () => {
    await expect(
      controller.subir('pagina-1', undefined as unknown as Express.Multer.File),
    ).rejects.toThrow(BadRequestException);
    expect(aplicarMock).not.toHaveBeenCalled();
  });

  it('rejects a non-.zip file (e.g. .rar) with a clear message', async () => {
    await expect(
      controller.subir('pagina-1', fakeFile('linea-grafica.rar')),
    ).rejects.toThrow(/Solo se acepta un archivo \.zip/);
    expect(aplicarMock).not.toHaveBeenCalled();
  });

  describe('recalibrar', () => {
    const recalibrarMock = jest.fn();

    beforeEach(async () => {
      recalibrarMock.mockReset();

      const module: TestingModule = await Test.createTestingModule({
        controllers: [LineaGraficaController],
        providers: [
          {
            provide: LineaGraficaService,
            useValue: { aplicar: aplicarMock, recalibrar: recalibrarMock },
          },
        ],
      }).compile();

      controller = module.get<LineaGraficaController>(LineaGraficaController);
    });

    it('delegates to LineaGraficaService.recalibrar with the página id and the formato', async () => {
      recalibrarMock.mockResolvedValue({
        aspect_ratio: 'vertical',
        text_x: 80,
        text_y: 1536,
        font_size: 65,
      });

      const result = await controller.recalibrar('pagina-1', 'vertical');

      expect(result.text_x).toBe(80);
      expect(recalibrarMock).toHaveBeenCalledWith('pagina-1', 'vertical');
    });

    it('rejects an invalid formato with BadRequestException before calling the service', async () => {
      await expect(
        controller.recalibrar('pagina-1', 'diagonal'),
      ).rejects.toThrow(BadRequestException);
      expect(recalibrarMock).not.toHaveBeenCalled();
    });
  });
});
