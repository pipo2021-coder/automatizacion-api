import { IsArray, IsBoolean, IsIn, IsOptional, IsString } from 'class-validator';

export class EditarDestinoDto {
  @IsOptional()
  @IsString()
  caption?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  hashtags?: string[];

  @IsOptional()
  @IsBoolean()
  incluido?: boolean;

  @IsOptional()
  @IsIn(['post', 'reel'])
  tipo_publicacion?: 'post' | 'reel';
}
