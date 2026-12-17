import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UsuarioPermiso } from '../usuarios/usuario.schema';
import { JwtPayload } from './jwt.strategy';
import { PERMISOS_KEY } from './permisos.decorator';

@Injectable()
export class PermisosGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requeridos = this.reflector.getAllAndOverride<UsuarioPermiso[]>(
      PERMISOS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requeridos || requeridos.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<{ user: JwtPayload }>();
    if (request.user.rol === 'admin') {
      return true;
    }

    // Tokens emitidos antes de este cambio no traen `permisos`, y un
    // payload malformado/no-array (p. ej. un token viejo con otra forma
    // de este campo) tampoco es confiable — ambos casos se tratan como
    // sin permisos (re-loguear los recupera).
    const propios = Array.isArray(request.user?.permisos)
      ? request.user.permisos
      : [];
    if (!requeridos.some((permiso) => propios.includes(permiso))) {
      throw new ForbiddenException('No tenés permiso para esta acción');
    }
    return true;
  }
}
