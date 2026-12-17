import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { AxiosError } from 'axios';
import { firstValueFrom } from 'rxjs';

type MediaType = 'image' | 'document';

const MIMETYPE_POR_EXTENSION: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.pdf': 'application/pdf',
};

const MIMETYPE_DEFAULT = 'application/octet-stream';

function resolverMimetype(fileName: string): string {
  const extension = fileName
    .slice(fileName.lastIndexOf('.'))
    .toLowerCase();
  return MIMETYPE_POR_EXTENSION[extension] ?? MIMETYPE_DEFAULT;
}

export class EvolutionClientError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
  }
}

@Injectable()
export class EvolutionClient {
  private readonly logger = new Logger(EvolutionClient.name);

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {}

  async enviarTexto(numero: string, texto: string): Promise<void> {
    await this.post(this.buildUrl('sendText'), {
      number: numero,
      text: texto,
    });
  }

  async enviarImagen(
    numero: string,
    archivo: Buffer,
    fileName: string,
    caption?: string,
  ): Promise<void> {
    await this.enviarMedia('image', numero, archivo, fileName, caption);
  }

  async enviarDocumento(
    numero: string,
    archivo: Buffer,
    fileName: string,
    caption?: string,
  ): Promise<void> {
    await this.enviarMedia('document', numero, archivo, fileName, caption);
  }

  private async enviarMedia(
    mediatype: MediaType,
    numero: string,
    archivo: Buffer,
    fileName: string,
    caption?: string,
  ): Promise<void> {
    await this.post(this.buildUrl('sendMedia'), {
      number: numero,
      mediatype,
      mimetype: resolverMimetype(fileName),
      media: archivo.toString('base64'),
      fileName,
      caption,
    });
  }

  private buildUrl(endpoint: 'sendText' | 'sendMedia'): string {
    const baseUrl = this.configService.get<string>('EVOLUTION_API_URL');
    const instancia = this.configService.get<string>(
      'EVOLUTION_INSTANCE_NAME',
    );
    return `${baseUrl}/message/${endpoint}/${instancia}`;
  }

  private async post(url: string, body: Record<string, unknown>): Promise<void> {
    const apiKey = this.configService.get<string>('INSTANCE_API_KEY');
    try {
      await firstValueFrom(
        this.httpService.post(url, body, {
          headers: { apikey: apiKey },
        }),
      );
    } catch (error) {
      const axiosError = error as AxiosError<{ message?: string }>;
      const statusCode = axiosError.response?.status ?? 500;
      const message =
        axiosError.response?.data?.message ??
        axiosError.message ??
        'Error desconocido';
      this.logger.error(`Evolution API falló (${statusCode}): ${message}`);
      throw new EvolutionClientError(message, statusCode);
    }
  }
}
