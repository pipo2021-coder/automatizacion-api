import { Test, TestingModule } from '@nestjs/testing';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service';
import { MailService } from '../mail/mail.service';
import { UsuariosService } from '../usuarios/usuarios.service';
import * as passwordModule from './password';
import * as googleTokenVerifierModule from './google-token-verifier';

jest.mock('./password');
jest.mock('./google-token-verifier');

describe('AuthService', () => {
  let service: AuthService;
  const findByEmailMock = jest.fn();
  const findByTokenConfirmacionMock = jest.fn();
  const findByTokenAprobacionMock = jest.fn();
  const findByTokenResetPasswordMock = jest.fn();
  const findByGoogleIdMock = jest.fn();
  const crearPorGoogleMock = jest.fn();
  const crearMock = jest.fn();
  const guardarMock = jest.fn();
  const listarAdminsMock = jest.fn();
  const signAsyncMock = jest.fn();
  const enviarConfirmacionUsuarioMock = jest.fn();
  const enviarNotificacionAprobacionMock = jest.fn();
  const enviarRecuperacionPasswordMock = jest.fn();
  let loggerErrorSpy: jest.SpyInstance;

  beforeEach(async () => {
    findByEmailMock.mockReset();
    findByTokenConfirmacionMock.mockReset();
    findByTokenAprobacionMock.mockReset();
    findByTokenResetPasswordMock.mockReset();
    findByGoogleIdMock.mockReset();
    crearPorGoogleMock.mockReset();
    (googleTokenVerifierModule.verificarIdTokenGoogle as jest.Mock).mockReset();
    crearMock.mockReset();
    guardarMock.mockReset().mockImplementation((usuario) =>
      Promise.resolve(usuario),
    );
    listarAdminsMock.mockReset();
    signAsyncMock.mockReset();
    enviarConfirmacionUsuarioMock.mockReset().mockResolvedValue(undefined);
    enviarNotificacionAprobacionMock.mockReset().mockResolvedValue(undefined);
    enviarRecuperacionPasswordMock.mockReset().mockResolvedValue(undefined);
    (passwordModule.verifyPassword as jest.Mock).mockReset();
    (passwordModule.hashPassword as jest.Mock)
      .mockReset()
      .mockResolvedValue('hashed-password');
    loggerErrorSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: UsuariosService,
          useValue: {
            findByEmail: findByEmailMock,
            findByTokenConfirmacion: findByTokenConfirmacionMock,
            findByTokenAprobacion: findByTokenAprobacionMock,
            findByTokenResetPassword: findByTokenResetPasswordMock,
            findByGoogleId: findByGoogleIdMock,
            crearPorGoogle: crearPorGoogleMock,
            crear: crearMock,
            guardar: guardarMock,
            listarAdmins: listarAdminsMock,
          },
        },
        { provide: JwtService, useValue: { signAsync: signAsyncMock } },
        {
          provide: MailService,
          useValue: {
            enviarConfirmacionUsuario: enviarConfirmacionUsuarioMock,
            enviarNotificacionAprobacion: enviarNotificacionAprobacionMock,
            enviarRecuperacionPassword: enviarRecuperacionPasswordMock,
          },
        },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  afterEach(() => {
    loggerErrorSpy.mockRestore();
  });

  describe('login', () => {
    it('throws UnauthorizedException when the email does not match any usuario', async () => {
      findByEmailMock.mockResolvedValue(null);

      await expect(service.login('nope@b.com', 'whatever')).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('throws UnauthorizedException when the usuario has no password_hash (Google-only account)', async () => {
      findByEmailMock.mockResolvedValue({
        email: 'solo-google@b.com',
        password_hash: undefined,
      });

      await expect(
        service.login('solo-google@b.com', 'cualquier-cosa'),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('throws UnauthorizedException when the password does not match', async () => {
      findByEmailMock.mockResolvedValue({
        id: 'user-1',
        email: 'a@b.com',
        password_hash: 'hashed',
        rol: 'regular',
      });
      (passwordModule.verifyPassword as jest.Mock).mockResolvedValue(false);

      await expect(service.login('a@b.com', 'wrong')).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('throws ForbiddenException when the account was deactivated by an admin', async () => {
      findByEmailMock.mockResolvedValue({
        id: 'user-1',
        email: 'a@b.com',
        password_hash: 'hashed',
        rol: 'regular',
        email_confirmado: true,
        aprobado: true,
        activo: false,
      });
      (passwordModule.verifyPassword as jest.Mock).mockResolvedValue(true);

      await expect(service.login('a@b.com', 'correct')).rejects.toThrow(
        ForbiddenException,
      );
      expect(signAsyncMock).not.toHaveBeenCalled();
    });

    it('throws ForbiddenException when the email is not confirmed yet', async () => {
      findByEmailMock.mockResolvedValue({
        id: 'user-1',
        email: 'a@b.com',
        password_hash: 'hashed',
        rol: 'regular',
        email_confirmado: false,
        aprobado: false,
        activo: true,
      });
      (passwordModule.verifyPassword as jest.Mock).mockResolvedValue(true);

      await expect(service.login('a@b.com', 'correct')).rejects.toThrow(
        ForbiddenException,
      );
      expect(signAsyncMock).not.toHaveBeenCalled();
    });

    it('throws ForbiddenException when confirmed but not yet approved', async () => {
      findByEmailMock.mockResolvedValue({
        id: 'user-1',
        email: 'a@b.com',
        password_hash: 'hashed',
        rol: 'regular',
        email_confirmado: true,
        aprobado: false,
        activo: true,
      });
      (passwordModule.verifyPassword as jest.Mock).mockResolvedValue(true);

      await expect(service.login('a@b.com', 'correct')).rejects.toThrow(
        ForbiddenException,
      );
      expect(signAsyncMock).not.toHaveBeenCalled();
    });

    it('returns a signed JWT with the usuario id/email/rol when credentials match and both gates pass', async () => {
      findByEmailMock.mockResolvedValue({
        id: 'user-1',
        email: 'a@b.com',
        password_hash: 'hashed',
        rol: 'admin',
        email_confirmado: true,
        aprobado: true,
        activo: true,
        permisos: ['render'],
      });
      (passwordModule.verifyPassword as jest.Mock).mockResolvedValue(true);
      signAsyncMock.mockResolvedValue('signed.jwt.token');

      const result = await service.login('a@b.com', 'correct');

      expect(result).toEqual({ accessToken: 'signed.jwt.token' });
      expect(signAsyncMock).toHaveBeenCalledWith({
        sub: 'user-1',
        email: 'a@b.com',
        rol: 'admin',
        permisos: ['render'],
      });
    });

    it('signs permisos as an empty array when the usuario document predates the field', async () => {
      findByEmailMock.mockResolvedValue({
        id: 'user-1',
        email: 'a@b.com',
        password_hash: 'hashed',
        rol: 'regular',
        email_confirmado: true,
        aprobado: true,
        activo: true,
      });
      (passwordModule.verifyPassword as jest.Mock).mockResolvedValue(true);
      signAsyncMock.mockResolvedValue('signed.jwt.token');

      await service.login('a@b.com', 'correct');

      expect(signAsyncMock).toHaveBeenCalledWith(
        expect.objectContaining({ permisos: [] }),
      );
    });
  });

  describe('registrar', () => {
    it('creates a new usuario and sends a confirmation email with a matching token', async () => {
      findByEmailMock.mockResolvedValue(null);
      crearMock.mockResolvedValue({ email: 'nuevo@b.com' });

      const resultado = await service.registrar(
        'nuevo@b.com',
        'plaintextPassword',
      );

      expect(passwordModule.hashPassword).toHaveBeenCalledWith(
        'plaintextPassword',
      );
      const [emailArg, tokenArg] =
        enviarConfirmacionUsuarioMock.mock.calls[0];
      expect(emailArg).toBe('nuevo@b.com');
      expect(typeof tokenArg).toBe('string');
      expect(tokenArg.length).toBeGreaterThan(0);
      expect(crearMock).toHaveBeenCalledWith(
        'nuevo@b.com',
        'hashed-password',
        tokenArg,
        expect.any(Date),
      );
      expect(resultado).toEqual({
        mensaje:
          'Si el correo está registrado, vas a recibir un mail de confirmación en breve.',
      });
    });

    it('throws BadGatewayException and does not create the usuario when the confirmation email fails to send', async () => {
      findByEmailMock.mockResolvedValue(null);
      enviarConfirmacionUsuarioMock.mockRejectedValue(
        new Error('Resend down'),
      );

      await expect(
        service.registrar('nuevo@b.com', 'plaintextPassword'),
      ).rejects.toThrow(BadGatewayException);
      expect(crearMock).not.toHaveBeenCalled();
    });

    it('resends confirmation instead of erroring when the email exists but is not confirmed', async () => {
      const usuarioExistente = {
        email: 'existente@b.com',
        email_confirmado: false,
        aprobado: false,
      };
      findByEmailMock.mockResolvedValue(usuarioExistente);

      const resultado = await service.registrar(
        'existente@b.com',
        'plaintextPassword',
      );

      expect(crearMock).not.toHaveBeenCalled();
      expect(enviarConfirmacionUsuarioMock).toHaveBeenCalledWith(
        'existente@b.com',
        expect.any(String),
      );
      expect(guardarMock).toHaveBeenCalledWith(usuarioExistente);
      expect(resultado).toEqual({
        mensaje:
          'Si el correo está registrado, vas a recibir un mail de confirmación en breve.',
      });
    });

    it('returns a pending-approval message when the email exists, is confirmed, but not yet approved', async () => {
      findByEmailMock.mockResolvedValue({
        email: 'pendiente@b.com',
        email_confirmado: true,
        aprobado: false,
      });

      const resultado = await service.registrar(
        'pendiente@b.com',
        'plaintextPassword',
      );

      expect(enviarConfirmacionUsuarioMock).not.toHaveBeenCalled();
      expect(resultado.mensaje).toContain('aprobación');
    });

    it('throws ConflictException when the email exists, confirmed, and already approved', async () => {
      findByEmailMock.mockResolvedValue({
        email: 'activo@b.com',
        email_confirmado: true,
        aprobado: true,
      });

      await expect(
        service.registrar('activo@b.com', 'plaintextPassword'),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('confirmar', () => {
    it('throws BadRequestException when the token does not match any usuario', async () => {
      findByTokenConfirmacionMock.mockResolvedValue(null);

      await expect(service.confirmar('token-inexistente')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('throws BadRequestException when the token expired', async () => {
      findByTokenConfirmacionMock.mockResolvedValue({
        email: 'a@b.com',
        token_confirmacion: 'token-vencido',
        token_confirmacion_vence: new Date(Date.now() - 1000),
      });

      await expect(service.confirmar('token-vencido')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('marks email_confirmado, clears the token, and notifies admins on success', async () => {
      const usuario = {
        email: 'a@b.com',
        token_confirmacion: 'token-valido',
        token_confirmacion_vence: new Date(Date.now() + 1000),
        email_confirmado: false,
      };
      findByTokenConfirmacionMock.mockResolvedValue(usuario);
      listarAdminsMock.mockResolvedValue([{ email: 'admin@b.com' }]);

      const resultado = await service.confirmar('token-valido');

      expect(usuario.email_confirmado).toBe(true);
      expect((usuario as any).token_confirmacion).toBeUndefined();
      expect((usuario as any).token_confirmacion_vence).toBeUndefined();
      expect(enviarNotificacionAprobacionMock).toHaveBeenCalledWith(
        ['admin@b.com'],
        'a@b.com',
        expect.any(String),
      );
      expect(resultado.mensaje).toContain('aprobación');
    });

    it('still succeeds and does not throw when notifying admins fails', async () => {
      const usuario = {
        email: 'a@b.com',
        token_confirmacion: 'token-valido',
        token_confirmacion_vence: new Date(Date.now() + 1000),
        email_confirmado: false,
      };
      findByTokenConfirmacionMock.mockResolvedValue(usuario);
      listarAdminsMock.mockResolvedValue([{ email: 'admin@b.com' }]);
      enviarNotificacionAprobacionMock.mockRejectedValue(
        new Error('Resend down'),
      );

      await expect(service.confirmar('token-valido')).resolves.toEqual(
        expect.objectContaining({ mensaje: expect.any(String) }),
      );
      expect(usuario.email_confirmado).toBe(true);
    });
  });

  describe('aprobar', () => {
    it('throws BadRequestException when the token does not match any usuario', async () => {
      findByTokenAprobacionMock.mockResolvedValue(null);

      await expect(service.aprobar('token-inexistente')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('marks aprobado and clears the token on success', async () => {
      const usuario = {
        email: 'a@b.com',
        token_aprobacion: 'token-valido',
        aprobado: false,
      };
      findByTokenAprobacionMock.mockResolvedValue(usuario);

      const resultado = await service.aprobar('token-valido');

      expect(usuario.aprobado).toBe(true);
      expect((usuario as any).token_aprobacion).toBeUndefined();
      expect(resultado.mensaje).toContain('a@b.com');
    });
  });

  describe('reenviarConfirmacion', () => {
    it('resends confirmation when the usuario exists and is not confirmed', async () => {
      const usuario = { email: 'a@b.com', email_confirmado: false };
      findByEmailMock.mockResolvedValue(usuario);

      await service.reenviarConfirmacion('a@b.com');

      expect(enviarConfirmacionUsuarioMock).toHaveBeenCalledWith(
        'a@b.com',
        expect.any(String),
      );
    });

    it('does nothing but still returns the generic message when the usuario is already confirmed', async () => {
      findByEmailMock.mockResolvedValue({
        email: 'a@b.com',
        email_confirmado: true,
      });

      const resultado = await service.reenviarConfirmacion('a@b.com');

      expect(enviarConfirmacionUsuarioMock).not.toHaveBeenCalled();
      expect(resultado).toEqual({
        mensaje:
          'Si el correo está registrado, vas a recibir un mail de confirmación en breve.',
      });
    });

    it('does nothing but still returns the generic message when the email does not exist, without leaking that fact', async () => {
      findByEmailMock.mockResolvedValue(null);

      const resultado = await service.reenviarConfirmacion('nadie@b.com');

      expect(enviarConfirmacionUsuarioMock).not.toHaveBeenCalled();
      expect(resultado).toEqual({
        mensaje:
          'Si el correo está registrado, vas a recibir un mail de confirmación en breve.',
      });
    });

    it('swallows a mail-provider outage and still returns the generic message, logging the failure instead of throwing', async () => {
      const usuario = { email: 'a@b.com', email_confirmado: false };
      findByEmailMock.mockResolvedValue(usuario);
      enviarConfirmacionUsuarioMock.mockRejectedValue(
        new Error('Resend down'),
      );

      const resultado = await service.reenviarConfirmacion('a@b.com');

      expect(resultado).toEqual({
        mensaje:
          'Si el correo está registrado, vas a recibir un mail de confirmación en breve.',
      });
      expect(loggerErrorSpy).toHaveBeenCalled();
    });
  });

  describe('olvidePassword', () => {
    it('sends the recovery email and stores the token when the usuario exists', async () => {
      const usuario = { email: 'a@b.com' };
      findByEmailMock.mockResolvedValue(usuario);

      await service.olvidePassword('a@b.com');

      expect(enviarRecuperacionPasswordMock).toHaveBeenCalledWith(
        'a@b.com',
        expect.any(String),
      );
      expect((usuario as any).token_reset_password).toEqual(
        expect.any(String),
      );
      expect((usuario as any).token_reset_password_vence).toBeInstanceOf(
        Date,
      );
    });

    it('does nothing but still returns the generic message when the email does not exist, without leaking that fact', async () => {
      findByEmailMock.mockResolvedValue(null);

      const resultado = await service.olvidePassword('nadie@b.com');

      expect(enviarRecuperacionPasswordMock).not.toHaveBeenCalled();
      expect(resultado).toEqual({
        mensaje:
          'Si el correo está registrado, vas a recibir un mail para recuperar tu contraseña en breve.',
      });
    });

    it('swallows a mail-provider outage and still returns the generic message, logging the failure instead of throwing', async () => {
      const usuario = { email: 'a@b.com' };
      findByEmailMock.mockResolvedValue(usuario);
      enviarRecuperacionPasswordMock.mockRejectedValue(
        new Error('Resend down'),
      );

      const resultado = await service.olvidePassword('a@b.com');

      expect(resultado).toEqual({
        mensaje:
          'Si el correo está registrado, vas a recibir un mail para recuperar tu contraseña en breve.',
      });
      expect(loggerErrorSpy).toHaveBeenCalled();
      expect((usuario as any).token_reset_password).toBeUndefined();
    });
  });

  describe('restablecerPassword', () => {
    it('throws BadRequestException when the token does not match any usuario', async () => {
      findByTokenResetPasswordMock.mockResolvedValue(null);

      await expect(
        service.restablecerPassword('token-inexistente', 'nueva-password'),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws BadRequestException when the token expired', async () => {
      findByTokenResetPasswordMock.mockResolvedValue({
        email: 'a@b.com',
        token_reset_password: 'token-vencido',
        token_reset_password_vence: new Date(Date.now() - 1000),
      });

      await expect(
        service.restablecerPassword('token-vencido', 'nueva-password'),
      ).rejects.toThrow(BadRequestException);
    });

    it('hashes and stores the new password, clearing the token, on success', async () => {
      const usuario = {
        email: 'a@b.com',
        password_hash: 'hash-viejo',
        token_reset_password: 'token-valido',
        token_reset_password_vence: new Date(Date.now() + 1000),
      };
      findByTokenResetPasswordMock.mockResolvedValue(usuario);

      const resultado = await service.restablecerPassword(
        'token-valido',
        'nueva-password',
      );

      expect(usuario.password_hash).toBe('hashed-password');
      expect((usuario as any).token_reset_password).toBeUndefined();
      expect((usuario as any).token_reset_password_vence).toBeUndefined();
      expect(resultado.mensaje).toContain('actualizada');
    });
  });

  describe('loginConGoogle', () => {
    it('throws UnauthorizedException (not a raw 500-mapped Error) when the Google token does not verify', async () => {
      (
        googleTokenVerifierModule.verificarIdTokenGoogle as jest.Mock
      ).mockRejectedValue(new Error('Token used too late'));

      await expect(service.loginConGoogle('bad-token')).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('throws UnauthorizedException when the Google payload says the email is not verified', async () => {
      (
        googleTokenVerifierModule.verificarIdTokenGoogle as jest.Mock
      ).mockResolvedValue({
        email: 'a@b.com',
        googleId: 'google-1',
        emailVerified: false,
      });

      await expect(service.loginConGoogle('token')).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('creates a new usuario, notifies admins, and throws ForbiddenException (not yet aprobado) for a brand new Google sign-in', async () => {
      (
        googleTokenVerifierModule.verificarIdTokenGoogle as jest.Mock
      ).mockResolvedValue({
        email: 'nuevo@b.com',
        googleId: 'google-1',
        emailVerified: true,
      });
      findByGoogleIdMock.mockResolvedValue(null);
      findByEmailMock.mockResolvedValue(null);
      const nuevoUsuario = {
        id: 'usuario-1',
        email: 'nuevo@b.com',
        rol: 'regular',
        email_confirmado: true,
        aprobado: false,
        activo: true,
      };
      crearPorGoogleMock.mockResolvedValue(nuevoUsuario);
      listarAdminsMock.mockResolvedValue([{ email: 'admin@b.com' }]);

      await expect(service.loginConGoogle('token')).rejects.toThrow(
        ForbiddenException,
      );

      expect(crearPorGoogleMock).toHaveBeenCalledWith(
        'nuevo@b.com',
        'google-1',
      );
      expect(enviarNotificacionAprobacionMock).toHaveBeenCalledWith(
        ['admin@b.com'],
        'nuevo@b.com',
        expect.any(String),
      );
    });

    it('links an existing password usuario by email, marking email_confirmado, without touching rol or aprobado', async () => {
      (
        googleTokenVerifierModule.verificarIdTokenGoogle as jest.Mock
      ).mockResolvedValue({
        email: 'existente@b.com',
        googleId: 'google-2',
        emailVerified: true,
      });
      findByGoogleIdMock.mockResolvedValue(null);
      const existente: any = {
        id: 'usuario-2',
        email: 'existente@b.com',
        rol: 'regular',
        email_confirmado: false,
        aprobado: true,
        activo: true,
        google_id: undefined,
      };
      findByEmailMock.mockResolvedValue(existente);
      signAsyncMock.mockResolvedValue('signed.jwt.token');

      const resultado = await service.loginConGoogle('token');

      expect(existente.google_id).toBe('google-2');
      expect(existente.email_confirmado).toBe(true);
      expect(existente.rol).toBe('regular');
      expect(resultado).toEqual({ accessToken: 'signed.jwt.token' });
    });

    it('logs in directly when the google_id is already linked, without querying by email or creating anything', async () => {
      (
        googleTokenVerifierModule.verificarIdTokenGoogle as jest.Mock
      ).mockResolvedValue({
        email: 'vinculado@b.com',
        googleId: 'google-3',
        emailVerified: true,
      });
      findByGoogleIdMock.mockResolvedValue({
        id: 'usuario-3',
        email: 'vinculado@b.com',
        rol: 'admin',
        email_confirmado: true,
        aprobado: true,
        activo: true,
      });
      signAsyncMock.mockResolvedValue('signed.jwt.token');

      const resultado = await service.loginConGoogle('token');

      expect(findByEmailMock).not.toHaveBeenCalled();
      expect(crearPorGoogleMock).not.toHaveBeenCalled();
      expect(resultado).toEqual({ accessToken: 'signed.jwt.token' });
    });

    it('throws ForbiddenException when the linked usuario was deactivated by an admin', async () => {
      (
        googleTokenVerifierModule.verificarIdTokenGoogle as jest.Mock
      ).mockResolvedValue({
        email: 'desactivado@b.com',
        googleId: 'google-4',
        emailVerified: true,
      });
      findByGoogleIdMock.mockResolvedValue({
        id: 'usuario-4',
        email: 'desactivado@b.com',
        rol: 'regular',
        email_confirmado: true,
        aprobado: true,
        activo: false,
      });

      await expect(service.loginConGoogle('token')).rejects.toThrow(
        ForbiddenException,
      );
      expect(signAsyncMock).not.toHaveBeenCalled();
    });

    it('returns a signed JWT with the usuario id/email/rol/permisos when the google_id is already linked', async () => {
      (
        googleTokenVerifierModule.verificarIdTokenGoogle as jest.Mock
      ).mockResolvedValue({
        email: 'vinculado@b.com',
        googleId: 'google-3',
        emailVerified: true,
      });
      findByGoogleIdMock.mockResolvedValue({
        id: 'usuario-3',
        email: 'vinculado@b.com',
        rol: 'admin',
        email_confirmado: true,
        aprobado: true,
        activo: true,
        permisos: ['prensa'],
      });
      signAsyncMock.mockResolvedValue('signed.jwt.token');

      const resultado = await service.loginConGoogle('token');

      expect(resultado).toEqual({ accessToken: 'signed.jwt.token' });
      expect(signAsyncMock).toHaveBeenCalledWith({
        sub: 'usuario-3',
        email: 'vinculado@b.com',
        rol: 'admin',
        permisos: ['prensa'],
      });
    });
  });
});
