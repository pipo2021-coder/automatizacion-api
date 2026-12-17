import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { AxiosError } from 'axios';
import { firstValueFrom } from 'rxjs';

export interface RenderRequest {
  videoPath?: string;
  imagePath?: string;
  pageId: string;
  text: string;
  subtitle?: string;
  categoria?: string;
  modoRender?: 'normal' | 'ventana';
}

export interface RenderClientResult {
  outputPath: string;
}

export class RenderClientError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
  }
}

@Injectable()
export class RenderClient {
  private readonly logger = new Logger(RenderClient.name);

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {}

  async render(request: RenderRequest): Promise<RenderClientResult> {
    const baseUrl = this.configService.get<string>('RENDER_SERVICE_URL');
    try {
      const response = await firstValueFrom(
        this.httpService.post<RenderClientResult>(`${baseUrl}/render`, request),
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
      throw new RenderClientError(message, statusCode);
    }
  }
}
