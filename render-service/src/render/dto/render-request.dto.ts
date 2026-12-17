import {
  IsIn,
  IsMongoId,
  IsNotEmpty,
  IsOptional,
  IsString,
  ValidateIf,
} from 'class-validator';

export class RenderRequestDto {
  @ValidateIf((dto: RenderRequestDto) => !dto.imagePath)
  @IsString()
  @IsNotEmpty()
  videoPath?: string;

  @ValidateIf((dto: RenderRequestDto) => !dto.videoPath)
  @IsString()
  @IsNotEmpty()
  imagePath?: string;

  @IsMongoId()
  pageId: string;

  @IsString()
  @IsNotEmpty()
  text: string;

  @IsOptional()
  @IsString()
  subtitle?: string;

  @IsOptional()
  @IsString()
  categoria?: string;

  // Solo tiene efecto cuando el archivo clasifica como no-vertical
  // (horizontal, square o vertical_foto) — ver VENTANA_BUCKET_FOR en
  // geometry.ts. Ausente o 'normal' preserva el comportamiento histórico.
  @IsOptional()
  @IsIn(['normal', 'ventana'])
  modoRender?: 'normal' | 'ventana';
}
