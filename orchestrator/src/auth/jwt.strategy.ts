import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { UsuarioPermiso, UsuarioRol } from '../usuarios/usuario.schema';

export interface JwtPayload {
  sub: string;
  email: string;
  rol: UsuarioRol;
  // Opcional: tokens emitidos antes de este cambio no lo traen —
  // PermisosGuard lo trata como [].
  permisos?: UsuarioPermiso[];
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(configService: ConfigService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.get<string>('JWT_SECRET') ?? '',
    });
  }

  validate(payload: JwtPayload): JwtPayload {
    return payload;
  }
}
