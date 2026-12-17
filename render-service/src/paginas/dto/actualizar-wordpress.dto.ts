import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class ActualizarWordpressDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  wordpress_url?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  wordpress_usuario?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  wordpress_app_password_cifrado?: string;
}
