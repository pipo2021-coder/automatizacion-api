import { SetMetadata } from '@nestjs/common';
import { UsuarioRol } from '../usuarios/usuario.schema';

export const ROLES_KEY = 'roles';
export const Roles = (...roles: UsuarioRol[]) => SetMetadata(ROLES_KEY, roles);
