import { NotFoundException } from '@nestjs/common';
import { FuentesController } from './fuentes.controller';

describe('FuentesController', () => {
  let fuenteModel: any;
  let ingestaService: any;
  let controller: FuentesController;

  beforeEach(() => {
    fuenteModel = {
      find: jest.fn().mockReturnValue({ sort: jest.fn().mockResolvedValue([{ nombre: 'A' }]) }),
      findByIdAndUpdate: jest.fn().mockResolvedValue({ nombre: 'A', activa: false }),
      findById: jest.fn().mockResolvedValue({ nombre: 'A', save: jest.fn() }),
    };
    ingestaService = { correrFuenteYRegistrar: jest.fn().mockResolvedValue({ nuevas: 2, errores: 0 }) };
    controller = new FuentesController(fuenteModel, ingestaService);
  });

  it('lista todas las fuentes', async () => {
    await expect(controller.listar()).resolves.toEqual([{ nombre: 'A' }]);
  });

  it('PATCH cambia activa y devuelve 404 si no existe', async () => {
    await expect(controller.actualizar('id1', { activa: false })).resolves.toEqual({ nombre: 'A', activa: false });
    fuenteModel.findByIdAndUpdate.mockResolvedValue(null);
    await expect(controller.actualizar('nope', { activa: true })).rejects.toThrow(NotFoundException);
  });

  it('POST /correr dispara la corrida de esa fuente vía correrFuenteYRegistrar', async () => {
    await expect(controller.correr('id1')).resolves.toEqual({ nuevas: 2, errores: 0 });
    expect(ingestaService.correrFuenteYRegistrar).toHaveBeenCalledWith(
      expect.objectContaining({ nombre: 'A' }),
    );
    fuenteModel.findById.mockResolvedValue(null);
    await expect(controller.correr('nope')).rejects.toThrow(NotFoundException);
  });

  it('POST /correr registra ultimo_error y relanza si la corrida falla (fuente rota)', async () => {
    const fuente: any = { nombre: 'Rota', save: jest.fn() };
    fuenteModel.findById.mockResolvedValue(fuente);
    ingestaService.correrFuenteYRegistrar.mockRejectedValue(new Error('sitemap movido'));
    await expect(controller.correr('id1')).rejects.toThrow('sitemap movido');
    expect(fuente.ultimo_error).toBe('sitemap movido');
    expect(fuente.save).toHaveBeenCalled();
  });
});
