import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import { MailService } from '../mail/mail.service';
import { UsuariosService } from '../usuarios/usuarios.service';
import { UsuarioDocument } from '../usuarios/usuario.schema';
import { hashPassword, verifyPassword } from './password';
import { verificarIdTokenGoogle } from './google-token-verifier';

export interface LoginResult {
  accessToken: string;
}

export interface MensajeResult {
  mensaje: string;
}

const TOKEN_CONFIRMACION_VENCE_MS = 24 * 60 * 60 * 1000;
const TOKEN_RESET_PASSWORD_VENCE_MS = 60 * 60 * 1000;
const MENSAJE_REENVIO_GENERICO =
  'Si el correo está registrado, vas a recibir un mail de confirmación en breve.';
const MENSAJE_OLVIDE_PASSWORD_GENERICO =
  'Si el correo está registrado, vas a recibir un mail para recuperar tu contraseña en breve.';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly usuariosService: UsuariosService,
    private readonly jwtService: JwtService,
    private readonly mailService: MailService,
  ) {}

  async login(email: string, password: string): Promise<LoginResult> {
    const usuario = await this.usuariosService.findByEmail(email);
    if (!usuario) {
      throw new UnauthorizedException('Credenciales inválidas');
    }

    if (!usuario.password_hash) {
      // Google-only account, no password login available
      throw new UnauthorizedException('Credenciales inválidas');
    }

    const passwordMatches = await verifyPassword(
      password,
      usuario.password_hash,
    );
    if (!passwordMatches) {
      throw new UnauthorizedException('Credenciales inválidas');
    }

    if (!usuario.activo) {
      throw new ForbiddenException('Tu cuenta fue desactivada.');
    }
    if (!usuario.email_confirmado) {
      throw new ForbiddenException(
        'Confirmá tu correo antes de iniciar sesión.',
      );
    }
    if (!usuario.aprobado) {
      throw new ForbiddenException(
        'Tu cuenta todavía no fue aprobada por un administrador.',
      );
    }

    const accessToken = await this.jwtService.signAsync({
      sub: usuario.id,
      email: usuario.email,
      rol: usuario.rol,
      permisos: usuario.permisos ?? [],
    });

    return { accessToken };
  }

  async registrar(email: string, password: string): Promise<MensajeResult> {
    const existente = await this.usuariosService.findByEmail(email);

    if (existente) {
      if (!existente.email_confirmado) {
        await this.enviarConfirmacion(existente);
        return { mensaje: MENSAJE_REENVIO_GENERICO };
      }
      if (!existente.aprobado) {
        return {
          mensaje:
            'Tu cuenta ya fue confirmada y está esperando aprobación de un administrador.',
        };
      }
      throw new ConflictException('Ya existe una cuenta con este email.');
    }

    const passwordHash = await hashPassword(password);
    const token = randomUUID();
    const vence = new Date(Date.now() + TOKEN_CONFIRMACION_VENCE_MS);

    try {
      await this.mailService.enviarConfirmacionUsuario(email, token);
    } catch {
      throw new BadGatewayException(
        'No se pudo enviar el correo de confirmación. Intentá de nuevo en unos minutos.',
      );
    }

    await this.usuariosService.crear(email, passwordHash, token, vence);

    return { mensaje: MENSAJE_REENVIO_GENERICO };
  }

  async confirmar(token: string): Promise<MensajeResult> {
    const usuario = await this.usuariosService.findByTokenConfirmacion(token);
    if (
      !usuario ||
      !usuario.token_confirmacion_vence ||
      usuario.token_confirmacion_vence.getTime() < Date.now()
    ) {
      throw new BadRequestException(
        'El token de confirmación es inválido o venció. Pedí uno nuevo.',
      );
    }

    usuario.email_confirmado = true;
    usuario.token_confirmacion = undefined;
    usuario.token_confirmacion_vence = undefined;
    await this.usuariosService.guardar(usuario);

    await this.notificarAdmins(usuario);

    return {
      mensaje:
        'Correo confirmado. Tu cuenta espera aprobación de un administrador.',
    };
  }

  async aprobar(token: string): Promise<MensajeResult> {
    const usuario = await this.usuariosService.findByTokenAprobacion(token);
    if (!usuario) {
      throw new BadRequestException('El token de aprobación es inválido.');
    }

    usuario.aprobado = true;
    usuario.token_aprobacion = undefined;
    await this.usuariosService.guardar(usuario);

    return { mensaje: `Usuario ${usuario.email} aprobado.` };
  }

  async reenviarConfirmacion(email: string): Promise<MensajeResult> {
    const usuario = await this.usuariosService.findByEmail(email);
    if (usuario && !usuario.email_confirmado) {
      try {
        await this.enviarConfirmacion(usuario);
      } catch (error) {
        this.logger.error(
          `No se pudo reenviar el correo de confirmación a ${usuario.email}`,
          error instanceof Error ? error.stack : undefined,
        );
      }
    }
    return { mensaje: MENSAJE_REENVIO_GENERICO };
  }

  async olvidePassword(email: string): Promise<MensajeResult> {
    const usuario = await this.usuariosService.findByEmail(email);
    // Igual que reenviarConfirmacion: nunca revela si el email existe, y un
    // fallo al enviar el mail se loguea pero no cambia la respuesta — best
    // effort, no es motivo para filtrar existencia de la cuenta.
    if (usuario) {
      const token = randomUUID();
      const vence = new Date(Date.now() + TOKEN_RESET_PASSWORD_VENCE_MS);
      try {
        await this.mailService.enviarRecuperacionPassword(email, token);
        usuario.token_reset_password = token;
        usuario.token_reset_password_vence = vence;
        await this.usuariosService.guardar(usuario);
      } catch (error) {
        this.logger.error(
          `No se pudo enviar el correo de recuperación de contraseña a ${usuario.email}`,
          error instanceof Error ? error.stack : undefined,
        );
      }
    }
    return { mensaje: MENSAJE_OLVIDE_PASSWORD_GENERICO };
  }

  async restablecerPassword(
    token: string,
    nuevaPassword: string,
  ): Promise<MensajeResult> {
    const usuario = await this.usuariosService.findByTokenResetPassword(token);
    if (
      !usuario ||
      !usuario.token_reset_password_vence ||
      usuario.token_reset_password_vence.getTime() < Date.now()
    ) {
      throw new BadRequestException(
        'El link de recuperación es inválido o venció. Pedí uno nuevo.',
      );
    }

    usuario.password_hash = await hashPassword(nuevaPassword);
    usuario.token_reset_password = undefined;
    usuario.token_reset_password_vence = undefined;
    await this.usuariosService.guardar(usuario);

    return { mensaje: 'Contraseña actualizada. Ya podés iniciar sesión.' };
  }

  async loginConGoogle(idToken: string): Promise<LoginResult> {
    let payload;
    try {
      payload = await verificarIdTokenGoogle(idToken);
    } catch {
      throw new UnauthorizedException('Credenciales inválidas');
    }
    if (!payload.emailVerified) {
      throw new UnauthorizedException('Credenciales inválidas');
    }

    let usuario = await this.usuariosService.findByGoogleId(payload.googleId);

    if (!usuario) {
      const existente = await this.usuariosService.findByEmail(
        payload.email,
      );
      if (!existente) {
        usuario = await this.usuariosService.crearPorGoogle(
          payload.email,
          payload.googleId,
        );
        await this.notificarAdmins(usuario);
      } else {
        existente.google_id = payload.googleId;
        existente.email_confirmado = true;
        usuario = await this.usuariosService.guardar(existente);
      }
    }

    if (!usuario.activo) {
      throw new ForbiddenException('Tu cuenta fue desactivada.');
    }
    if (!usuario.email_confirmado) {
      throw new ForbiddenException(
        'Confirmá tu correo antes de iniciar sesión.',
      );
    }
    if (!usuario.aprobado) {
      throw new ForbiddenException(
        'Tu cuenta todavía no fue aprobada por un administrador.',
      );
    }

    const accessToken = await this.jwtService.signAsync({
      sub: usuario.id,
      email: usuario.email,
      rol: usuario.rol,
      permisos: usuario.permisos ?? [],
    });

    return { accessToken };
  }

  private async enviarConfirmacion(usuario: UsuarioDocument): Promise<void> {
    const token = randomUUID();
    const vence = new Date(Date.now() + TOKEN_CONFIRMACION_VENCE_MS);
    try {
      await this.mailService.enviarConfirmacionUsuario(usuario.email, token);
    } catch {
      throw new BadGatewayException(
        'No se pudo enviar el correo de confirmación. Intentá de nuevo en unos minutos.',
      );
    }
    usuario.token_confirmacion = token;
    usuario.token_confirmacion_vence = vence;
    await this.usuariosService.guardar(usuario);
  }

  private async notificarAdmins(usuario: UsuarioDocument): Promise<void> {
    try {
      const admins = await this.usuariosService.listarAdmins();
      const token = randomUUID();
      await this.mailService.enviarNotificacionAprobacion(
        admins.map((admin) => admin.email),
        usuario.email,
        token,
      );
      usuario.token_aprobacion = token;
      await this.usuariosService.guardar(usuario);
    } catch (error) {
      this.logger.error(
        `No se pudo notificar a los administradores sobre el registro de ${usuario.email}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }
}
