import { IsIn, IsInt, IsMongoId, Min, ValidateIf } from 'class-validator';

export type AccionSlot = 'fijar' | 'mover' | 'liberar' | 'quitar';

export class AccionSlotDto {
  @IsIn(['fijar', 'mover', 'liberar', 'quitar'])
  accion: AccionSlot;

  @ValidateIf((o: AccionSlotDto) => o.accion !== 'mover')
  @IsInt()
  @Min(1)
  posicion?: number;

  @ValidateIf((o: AccionSlotDto) => o.accion === 'fijar')
  @IsMongoId()
  nota_prensa_id?: string;

  @ValidateIf((o: AccionSlotDto) => o.accion === 'mover')
  @IsInt()
  @Min(1)
  posicion_origen?: number;

  @ValidateIf((o: AccionSlotDto) => o.accion === 'mover')
  @IsInt()
  @Min(1)
  posicion_destino?: number;
}
