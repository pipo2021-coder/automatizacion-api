import { HttpException } from '@nestjs/common';
import { FuentesController } from './fuentes.controller';
import { FuentesClientError } from './fuentes-client';

describe('FuentesController (proxy)', () => {
  let client: any;
  let controller: FuentesController;

  beforeEach(() => {
    client = {
      listar: jest.fn().mockResolvedValue([{ nombre: 'ABI' }]),
      actualizar: jest.fn().mockResolvedValue({ nombre: 'ABI', activa: false }),
      correr: jest.fn().mockResolvedValue({ nuevas: 3, errores: 0 }),
    };
    controller = new FuentesController(client);
  });

  it('proxea el listado', async () => {
    await expect(controller.listar()).resolves.toEqual([{ nombre: 'ABI' }]);
  });

  it('proxea el PATCH', async () => {
    await expect(controller.actualizar('id1', { activa: false })).resolves.toEqual({ nombre: 'ABI', activa: false });
    expect(client.actualizar).toHaveBeenCalledWith('id1', { activa: false });
  });

  it('traduce errores del scraper a HttpException con su status', async () => {
    client.correr.mockRejectedValue(new FuentesClientError('Fuente no encontrada', 404));
    await expect(controller.correr('nope')).rejects.toThrow(HttpException);
    await controller.correr('nope').catch((e: HttpException) => {
      expect(e.getStatus()).toBe(404);
    });
  });
});
