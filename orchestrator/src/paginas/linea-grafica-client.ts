import { HttpService } from '@nestjs/axios';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AxiosError } from 'axios';
import FormData from 'form-data';
import { firstValueFrom } from 'rxjs';

export interface LineaGraficaResultado {
  paginaId: string;
  formatosHabilitados: string[];
  formatosIncompletos: string[];
  advertencias: string[];
  fontPath: string;
  fontPreviewBase64: string;
}

export class LineaGraficaClientError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
  }
}

@Injectable()
export class LineaGraficaClient {
  private readonly logger = new Logger(LineaGraficaClient.name);

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {}

  async subir(
    paginaId: string,
    archivo: Express.Multer.File,
  ): Promise<LineaGraficaResultado> {
    const baseUrl = this.configService.get<string>('RENDER_SERVICE_URL');
    const form = new FormData();
    form.append('archivo', archivo.buffer, {
      filename: archivo.originalname,
      contentType: archivo.mimetype,
    });

    try {
      const response = await firstValueFrom(
        this.httpService.post<LineaGraficaResultado>(
          `${baseUrl}/paginas/${paginaId}/linea-grafica`,
          form,
          { headers: form.getHeaders(), maxBodyLength: Infinity },
        ),
      );
      return response.data;
    } catch (error) {
      const axiosError = error as AxiosError<{ message?: string }>;
      const statusCode = axiosError.response?.status ?? 500;
      const message =
        axiosError.response?.data?.message ??
        axiosError.message ??
        'Error desconocido';
      this.logger.error(`render-service falló (${statusCode}): ${message}`);
      throw new LineaGraficaClientError(
        Array.isArray(message) ? message.join(', ') : message,
        statusCode,
      );
    }
  }
}
