import { IsBoolean, IsNotEmpty, IsString } from 'class-validator';

export class ActualizarConfigDto {
  @IsString() @IsNotEmpty() template_slug: string;
  @IsBoolean() activa: boolean;
}
