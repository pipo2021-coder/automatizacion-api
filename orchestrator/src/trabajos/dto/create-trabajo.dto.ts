import { Transform } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
} from 'class-validator';

export class CreateTrabajoDto {
  @IsString()
  @IsNotEmpty()
  contexto: string;

  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  @Transform(({ value }) =>
    typeof value === 'string' ? JSON.parse(value) : value,
  )
  paginasIds: string[];

  // Ausente equivale a 'normal' — ver Trabajo.modo_render.
  @IsOptional()
  @IsIn(['normal', 'ventana'])
  modoRender?: 'normal' | 'ventana';

  // Ausente equivale a 'informal' — ver Trabajo.tono.
  @IsOptional()
  @IsIn(['serio', 'informal'])
  tono?: 'serio' | 'informal';
}
