import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import { AxiosError } from 'axios';

const JSREPORT_TIMEOUT_MS = 60_000;

// A4 a 96dpi, la medida canónica de los templates de portada.
const A4_ANCHO_PX = 794;
const A4_ALTO_PX = 1123;

export class JsreportClientError extends Error {
  constructor(message: string, public readonly statusCode: number) {
    super(message);
  }
}

@Injectable()
export class JsreportClient {
  private readonly logger = new Logger(JsreportClient.name);

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {}

  // `chrome` acepta opciones extra (márgenes, encabezado/pie con numeración)
  // para documentos de varias páginas como el reporte web; las portadas siguen
  // llamando sin argumentos y salen igual que siempre.
  async renderPdf(html: string, chromeExtra: Record<string, unknown> = {}): Promise<Buffer> {
    return this.render({
      content: html,
      engine: 'handlebars',
      recipe: 'chrome-pdf',
      chrome: { format: 'A4', printBackground: true, ...chromeExtra },
    });
  }

  // A4 a 96dpi — la misma medida contra la que se calibró cada template y a la
  // que cada uno cierra exacto. Se fija el viewport en vez de usar
  // `fullPage: true`: con fullPage, chrome nunca terminaba la captura de una
  // portada real y moría a los 60s del timeout (una página trivial sí salía en
  // 1.4s, así que el síntoma no apuntaba a la portada). Con el viewport fijo,
  // la misma portada sale en 700ms y en 794x1123 clavado — verificado contra el
  // jsreport de producción, no solo en tests.
  async renderJpg(html: string): Promise<Buffer> {
    return this.render({
      content: html,
      engine: 'handlebars',
      recipe: 'chrome-image',
      chromeImage: {
        type: 'jpeg',
        quality: 90,
        fullPage: false,
        viewportWidth: A4_ANCHO_PX,
        viewportHeight: A4_ALTO_PX,
      },
    });
  }

  private async render(template: Record<string, unknown>): Promise<Buffer> {
    const baseUrl = this.configService.get<string>('JSREPORT_URL');
    try {
      const response = await firstValueFrom(
        this.httpService.post(`${baseUrl}/api/report`, { template }, {
          auth: {
            username: this.configService.get<string>('JSREPORT_USERNAME') ?? '',
            password: this.configService.get<string>('JSREPORT_PASSWORD') ?? '',
          },
          responseType: 'arraybuffer',
          timeout: JSREPORT_TIMEOUT_MS,
          maxBodyLength: Infinity,
          maxContentLength: Infinity,
        }),
      );
      return Buffer.from(response.data);
    } catch (error) {
      const axiosError = error as AxiosError;
      const statusCode = axiosError.response?.status ?? 500;
      const message = axiosError.message ?? 'Error desconocido de jsreport';
      this.logger.error(`jsreport falló (${statusCode}): ${message}`);
      throw new JsreportClientError(message, statusCode);
    }
  }
}
