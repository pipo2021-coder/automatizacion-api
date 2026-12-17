import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { AxiosError } from 'axios';
import FormData from 'form-data';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { firstValueFrom } from 'rxjs';

export class MetaGraphClientError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly graphErrorCode?: number,
    public readonly graphErrorSubcode?: number,
  ) {
    super(message);
  }
}

const CODIGOS_RATE_LIMIT_TRANSITORIOS = new Set([17, 32, 613]);

// Código 9 / subcode 2207042: "content publishing limit reached" — tope fijo
// de Meta de publicaciones por API por cuenta de Instagram en una ventana de
// 24h rolling (100 hoy según la documentación vigente; era 25 cuando se
// implementó esto). No es transitorio en el sentido de "reintentar en
// segundos" (el backoff exponencial de la cola, tope ~20s, no alcanza a que
// la ventana se libere) pero tampoco es un error permanente real de la
// página/token — distinguirlo evita gastar los 3 intentos contra un límite
// que no se va a levantar en ese lapso y permite un mensaje claro para quien
// reintente manualmente más tarde.
const CODIGO_LIMITE_PUBLICACION_INSTAGRAM = 9;
const SUBCODIGO_LIMITE_PUBLICACION_INSTAGRAM = 2207042;

// Código 4: "(#4) Application request limit reached" — límite de llamadas a
// nivel de APP (200/hora × usuarios activos de la app, ventana rolling de 1
// hora, compartido entre TODAS las páginas). Mismo criterio que el código 9:
// el backoff de segundos de la cola nunca alcanza a que una ventana horaria
// se libere, así que reintentar solo quema los intentos (y más llamadas
// contra el presupuesto ya agotado). Visto en producción durante fan-outs
// con Instagram — el poll del contenedor multiplica las llamadas.
const CODIGO_LIMITE_APP = 4;

export function esErrorTransitorio(error: MetaGraphClientError): boolean {
  if (esLimitePublicacionInstagram(error) || esLimiteAppAlcanzado(error)) {
    return false;
  }
  if (error.statusCode === 429 || error.statusCode >= 500) {
    return true;
  }
  if (
    error.graphErrorCode !== undefined &&
    CODIGOS_RATE_LIMIT_TRANSITORIOS.has(error.graphErrorCode)
  ) {
    return true;
  }
  return false;
}

export function esLimitePublicacionInstagram(
  error: MetaGraphClientError,
): boolean {
  return (
    error.graphErrorCode === CODIGO_LIMITE_PUBLICACION_INSTAGRAM &&
    error.graphErrorSubcode === SUBCODIGO_LIMITE_PUBLICACION_INSTAGRAM
  );
}

export function esLimiteAppAlcanzado(error: MetaGraphClientError): boolean {
  return error.graphErrorCode === CODIGO_LIMITE_APP;
}

interface MetaGraphErrorBody {
  error?: { message?: string; code?: number; error_subcode?: number };
}

export type ContenedorStatus =
  | 'IN_PROGRESS'
  | 'FINISHED'
  | 'ERROR'
  | 'EXPIRED'
  | 'PUBLISHED';

@Injectable()
export class MetaGraphClient {
  private readonly logger = new Logger(MetaGraphClient.name);

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {}

  async obtenerTokenDePagina(fbPageId: string): Promise<string> {
    try {
      const response = await firstValueFrom(
        this.httpService.get<{ access_token: string }>(
          `${this.baseUrl()}/${fbPageId}`,
          {
            params: {
              fields: 'access_token',
              access_token: this.systemUserToken(),
            },
          },
        ),
      );
      return response.data.access_token;
    } catch (error) {
      throw this.wrapError(
        error,
        `No se pudo obtener el token de la página ${fbPageId}`,
      );
    }
  }

  async publicarVideoFacebook(
    fbPageId: string,
    pageToken: string,
    filePath: string,
    mensaje: string,
  ): Promise<{ postId: string }> {
    const form = new FormData();
    form.append('source', createReadStream(filePath));
    form.append('description', mensaje);
    form.append('access_token', pageToken);

    try {
      const response = await firstValueFrom(
        this.httpService.post<{ id: string }>(
          `${this.baseUrl()}/${fbPageId}/videos`,
          form,
          { headers: form.getHeaders() },
        ),
      );
      return { postId: response.data.id };
    } catch (error) {
      throw this.wrapError(
        error,
        `No se pudo publicar el video en la página ${fbPageId}`,
      );
    }
  }

  async publicarImagenFacebook(
    fbPageId: string,
    pageToken: string,
    filePath: string,
    mensaje: string,
  ): Promise<{ postId: string }> {
    const form = new FormData();
    form.append('source', createReadStream(filePath));
    form.append('caption', mensaje);
    form.append('access_token', pageToken);

    try {
      const response = await firstValueFrom(
        this.httpService.post<{ post_id: string }>(
          `${this.baseUrl()}/${fbPageId}/photos`,
          form,
          { headers: form.getHeaders() },
        ),
      );
      return { postId: response.data.post_id };
    } catch (error) {
      throw this.wrapError(
        error,
        `No se pudo publicar la imagen en la página ${fbPageId}`,
      );
    }
  }

  async iniciarReelFacebook(
    fbPageId: string,
    pageToken: string,
  ): Promise<{ videoId: string; uploadUrl: string }> {
    try {
      const response = await firstValueFrom(
        this.httpService.post<{ video_id: string; upload_url: string }>(
          `${this.baseUrl()}/${fbPageId}/video_reels`,
          null,
          { params: { upload_phase: 'start', access_token: pageToken } },
        ),
      );
      return {
        videoId: response.data.video_id,
        uploadUrl: response.data.upload_url,
      };
    } catch (error) {
      throw this.wrapError(
        error,
        `No se pudo iniciar el reel en la página ${fbPageId}`,
      );
    }
  }

  async subirArchivoReelFacebook(
    uploadUrl: string,
    pageToken: string,
    filePath: string,
  ): Promise<void> {
    try {
      const { size } = await stat(filePath);
      await firstValueFrom(
        this.httpService.post(uploadUrl, createReadStream(filePath), {
          headers: {
            Authorization: `OAuth ${pageToken}`,
            offset: '0',
            file_size: String(size),
            'Content-Length': String(size),
            'Content-Type': 'application/octet-stream',
          },
        }),
      );
    } catch (error) {
      throw this.wrapError(
        error,
        `No se pudo subir el archivo del reel a ${uploadUrl}`,
      );
    }
  }

  async finalizarReelFacebook(
    fbPageId: string,
    videoId: string,
    pageToken: string,
    mensaje: string,
  ): Promise<{ postId: string }> {
    try {
      await firstValueFrom(
        this.httpService.post(`${this.baseUrl()}/${fbPageId}/video_reels`, null, {
          params: {
            video_id: videoId,
            upload_phase: 'finish',
            video_state: 'PUBLISHED',
            description: mensaje,
            access_token: pageToken,
          },
        }),
      );
      return { postId: videoId };
    } catch (error) {
      throw this.wrapError(error, `No se pudo finalizar el reel ${videoId}`);
    }
  }

  async crearContenedorInstagram(
    igBusinessId: string,
    pageToken: string,
    mediaUrl: string,
    mensaje: string,
    tipo: 'video' | 'imagen',
    tipoPublicacion: 'post' | 'reel',
  ): Promise<{ containerId: string }> {
    const params: Record<string, string> = {
      caption: mensaje,
      access_token: pageToken,
    };
    if (tipo === 'video') {
      params.media_type = tipoPublicacion === 'reel' ? 'REELS' : 'VIDEO';
      params.video_url = mediaUrl;
    } else {
      params.image_url = mediaUrl;
    }

    try {
      const response = await firstValueFrom(
        this.httpService.post<{ id: string }>(
          `${this.baseUrl()}/${igBusinessId}/media`,
          null,
          { params },
        ),
      );
      return { containerId: response.data.id };
    } catch (error) {
      throw this.wrapError(
        error,
        `No se pudo crear el contenedor de Instagram para ${igBusinessId}`,
      );
    }
  }

  async consultarEstadoContenedor(
    containerId: string,
    pageToken: string,
  ): Promise<{ status: ContenedorStatus }> {
    try {
      const response = await firstValueFrom(
        this.httpService.get<{ status_code: ContenedorStatus }>(
          `${this.baseUrl()}/${containerId}`,
          { params: { fields: 'status_code', access_token: pageToken } },
        ),
      );
      return { status: response.data.status_code };
    } catch (error) {
      throw this.wrapError(
        error,
        `No se pudo consultar el estado del contenedor ${containerId}`,
      );
    }
  }

  async publicarContenedorInstagram(
    igBusinessId: string,
    pageToken: string,
    containerId: string,
  ): Promise<{ postId: string }> {
    try {
      const response = await firstValueFrom(
        this.httpService.post<{ id: string }>(
          `${this.baseUrl()}/${igBusinessId}/media_publish`,
          null,
          { params: { creation_id: containerId, access_token: pageToken } },
        ),
      );
      return { postId: response.data.id };
    } catch (error) {
      throw this.wrapError(error, `No se pudo publicar el contenedor ${containerId}`);
    }
  }

  // El id que devuelve media_publish es el media id interno, no sirve para
  // armar una URL navegable directo (a diferencia de Facebook, no es el
  // shortcode del post) — hace falta esta llamada extra para el link real.
  async obtenerPermalinkInstagram(
    mediaId: string,
    pageToken: string,
  ): Promise<string> {
    try {
      const response = await firstValueFrom(
        this.httpService.get<{ permalink: string }>(
          `${this.baseUrl()}/${mediaId}`,
          { params: { fields: 'permalink', access_token: pageToken } },
        ),
      );
      return response.data.permalink;
    } catch (error) {
      throw this.wrapError(
        error,
        `No se pudo obtener el permalink de ${mediaId}`,
      );
    }
  }

  async eliminarPublicacion(objectId: string, pageToken: string): Promise<void> {
    try {
      await firstValueFrom(
        this.httpService.delete(`${this.baseUrl()}/${objectId}`, {
          params: { access_token: pageToken },
        }),
      );
    } catch (error) {
      throw this.wrapError(error, `No se pudo eliminar la publicación ${objectId}`);
    }
  }

  private baseUrl(): string {
    const version =
      this.configService.get<string>('META_GRAPH_API_VERSION') ?? 'v21.0';
    return `https://graph.facebook.com/${version}`;
  }

  private systemUserToken(): string {
    return this.configService.get<string>('META_SYSTEM_USER_TOKEN') ?? '';
  }

  private wrapError(error: unknown, context: string): MetaGraphClientError {
    const axiosError = error as AxiosError<MetaGraphErrorBody>;
    const statusCode = axiosError.response?.status ?? 500;
    const graphError = axiosError.response?.data?.error;
    const message = graphError?.message ?? axiosError.message ?? 'Error desconocido';
    if (!graphError && axiosError.response?.data !== undefined) {
      // rupload.facebook.com (usado en el flujo de Reels) no responde con el
      // formato estándar {error:{message,code}} del resto de Graph API — sin
      // esto, el motivo real del fallo se pierde detrás del mensaje genérico
      // de Axios ("Request failed with status code N").
      this.logger.error(
        `${context}: respuesta sin el formato estándar de Graph API, cuerpo crudo: ${JSON.stringify(axiosError.response.data)}`,
      );
    }
    this.logger.error(`${context}: ${message}`);
    return new MetaGraphClientError(
      message,
      statusCode,
      graphError?.code,
      graphError?.error_subcode,
    );
  }
}
