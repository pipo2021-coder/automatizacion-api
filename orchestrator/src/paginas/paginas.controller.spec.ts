import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PaginasController } from './paginas.controller';
import { PaginasService } from './paginas.service';

describe('PaginasController', () => {
  let controller: PaginasController;
  const listSeleccionablesMock = jest.fn();
  const listTodasMock = jest.fn();
  const listModoDirectoMock = jest.fn();
  const listSeleccionablesWordpressMock = jest.fn();

  beforeEach(async () => {
    listSeleccionablesMock.mockReset();
    listTodasMock.mockReset();
    listModoDirectoMock.mockReset();
    listSeleccionablesWordpressMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [PaginasController],
      providers: [
        {
          provide: PaginasService,
          useValue: {
            listSeleccionables: listSeleccionablesMock,
            listTodas: listTodasMock,
            listModoDirecto: listModoDirectoMock,
            listSeleccionablesWordpress: listSeleccionablesWordpressMock,
          },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<PaginasController>(PaginasController);
  });

  const regular = { sub: 'u1', email: 'a@b.com', rol: 'regular' as const };
  const admin = { sub: 'a1', email: 'admin@b.com', rol: 'admin' as const };

  it('delegates to PaginasService.listSeleccionables by default', async () => {
    const paginas = [{ nombre: 'Radar Illimani' }];
    listSeleccionablesMock.mockResolvedValue(paginas);

    const result = await controller.listar(undefined, undefined, {
      user: regular,
    });

    expect(result).toEqual(paginas);
    expect(listTodasMock).not.toHaveBeenCalled();
    expect(listModoDirectoMock).not.toHaveBeenCalled();
  });

  it('delegates to PaginasService.listTodas when incluirIncompletas=true and the user is admin', async () => {
    const paginas = [
      { nombre: 'Radar Illimani' },
      { nombre: 'Sin línea gráfica' },
    ];
    listTodasMock.mockResolvedValue(paginas);

    const result = await controller.listar('true', undefined, {
      user: admin,
    });

    expect(result).toEqual(paginas);
    expect(listSeleccionablesMock).not.toHaveBeenCalled();
  });

  it('throws ForbiddenException when a regular usuario asks for incluirIncompletas=true', async () => {
    await expect(
      controller.listar('true', undefined, { user: regular }),
    ).rejects.toThrow(ForbiddenException);
    expect(listTodasMock).not.toHaveBeenCalled();
  });

  // Las páginas sin línea gráfica son justo las que hay que configurar en el
  // editor de capas, abierto al permiso `render` el 2026-09-02. Sin esto un
  // usuario `render` entra al editor y no ve ninguna de las 44 pendientes.
  it('deja listar las incompletas a un usuario con permiso render', async () => {
    const paginas = [{ nombre: 'Sin línea gráfica' }];
    listTodasMock.mockResolvedValue(paginas);

    const result = await controller.listar('true', undefined, {
      user: { ...regular, permisos: ['render'] },
    });

    expect(result).toEqual(paginas);
  });

  it('no se las deja listar a uno que solo tiene prensa', async () => {
    await expect(
      controller.listar('true', undefined, {
        user: { ...regular, permisos: ['prensa'] },
      }),
    ).rejects.toThrow(ForbiddenException);
    expect(listTodasMock).not.toHaveBeenCalled();
  });

  it('delegates to PaginasService.listModoDirecto when modo=directo, sin importar el rol', async () => {
    const paginas = [
      { nombre: 'Radar Illimani' },
      { nombre: 'Sin línea gráfica' },
    ];
    listModoDirectoMock.mockResolvedValue(paginas);

    const result = await controller.listar(undefined, 'directo', {
      user: regular,
    });

    expect(result).toEqual(paginas);
    expect(listSeleccionablesMock).not.toHaveBeenCalled();
    expect(listTodasMock).not.toHaveBeenCalled();
  });

  it('delegates to PaginasService.listSeleccionablesWordpress when modo=wordpress', async () => {
    const paginas = [{ nombre: 'Radar Illimani' }];
    listSeleccionablesWordpressMock.mockResolvedValue(paginas);

    const result = await controller.listar(undefined, 'wordpress', {
      user: regular,
    });

    expect(result).toEqual(paginas);
    expect(listSeleccionablesMock).not.toHaveBeenCalled();
  });
});
