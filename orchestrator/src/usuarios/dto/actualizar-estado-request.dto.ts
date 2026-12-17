import { IsBoolean } from 'class-validator';

export class ActualizarEstadoRequestDto {
  @IsBoolean()
  activo: boolean;
}
