import { IsIn } from 'class-validator';

export class DecideRenderDto {
  @IsIn(['aceptado', 'descartado', 'guardado'])
  estado: 'aceptado' | 'descartado' | 'guardado';
}
