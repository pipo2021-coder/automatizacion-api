import { IsBoolean } from 'class-validator';

export class ActualizarFuenteDto {
  @IsBoolean()
  activa: boolean;
}
