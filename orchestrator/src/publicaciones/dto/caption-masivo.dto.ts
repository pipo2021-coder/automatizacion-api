import { IsArray, IsIn, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CaptionMasivoDto {
  @IsString()
  @IsNotEmpty()
  caption: string;

  @IsArray()
  @IsString({ each: true })
  hashtags: string[];

  // Ausente equivale a 'informal' — controla si la reescritura por IA usa
  // jerga/acento regional o se mantiene neutral/profesional.
  @IsOptional()
  @IsIn(['serio', 'informal'])
  tono?: 'serio' | 'informal';
}
