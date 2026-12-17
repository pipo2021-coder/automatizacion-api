import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly resend: Resend;

  constructor(private readonly configService: ConfigService) {
    this.resend = new Resend(
      this.configService.get<string>('RESEND_API_KEY'),
    );
  }

  async enviarConfirmacionUsuario(
    email: string,
    token: string,
  ): Promise<void> {
    const frontendUrl = this.configService.get<string>('FRONTEND_URL') ?? '';
    const link = `${frontendUrl}/confirmar-correo?token=${token}`;
    await this.enviar(
      email,
      'Confirmá tu correo',
      `<p>Hacé click en el siguiente link para confirmar tu correo:</p><p><a href="${link}">${link}</a></p>`,
    );
  }

  async enviarNotificacionAprobacion(
    emailsAdmin: string[],
    emailUsuarioNuevo: string,
    token: string,
  ): Promise<void> {
    if (emailsAdmin.length === 0) {
      this.logger.warn(
        `No hay administradores para notificar sobre el registro de ${emailUsuarioNuevo}`,
      );
      return;
    }
    const orchestratorPublicUrl =
      this.configService.get<string>('ORCHESTRATOR_PUBLIC_URL') ?? '';
    const link = `${orchestratorPublicUrl}/auth/aprobar?token=${token}`;
    await this.enviar(
      emailsAdmin,
      'Nuevo registro pendiente de aprobación',
      `<p>${emailUsuarioNuevo} confirmó su correo y espera aprobación.</p><p><a href="${link}">Aprobar</a></p>`,
    );
  }

  async enviarRecuperacionPassword(
    email: string,
    token: string,
  ): Promise<void> {
    const frontendUrl = this.configService.get<string>('FRONTEND_URL') ?? '';
    const link = `${frontendUrl}/restablecer-password?token=${token}`;
    await this.enviar(
      email,
      'Recuperá tu contraseña',
      `<p>Hacé click en el siguiente link para elegir una contraseña nueva. Si no pediste esto, ignorá este correo.</p><p><a href="${link}">${link}</a></p><p>Este link vence en 1 hora.</p>`,
    );
  }

  private async enviar(
    to: string | string[],
    subject: string,
    html: string,
  ): Promise<void> {
    const from = this.configService.get<string>('RESEND_FROM_EMAIL') ?? '';
    const { error } = await this.resend.emails.send({
      from,
      to,
      subject,
      html,
    });
    if (error) {
      throw new Error(`No se pudo enviar el mail: ${error.message}`);
    }
  }
}
