import {
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
} from 'class-validator';

export class CreateTrabajoDesdeUrlDto {
  @IsUrl({ require_protocol: true })
  url: string;

  @IsString()
  @IsNotEmpty()
  contexto: string;

  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  paginasIds: string[];

  @IsOptional()
  @IsIn(['normal', 'ventana'])
  modoRender?: 'normal' | 'ventana';

  @IsOptional()
  @IsIn(['serio', 'informal'])
  tono?: 'serio' | 'informal';
}
