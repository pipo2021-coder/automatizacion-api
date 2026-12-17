import { IsNotEmpty, IsString } from 'class-validator';

export class ActualizarWordpressCredencialesDto {
  @IsString()
  @IsNotEmpty()
  wordpress_url: string;

  @IsString()
  @IsNotEmpty()
  wordpress_usuario: string;

  // Texto plano — se cifra en el controller antes de proxear a render-service.
  @IsString()
  @IsNotEmpty()
  wordpress_app_password: string;
}
