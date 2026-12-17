import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class ActualizarColumnaDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  columnista_id?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  titulo?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  cuerpo_html?: string;

  @IsOptional()
  @IsString()
  extracto?: string;
}
