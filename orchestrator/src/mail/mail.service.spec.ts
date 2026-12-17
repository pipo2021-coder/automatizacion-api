import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { MailService } from './mail.service';

const sendMock = jest.fn();

jest.mock('resend', () => ({
  Resend: jest.fn().mockImplementation(() => ({
    emails: { send: sendMock },
  })),
}));

describe('MailService', () => {
  let service: MailService;
  let loggerWarnSpy: jest.SpyInstance;
  const configGetMock = jest.fn();

  const configValues: Record<string, string> = {
    RESEND_API_KEY: 'resend-api-key',
    RESEND_FROM_EMAIL: 'no-reply@example.com',
    FRONTEND_URL: 'http://localhost:4200',
    ORCHESTRATOR_PUBLIC_URL: 'https://orchestrator.example.com',
  };

  beforeEach(async () => {
    sendMock
      .mockReset()
      .mockResolvedValue({ data: { id: 'email-1' }, error: null });
    configGetMock
      .mockReset()
      .mockImplementation((key: string) => configValues[key]);
    loggerWarnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MailService,
        { provide: ConfigService, useValue: { get: configGetMock } },
      ],
    }).compile();

    service = module.get<MailService>(MailService);
  });

  afterEach(() => {
    loggerWarnSpy.mockRestore();
  });

  describe('enviarConfirmacionUsuario', () => {
    it('sends an email with a link built from FRONTEND_URL and the token', async () => {
      await service.enviarConfirmacionUsuario('nuevo@b.com', 'token-abc');

      expect(sendMock).toHaveBeenCalledWith({
        from: 'no-reply@example.com',
        to: 'nuevo@b.com',
        subject: 'Confirmá tu correo',
        html: expect.stringContaining(
          'http://localhost:4200/confirmar-correo?token=token-abc',
        ),
      });
    });

    it('throws when Resend returns an error', async () => {
      sendMock.mockResolvedValue({
        data: null,
        error: { message: 'dominio no verificado' },
      });

      await expect(
        service.enviarConfirmacionUsuario('nuevo@b.com', 'token-abc'),
      ).rejects.toThrow('dominio no verificado');
    });
  });

  describe('enviarNotificacionAprobacion', () => {
    it('sends an email to all admin addresses with a link built from ORCHESTRATOR_PUBLIC_URL and the token', async () => {
      await service.enviarNotificacionAprobacion(
        ['admin1@b.com', 'admin2@b.com'],
        'nuevo@b.com',
        'token-xyz',
      );

      expect(sendMock).toHaveBeenCalledWith({
        from: 'no-reply@example.com',
        to: ['admin1@b.com', 'admin2@b.com'],
        subject: 'Nuevo registro pendiente de aprobación',
        html: expect.stringContaining(
          'https://orchestrator.example.com/auth/aprobar?token=token-xyz',
        ),
      });
    });

    it('logs a warning and does not call Resend when there are no admins to notify', async () => {
      await service.enviarNotificacionAprobacion([], 'nuevo@b.com', 'token-xyz');

      expect(sendMock).not.toHaveBeenCalled();
      expect(loggerWarnSpy).toHaveBeenCalledWith(
        expect.stringContaining('nuevo@b.com'),
      );
    });
  });

  describe('enviarRecuperacionPassword', () => {
    it('sends an email with a link built from FRONTEND_URL and the token', async () => {
      await service.enviarRecuperacionPassword('a@b.com', 'token-abc');

      expect(sendMock).toHaveBeenCalledWith({
        from: 'no-reply@example.com',
        to: 'a@b.com',
        subject: 'Recuperá tu contraseña',
        html: expect.stringContaining(
          'http://localhost:4200/restablecer-password?token=token-abc',
        ),
      });
    });

    it('throws when Resend returns an error', async () => {
      sendMock.mockResolvedValue({
        data: null,
        error: { message: 'dominio no verificado' },
      });

      await expect(
        service.enviarRecuperacionPassword('a@b.com', 'token-abc'),
      ).rejects.toThrow('dominio no verificado');
    });
  });
});
