import { HttpService } from '@nestjs/axios';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

export class FuentesClientError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
  }
}

@Injectable()
export class FuentesClient {
  private readonly logger = new Logger(FuentesClient.name);

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {}

  private get baseUrl(): string {
    return (
      this.configService.get<string>('NEWS_SCRAPER_URL') ??
      'http://localhost:3200'
    );
  }

  private async request<T>(promesa: Promise<{ data: T }>): Promise<T> {
    try {
      return (await promesa).data;
    } catch (error: any) {
      const status = error?.response?.status ?? 502;
      const mensaje =
        error?.response?.data?.message ??
        'El servicio de scraping no respondió';
      this.logger.error(
        `news-scraper-service falló (${status}): ${error?.message ?? mensaje}`,
      );
      throw new FuentesClientError(
        Array.isArray(mensaje) ? mensaje.join('; ') : mensaje,
        status,
      );
    }
  }

  listar(): Promise<unknown[]> {
    return this.request(
      firstValueFrom(this.httpService.get(`${this.baseUrl}/fuentes`)),
    );
  }

  actualizar(id: string, cambios: { activa: boolean }): Promise<unknown> {
    return this.request(
      firstValueFrom(
        this.httpService.patch(`${this.baseUrl}/fuentes/${id}`, cambios),
      ),
    );
  }

  correr(id: string): Promise<unknown> {
    return this.request(
      firstValueFrom(
        this.httpService.post(
          `${this.baseUrl}/fuentes/${id}/correr`,
          {},
          { timeout: 120_000 },
        ),
      ),
    );
  }
}
