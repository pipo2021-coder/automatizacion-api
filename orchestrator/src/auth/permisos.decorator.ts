import { SetMetadata } from '@nestjs/common';
import { UsuarioPermiso } from '../usuarios/usuario.schema';

export const PERMISOS_KEY = 'permisos';
export const RequierePermiso = (...permisos: UsuarioPermiso[]) =>
  SetMetadata(PERMISOS_KEY, permisos);
