import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { PiezasController } from './piezas.controller';
import { PiezasService } from './piezas.service';

// Mismo patrón que linea-grafica.controller.spec.ts /
// wordpress-credenciales.controller.spec.ts: el controller no tiene lógica
// de negocio propia (delega todo al service), pero SÍ tiene una rama real —
// el 400 cuando no llega archivo adjunto — que piezas.service.spec.ts no
// puede ejercitar (el service nunca ve la ausencia de un Express.Multer.File,
// eso lo resuelve el controller antes de llamarlo).
describe('PiezasController', () => {
  let controller: PiezasController;
  const subirMock = jest.fn();
  const listarMock = jest.fn();
  const borrarMock = jest.fn();

  beforeEach(async () => {
    subirMock.mockReset();
    listarMock.mockReset();
    borrarMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [PiezasController],
      providers: [
        {
          provide: PiezasService,
          useValue: { subir: subirMock, listar: listarMock, borrar: borrarMock },
        },
      ],
    }).compile();

    controller = module.get<PiezasController>(PiezasController);
  });

  function fakeFile(originalname: string): Express.Multer.File {
    return {
      originalname,
      buffer: Buffer.from('pieza-bytes'),
    } as Express.Multer.File;
  }

  it('delega en PiezasService.subir con el id de página, el nombre original y el buffer', async () => {
    subirMock.mockResolvedValue({
      id: 'p1',
      archivo: '/assets/_piezas/pagina-1/p1.svg',
      nombre_original: 'logo.svg',
      bytes: 10,
    });

    const resultado = await controller.subir('pagina-1', fakeFile('logo.svg'));

    expect(resultado.nombre_original).toBe('logo.svg');
    expect(subirMock).toHaveBeenCalledWith(
      'pagina-1',
      'logo.svg',
      Buffer.from('pieza-bytes'),
    );
  });

  it('rechaza con 400 cuando no se adjunta ningún archivo', async () => {
    await expect(
      controller.subir('pagina-1', undefined as unknown as Express.Multer.File),
    ).rejects.toThrow(BadRequestException);
    expect(subirMock).not.toHaveBeenCalled();
  });

  it('delega en PiezasService.listar con el id de página', async () => {
    listarMock.mockResolvedValue([{ id: 'p1' }]);

    const resultado = await controller.listar('pagina-1');

    expect(resultado).toEqual([{ id: 'p1' }]);
    expect(listarMock).toHaveBeenCalledWith('pagina-1');
  });

  it('delega en PiezasService.borrar con el id de página y el id de la pieza', async () => {
    borrarMock.mockResolvedValue(undefined);

    await controller.borrar('pagina-1', 'p1');

    expect(borrarMock).toHaveBeenCalledWith('pagina-1', 'p1');
  });
});
