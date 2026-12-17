import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { PortadaConfigsController } from './portada-configs.controller';
import { IndicadoresCronService } from './indicadores-cron.service';
import { PortadaConfig } from './portada-config.schema';
import { Pagina } from '../paginas/pagina.schema';
import { TemplateRegistry } from './template-registry';
import { IndicadoresService } from './indicadores.service';
import { NotFoundException } from '@nestjs/common';
import { PERMISOS_KEY } from '../auth/permisos.decorator';
import { ROLES_KEY } from '../auth/roles.decorator';

describe('PortadaConfigsController', () => {
  let controller: PortadaConfigsController;

  const configFindExec = jest.fn();
  const configModel = {
    find: jest.fn(() => ({ lean: () => ({ exec: configFindExec }) })),
    findOneAndUpdate: jest.fn(() => ({
      exec: jest.fn().mockResolvedValue({ pagina_id: 'p1', template_slug: 'clasico', activa: true }),
    })),
  };
  const paginaFindByIdExec = jest.fn();
  const paginaFindExec = jest.fn();
  const paginaModel = {
    findById: jest.fn(() => ({ exec: paginaFindByIdExec })),
    find: jest.fn(() => ({ select: () => ({ lean: () => ({ exec: paginaFindExec }) }) })),
  };
  const registry = {
    listar: jest.fn(() => [{ slug: 'clasico', titulo: 'Clásico', slots_secundarias: 5 }]),
  };
  const indicadoresService = {
    obtener: jest.fn(),
    actualizar: jest.fn(),
  };
  const correrCron = jest.fn();

  beforeEach(async () => {
    jest.clearAllMocks();
    registry.listar.mockReturnValue([{ slug: 'clasico', titulo: 'Clásico', slots_secundarias: 5 }]);
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PortadaConfigsController],
      providers: [
        { provide: getModelToken(PortadaConfig.name), useValue: configModel },
        { provide: getModelToken(Pagina.name), useValue: paginaModel },
        { provide: TemplateRegistry, useValue: registry },
        { provide: IndicadoresService, useValue: indicadoresService },
        { provide: IndicadoresCronService, useValue: { correr: correrCron } },
      ],
    }).compile();
    controller = module.get(PortadaConfigsController);
  });

  // Sin el nombre resuelto la tabla de medios del frontend mostraba el
  // ObjectId, o tenía que cruzar contra GET /paginas en cada visita.
  it('configs devuelve cada config con el nombre del medio resuelto', async () => {
    configFindExec.mockResolvedValue([
      { _id: 'c1', pagina_id: 'p1', template_slug: 'altura-digital', activa: true },
      { _id: 'c2', pagina_id: 'p2', template_slug: 'clasico', activa: false },
    ]);
    paginaFindExec.mockResolvedValue([{ _id: 'p1', nombre: 'Altura Digital' }]);

    const resultado = await controller.listar();

    expect(resultado[0]).toMatchObject({ pagina_id: 'p1', nombre_pagina: 'Altura Digital' });
    // Página borrada: `null`, no rompe el listado ni desaparece la fila.
    expect(resultado[1]).toMatchObject({ pagina_id: 'p2', nombre_pagina: null });
  });

  // Un usuario con permiso `prensa` que no sea admin entra a Portadas y la
  // pantalla pide configs + indicadores: con el controller admin-only entero,
  // recibía 403 aunque el tablero ya le estuviera permitido. Escribir sigue
  // siendo admin-only, y cualquier método nuevo nace cerrado por el decorador
  // de clase.
  describe('permisos por endpoint', () => {
    const permisosDe = (metodo: string) =>
      Reflect.getMetadata(PERMISOS_KEY, (PortadaConfigsController.prototype as never)[metodo]);
    const rolesDe = (metodo: string) =>
      Reflect.getMetadata(ROLES_KEY, (PortadaConfigsController.prototype as never)[metodo]);

    it('las dos lecturas de la pantalla de Portadas aceptan el permiso prensa', () => {
      expect(permisosDe('listar')).toEqual(['prensa']);
      expect(rolesDe('listar')).toEqual(['admin', 'regular']);
      expect(permisosDe('obtenerIndicadores')).toEqual(['prensa']);
      expect(rolesDe('obtenerIndicadores')).toEqual(['admin', 'regular']);
    });

    it('escribir sigue siendo admin-only (hereda el decorador de clase)', () => {
      expect(permisosDe('actualizar')).toBeUndefined();
      expect(rolesDe('actualizar')).toBeUndefined();
      expect(permisosDe('actualizarIndicadores')).toBeUndefined();
      expect(Reflect.getMetadata(ROLES_KEY, PortadaConfigsController)).toEqual(['admin']);
    });
  });

  // Sin esto, verificar que las fuentes responden obliga a esperar al cron de
  // las 05:30 — y recuperar un día en que falló, a esperar al siguiente.
  it('el disparo manual corre el job y devuelve los valores resultantes', async () => {
    indicadoresService.obtener.mockResolvedValue({
      dolar_oficial: 'Bs 12,08',
      ufv: '3,32315',
      clima_por_region: { 'La Paz': '15°/-1°' },
      updatedAt: new Date('2026-08-04T09:30:00Z'),
    });

    const resultado = await controller.actualizarIndicadoresDesdeFuentes();

    expect(correrCron).toHaveBeenCalledTimes(1);
    expect(resultado.dolar_oficial).toBe('Bs 12,08');
  });

  it('lista templates desde el registry local', () => {
    expect(controller.templates()).toEqual([
      { slug: 'clasico', titulo: 'Clásico', slots_secundarias: 5 },
    ]);
  });

  it('actualizar valida que la página exista', async () => {
    paginaFindByIdExec.mockResolvedValue(null);
    await expect(
      controller.actualizar('665f00000000000000000001', { template_slug: 'clasico', activa: true }),
    ).rejects.toThrow(NotFoundException);
  });

  it('actualizar valida que el template exista', async () => {
    paginaFindByIdExec.mockResolvedValue({ _id: 'p1', nombre: 'Radar' });
    await expect(
      controller.actualizar('665f00000000000000000001', { template_slug: 'inexistente', activa: true }),
    ).rejects.toThrow(NotFoundException);
  });

  it('actualizar hace upsert', async () => {
    paginaFindByIdExec.mockResolvedValue({ _id: 'p1', nombre: 'Radar' });
    await controller.actualizar('665f00000000000000000001', { template_slug: 'clasico', activa: true });
    expect(configModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ pagina_id: expect.anything() }),
      expect.objectContaining({ $set: expect.objectContaining({ template_slug: 'clasico', activa: true }) }),
      expect.objectContaining({ upsert: true, new: true }),
    );
  });

  it('obtenerIndicadores delega en IndicadoresService.obtener', async () => {
    const valores = { dolar_oficial: 'Bs 11,80', ufv: '2,68', clima_por_region: {} };
    indicadoresService.obtener.mockResolvedValue(valores);
    await expect(controller.obtenerIndicadores()).resolves.toEqual(valores);
    expect(indicadoresService.obtener).toHaveBeenCalled();
  });

  it('actualizarIndicadores delega en IndicadoresService.actualizar', async () => {
    const dto = { dolar_oficial: 'Bs 12,00' };
    const valores = { dolar_oficial: 'Bs 12,00', ufv: '2,68', clima_por_region: {} };
    indicadoresService.actualizar.mockResolvedValue(valores);
    await expect(controller.actualizarIndicadores(dto)).resolves.toEqual(valores);
    expect(indicadoresService.actualizar).toHaveBeenCalledWith(dto);
  });
});
