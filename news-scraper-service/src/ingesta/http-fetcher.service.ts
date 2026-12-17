import { Injectable } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';

export const USER_AGENT = 'AutomatizacionBot/1.0';
const TIMEOUT_MS = 15_000;

@Injectable()
export class HttpFetcher {
  constructor(private readonly httpService: HttpService) {}

  async getTexto(url: string): Promise<string> {
    const respuesta = await firstValueFrom(
      this.httpService.get<string>(url, {
        timeout: TIMEOUT_MS,
        responseType: 'text',
        headers: { 'User-Agent': USER_AGENT },
        maxRedirects: 5,
      }),
    );
    return respuesta.data;
  }

  async getJson(url: string): Promise<unknown> {
    const respuesta = await firstValueFrom(
      this.httpService.get(url, {
        timeout: TIMEOUT_MS,
        responseType: 'json',
        headers: { 'User-Agent': USER_AGENT },
        maxRedirects: 5,
      }),
    );
    return respuesta.data;
  }
}
