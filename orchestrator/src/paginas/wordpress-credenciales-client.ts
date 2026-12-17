import { HttpService } from '@nestjs/axios';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AxiosError } from 'axios';
import { firstValueFrom } from 'rxjs';

export class WordpressCredencialesClientError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
  }
}

export interface ActualizarWordpressCredencialesDatos {
  wordpress_url: string;
  wordpress_usuario: string;
  wordpress_app_password_cifrado: string;
}

@Injectable()
export class WordpressCredencialesClient {
  private readonly logger = new Logger(WordpressCredencialesClient.name);

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {}

  async actualizar(
    paginaId: string,
    datos: ActualizarWordpressCredencialesDatos,
  ): Promise<void> {
    const baseUrl = this.configService.get<string>('RENDER_SERVICE_URL');
    try {
      await firstValueFrom(
        this.httpService.patch(`${baseUrl}/paginas/${paginaId}/wordpress`, datos),
      );
    } catch (error) {
      const axiosError = error as AxiosError<{ message?: string }>;
      const statusCode = axiosError.response?.status ?? 500;
      const message =
        axiosError.response?.data?.message ?? axiosError.message ?? 'Error desconocido';
      this.logger.error(`render-service falló (${statusCode}): ${message}`);
      throw new WordpressCredencialesClientError(
        Array.isArray(message) ? message.join(', ') : message,
        statusCode,
      );
    }
  }
}
