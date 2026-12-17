import { IsBoolean } from 'class-validator';

export class ActualizarFuenteProxyDto {
  @IsBoolean()
  activa: boolean;
}
