import { IsArray, IsIn } from 'class-validator';
import { UsuarioPermiso } from '../usuario.schema';

export class ActualizarPermisosRequestDto {
  @IsArray()
  @IsIn(['prensa', 'render'], { each: true })
  permisos: UsuarioPermiso[];
}
