import {
  Body,
  Controller,
  HttpException,
  Param,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { cifrar } from './wordpress-credenciales.util';
import { ActualizarWordpressCredencialesDto } from './dto/actualizar-wordpress-credenciales.dto';
import {
  WordpressCredencialesClient,
  WordpressCredencialesClientError,
} from './wordpress-credenciales-client';

@Controller('paginas')
@UseGuards(JwtAuthGuard, RolesGuard)
export class WordpressCredencialesController {
  constructor(
    private readonly wordpressCredencialesClient: WordpressCredencialesClient,
    private readonly configService: ConfigService,
  ) {}

  @Patch(':id/wordpress')
  @Roles('admin')
  async actualizar(
    @Param('id') id: string,
    @Body() dto: ActualizarWordpressCredencialesDto,
  ): Promise<{ paginaId: string; wordpress_url: string; wordpress_usuario: string }> {
    const clave = this.configService.get<string>('WORDPRESS_CREDENTIALS_ENCRYPTION_KEY') ?? '';
    const appPasswordCifrado = cifrar(dto.wordpress_app_password, clave);

    try {
      await this.wordpressCredencialesClient.actualizar(id, {
        wordpress_url: dto.wordpress_url,
        wordpress_usuario: dto.wordpress_usuario,
        wordpress_app_password_cifrado: appPasswordCifrado,
      });
    } catch (error) {
      if (error instanceof WordpressCredencialesClientError) {
        throw new HttpException(error.message, error.statusCode);
      }
      throw error;
    }

    return {
      paginaId: id,
      wordpress_url: dto.wordpress_url,
      wordpress_usuario: dto.wordpress_usuario,
    };
  }
}
