import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Usuario } from './usuario.schema';
import { UsuariosService } from './usuarios.service';

describe('UsuariosService', () => {
  let service: UsuariosService;
  const findOneExecMock = jest.fn();
  const findByIdExecMock = jest.fn();
  const findExecMock = jest.fn();
  const findSortExecMock = jest.fn();
  const findSortMock = jest.fn(() => ({ exec: findSortExecMock }));
  const createMock = jest.fn();
  const usuarioModelMock = {
    findOne: jest.fn(() => ({ exec: findOneExecMock })),
    findById: jest.fn(() => ({ exec: findByIdExecMock })),
    find: jest.fn(() => ({ exec: findExecMock, sort: findSortMock })),
    create: createMock,
  };

  beforeEach(async () => {
    findOneExecMock.mockReset();
    findByIdExecMock.mockReset();
    findExecMock.mockReset();
    findSortExecMock.mockReset();
    findSortMock.mockReset().mockImplementation(() => ({ exec: findSortExecMock }));
    createMock.mockReset();
    usuarioModelMock.findOne.mockClear();
    usuarioModelMock.findById.mockClear();
    usuarioModelMock.find.mockClear();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsuariosService,
        { provide: getModelToken(Usuario.name), useValue: usuarioModelMock },
      ],
    }).compile();

    service = module.get<UsuariosService>(UsuariosService);
  });

  describe('findByEmail', () => {
    it('queries by email', async () => {
      findOneExecMock.mockResolvedValue({ email: 'a@b.com' });

      const result = await service.findByEmail('a@b.com');

      expect(usuarioModelMock.findOne).toHaveBeenCalledWith({
        email: 'a@b.com',
      });
      expect(result).toEqual({ email: 'a@b.com' });
    });
  });

  describe('findById', () => {
    it('queries by id', async () => {
      findByIdExecMock.mockResolvedValue({ id: 'usuario-1' });

      const result = await service.findById('usuario-1');

      expect(usuarioModelMock.findById).toHaveBeenCalledWith('usuario-1');
      expect(result).toEqual({ id: 'usuario-1' });
    });
  });

  describe('findByTokenConfirmacion', () => {
    it('queries by token_confirmacion', async () => {
      findOneExecMock.mockResolvedValue({ email: 'a@b.com' });

      const result = await service.findByTokenConfirmacion('token-abc');

      expect(usuarioModelMock.findOne).toHaveBeenCalledWith({
        token_confirmacion: 'token-abc',
      });
      expect(result).toEqual({ email: 'a@b.com' });
    });
  });

  describe('findByTokenAprobacion', () => {
    it('queries by token_aprobacion', async () => {
      findOneExecMock.mockResolvedValue({ email: 'a@b.com' });

      const result = await service.findByTokenAprobacion('token-xyz');

      expect(usuarioModelMock.findOne).toHaveBeenCalledWith({
        token_aprobacion: 'token-xyz',
      });
      expect(result).toEqual({ email: 'a@b.com' });
    });
  });

  describe('findByTokenResetPassword', () => {
    it('queries by token_reset_password', async () => {
      findOneExecMock.mockResolvedValue({ email: 'a@b.com' });

      const result = await service.findByTokenResetPassword('token-xyz');

      expect(usuarioModelMock.findOne).toHaveBeenCalledWith({
        token_reset_password: 'token-xyz',
      });
      expect(result).toEqual({ email: 'a@b.com' });
    });
  });

  describe('findByGoogleId', () => {
    it('queries by google_id', async () => {
      findOneExecMock.mockResolvedValue({ email: 'a@b.com' });

      const result = await service.findByGoogleId('google-sub-123');

      expect(usuarioModelMock.findOne).toHaveBeenCalledWith({
        google_id: 'google-sub-123',
      });
      expect(result).toEqual({ email: 'a@b.com' });
    });
  });

  describe('crear', () => {
    it('creates a regular usuario, unconfirmed and unapproved, with the given confirmation token', async () => {
      createMock.mockResolvedValue({ email: 'nuevo@b.com' });
      const vence = new Date('2026-07-09T00:00:00.000Z');

      const result = await service.crear(
        'nuevo@b.com',
        'hashed-password',
        'token-abc',
        vence,
      );

      expect(createMock).toHaveBeenCalledWith({
        email: 'nuevo@b.com',
        password_hash: 'hashed-password',
        rol: 'regular',
        email_confirmado: false,
        aprobado: false,
        token_confirmacion: 'token-abc',
        token_confirmacion_vence: vence,
      });
      expect(result).toEqual({ email: 'nuevo@b.com' });
    });
  });

  describe('crearPorGoogle', () => {
    it('creates a regular usuario, already email-confirmed (Google verified it) and unapproved, linked to the google_id', async () => {
      createMock.mockResolvedValue({ email: 'nuevo@b.com' });

      const result = await service.crearPorGoogle(
        'nuevo@b.com',
        'google-sub-123',
      );

      expect(createMock).toHaveBeenCalledWith({
        email: 'nuevo@b.com',
        rol: 'regular',
        email_confirmado: true,
        aprobado: false,
        google_id: 'google-sub-123',
      });
      expect(result).toEqual({ email: 'nuevo@b.com' });
    });
  });

  describe('guardar', () => {
    it('calls save() on the given document', async () => {
      const saveMock = jest.fn().mockResolvedValue({ email: 'a@b.com' });
      const usuario = { email: 'a@b.com', save: saveMock } as any;

      const result = await service.guardar(usuario);

      expect(saveMock).toHaveBeenCalled();
      expect(result).toEqual({ email: 'a@b.com' });
    });
  });

  describe('listarAdmins', () => {
    it('queries usuarios with rol admin', async () => {
      findExecMock.mockResolvedValue([
        { email: 'admin@b.com', rol: 'admin' },
      ]);

      const result = await service.listarAdmins();

      expect(usuarioModelMock.find).toHaveBeenCalledWith({ rol: 'admin' });
      expect(result).toEqual([{ email: 'admin@b.com', rol: 'admin' }]);
    });
  });

  describe('listarTodos', () => {
    it('queries all usuarios sorted by createdAt descending', async () => {
      findSortExecMock.mockResolvedValue([
        { email: 'reciente@b.com' },
        { email: 'viejo@b.com' },
      ]);

      const result = await service.listarTodos();

      expect(usuarioModelMock.find).toHaveBeenCalledWith();
      expect(findSortMock).toHaveBeenCalledWith({ createdAt: -1 });
      expect(result).toEqual([
        { email: 'reciente@b.com' },
        { email: 'viejo@b.com' },
      ]);
    });
  });
});
