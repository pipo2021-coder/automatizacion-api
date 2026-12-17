import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { UsuariosController } from './usuarios.controller';
import { UsuariosService } from './usuarios.service';

describe('UsuariosController', () => {
  let controller: UsuariosController;
  const listarTodosMock = jest.fn();
  const findByIdMock = jest.fn();
  const guardarMock = jest.fn();

  beforeEach(async () => {
    listarTodosMock.mockReset();
    findByIdMock.mockReset();
    guardarMock.mockReset().mockImplementation((usuario) =>
      Promise.resolve(usuario),
    );

    const module: TestingModule = await Test.createTestingModule({
      controllers: [UsuariosController],
      providers: [
        {
          provide: UsuariosService,
          useValue: {
            listarTodos: listarTodosMock,
            findById: findByIdMock,
            guardar: guardarMock,
          },
        },
      ],
    }).compile();

    controller = module.get<UsuariosController>(UsuariosController);
  });

  describe('listar', () => {
    it('never exposes password_hash or any token field, even if the underlying documents have them', async () => {
      listarTodosMock.mockResolvedValue([
        {
          id: 'usuario-1',
          email: 'a@b.com',
          rol: 'regular',
          email_confirmado: true,
          aprobado: true,
          activo: true,
          permisos: ['render'],
          password_hash: 'secreto-hash',
          token_confirmacion: 'secreto-token-1',
          token_aprobacion: 'secreto-token-2',
          token_reset_password: 'secreto-token-3',
          createdAt: new Date('2026-07-01T00:00:00.000Z'),
        },
      ]);

      const result = await controller.listar();

      expect(result).toEqual([
        {
          id: 'usuario-1',
          email: 'a@b.com',
          rol: 'regular',
          email_confirmado: true,
          aprobado: true,
          activo: true,
          permisos: ['render'],
          createdAt: new Date('2026-07-01T00:00:00.000Z'),
        },
      ]);
      expect(result[0]).not.toHaveProperty('password_hash');
      expect(result[0]).not.toHaveProperty('token_confirmacion');
      expect(result[0]).not.toHaveProperty('token_aprobacion');
      expect(result[0]).not.toHaveProperty('token_reset_password');
    });
  });

  describe('aprobar', () => {
    it('sets aprobado true and clears token_aprobacion', async () => {
      const usuario: any = {
        id: 'usuario-1',
        email: 'a@b.com',
        rol: 'regular',
        email_confirmado: true,
        aprobado: false,
        activo: true,
        token_aprobacion: 'token-xyz',
      };
      findByIdMock.mockResolvedValue(usuario);

      const result = await controller.aprobar('usuario-1');

      expect(usuario.aprobado).toBe(true);
      expect(usuario.token_aprobacion).toBeUndefined();
      expect(result.aprobado).toBe(true);
      expect(result).not.toHaveProperty('token_aprobacion');
    });

    it('throws NotFoundException when the usuario does not exist', async () => {
      findByIdMock.mockResolvedValue(null);

      await expect(controller.aprobar('no-existe')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('actualizarEstado', () => {
    it('deactivates a usuario when activo: false is sent', async () => {
      const usuario: any = {
        id: 'usuario-1',
        email: 'a@b.com',
        rol: 'regular',
        email_confirmado: true,
        aprobado: true,
        activo: true,
      };
      findByIdMock.mockResolvedValue(usuario);

      const result = await controller.actualizarEstado(
        'usuario-1',
        { activo: false },
        { user: { sub: 'admin-id', email: 'admin@b.com', rol: 'admin' } },
      );

      expect(usuario.activo).toBe(false);
      expect(result.activo).toBe(false);
    });

    it('reactivates a usuario when activo: true is sent', async () => {
      const usuario: any = {
        id: 'usuario-1',
        email: 'a@b.com',
        rol: 'regular',
        email_confirmado: true,
        aprobado: true,
        activo: false,
      };
      findByIdMock.mockResolvedValue(usuario);

      const result = await controller.actualizarEstado(
        'usuario-1',
        { activo: true },
        { user: { sub: 'admin-id', email: 'admin@b.com', rol: 'admin' } },
      );

      expect(usuario.activo).toBe(true);
      expect(result.activo).toBe(true);
    });

    it('throws ForbiddenException when an admin tries to deactivate their own account, without even querying it', async () => {
      await expect(
        controller.actualizarEstado(
          'admin-id',
          { activo: false },
          { user: { sub: 'admin-id', email: 'admin@b.com', rol: 'admin' } },
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(findByIdMock).not.toHaveBeenCalled();
    });

    it('allows an admin to reactivate their own account (only self-deactivation is blocked)', async () => {
      const usuario: any = {
        id: 'admin-id',
        email: 'admin@b.com',
        rol: 'admin',
        email_confirmado: true,
        aprobado: true,
        activo: false,
      };
      findByIdMock.mockResolvedValue(usuario);

      const result = await controller.actualizarEstado(
        'admin-id',
        { activo: true },
        { user: { sub: 'admin-id', email: 'admin@b.com', rol: 'admin' } },
      );

      expect(result.activo).toBe(true);
    });

    it('throws NotFoundException when the usuario does not exist', async () => {
      findByIdMock.mockResolvedValue(null);

      await expect(
        controller.actualizarEstado(
          'no-existe',
          { activo: false },
          { user: { sub: 'admin-id', email: 'admin@b.com', rol: 'admin' } },
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('actualizarPermisos', () => {
    it('replaces the permisos array, dedupes, and returns UsuarioPublico with permisos', async () => {
      const usuario = {
        id: 'user-1',
        email: 'a@b.com',
        rol: 'regular',
        email_confirmado: true,
        aprobado: true,
        activo: true,
        permisos: [],
      };
      findByIdMock.mockResolvedValue(usuario);
      guardarMock.mockImplementation((u) => Promise.resolve(u));

      const result = await controller.actualizarPermisos('user-1', {
        permisos: ['render', 'render', 'prensa'],
      });

      expect(guardarMock).toHaveBeenCalledWith(
        expect.objectContaining({ permisos: ['render', 'prensa'] }),
      );
      expect(result.permisos).toEqual(['render', 'prensa']);
      expect(result).not.toHaveProperty('password_hash');
    });

    it('throws NotFoundException when the usuario does not exist', async () => {
      findByIdMock.mockResolvedValue(null);
      await expect(
        controller.actualizarPermisos('nope', { permisos: [] }),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
