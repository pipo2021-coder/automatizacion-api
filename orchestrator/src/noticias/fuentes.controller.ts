import {
  Body,
  Controller,
  Get,
  HttpException,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { FuentesClient, FuentesClientError } from './fuentes-client';
import { ActualizarFuenteProxyDto } from './dto/actualizar-fuente-proxy.dto';

@Controller('noticias/fuentes')
@UseGuards(JwtAuthGuard, RolesGuard)
export class FuentesController {
  constructor(private readonly fuentesClient: FuentesClient) {}

  @Get()
  @Roles('admin')
  async listar() {
    return this.traducir(() => this.fuentesClient.listar());
  }

  @Patch(':id')
  @Roles('admin')
  async actualizar(
    @Param('id') id: string,
    @Body() dto: ActualizarFuenteProxyDto,
  ) {
    return this.traducir(() => this.fuentesClient.actualizar(id, dto));
  }

  @Post(':id/correr')
  @Roles('admin')
  async correr(@Param('id') id: string) {
    return this.traducir(() => this.fuentesClient.correr(id));
  }

  private async traducir<T>(operacion: () => Promise<T>): Promise<T> {
    try {
      return await operacion();
    } catch (error) {
      if (error instanceof FuentesClientError) {
        throw new HttpException(error.message, error.statusCode);
      }
      throw error;
    }
  }
}
