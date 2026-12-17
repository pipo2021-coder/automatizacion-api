import { Test, TestingModule } from '@nestjs/testing';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

describe('AuthController', () => {
  let controller: AuthController;
  const loginMock = jest.fn();
  const registrarMock = jest.fn();
  const confirmarMock = jest.fn();
  const reenviarConfirmacionMock = jest.fn();
  const aprobarMock = jest.fn();
  const olvidePasswordMock = jest.fn();
  const restablecerPasswordMock = jest.fn();
  const loginConGoogleMock = jest.fn();

  beforeEach(async () => {
    loginMock.mockReset();
    registrarMock.mockReset();
    confirmarMock.mockReset();
    reenviarConfirmacionMock.mockReset();
    aprobarMock.mockReset();
    olvidePasswordMock.mockReset();
    restablecerPasswordMock.mockReset();
    loginConGoogleMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        {
          provide: AuthService,
          useValue: {
            login: loginMock,
            registrar: registrarMock,
            confirmar: confirmarMock,
            reenviarConfirmacion: reenviarConfirmacionMock,
            aprobar: aprobarMock,
            olvidePassword: olvidePasswordMock,
            restablecerPassword: restablecerPasswordMock,
            loginConGoogle: loginConGoogleMock,
          },
        },
      ],
    }).compile();

    controller = module.get<AuthController>(AuthController);
  });

  it('delegates to AuthService.login with the request body credentials', async () => {
    loginMock.mockResolvedValue({ accessToken: 'signed.jwt.token' });

    const result = await controller.login({
      email: 'a@b.com',
      password: 'secret',
    });

    expect(result).toEqual({ accessToken: 'signed.jwt.token' });
    expect(loginMock).toHaveBeenCalledWith('a@b.com', 'secret');
  });

  it('delegates to AuthService.registrar with the request body', async () => {
    registrarMock.mockResolvedValue({ mensaje: 'ok' });

    const result = await controller.registrar({
      email: 'nuevo@b.com',
      password: 'unaPasswordLarga',
    });

    expect(result).toEqual({ mensaje: 'ok' });
    expect(registrarMock).toHaveBeenCalledWith(
      'nuevo@b.com',
      'unaPasswordLarga',
    );
  });

  it('delegates to AuthService.confirmar with the token', async () => {
    confirmarMock.mockResolvedValue({ mensaje: 'confirmado' });

    const result = await controller.confirmar({ token: 'token-abc' });

    expect(result).toEqual({ mensaje: 'confirmado' });
    expect(confirmarMock).toHaveBeenCalledWith('token-abc');
  });

  it('delegates to AuthService.reenviarConfirmacion with the email', async () => {
    reenviarConfirmacionMock.mockResolvedValue({ mensaje: 'ok' });

    const result = await controller.reenviarConfirmacion({
      email: 'a@b.com',
    });

    expect(result).toEqual({ mensaje: 'ok' });
    expect(reenviarConfirmacionMock).toHaveBeenCalledWith('a@b.com');
  });

  it('delegates to AuthService.olvidePassword with the email', async () => {
    olvidePasswordMock.mockResolvedValue({ mensaje: 'ok' });

    const result = await controller.olvidePassword({ email: 'a@b.com' });

    expect(result).toEqual({ mensaje: 'ok' });
    expect(olvidePasswordMock).toHaveBeenCalledWith('a@b.com');
  });

  it('delegates to AuthService.restablecerPassword with the token and new password', async () => {
    restablecerPasswordMock.mockResolvedValue({ mensaje: 'ok' });

    const result = await controller.restablecerPassword({
      token: 'token-abc',
      password: 'unaPasswordNueva',
    });

    expect(result).toEqual({ mensaje: 'ok' });
    expect(restablecerPasswordMock).toHaveBeenCalledWith(
      'token-abc',
      'unaPasswordNueva',
    );
  });

  it('delegates to AuthService.loginConGoogle with the idToken', async () => {
    loginConGoogleMock.mockResolvedValue({ accessToken: 'signed.jwt.token' });

    const result = await controller.loginConGoogle({
      idToken: 'google-id-token',
    });

    expect(result).toEqual({ accessToken: 'signed.jwt.token' });
    expect(loginConGoogleMock).toHaveBeenCalledWith('google-id-token');
  });

  describe('aprobar', () => {
    function fakeResponse() {
      return {
        setHeader: jest.fn(),
        status: jest.fn(),
        send: jest.fn(),
      } as unknown as import('express').Response;
    }

    it('renders a success page when AuthService.aprobar succeeds', async () => {
      aprobarMock.mockResolvedValue({ mensaje: 'Usuario a@b.com aprobado.' });
      const res = fakeResponse();

      await controller.aprobar('token-xyz', res);

      expect(aprobarMock).toHaveBeenCalledWith('token-xyz');
      expect(res.send).toHaveBeenCalledWith(
        expect.stringContaining('Usuario a@b.com aprobado.'),
      );
      expect(res.status).not.toHaveBeenCalled();
    });

    it('renders an error page when AuthService.aprobar throws', async () => {
      aprobarMock.mockRejectedValue(new Error('token inválido'));
      const res = fakeResponse();

      await controller.aprobar('token-malo', res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.send).toHaveBeenCalledWith(
        expect.stringContaining('inválido'),
      );
    });
  });
});
