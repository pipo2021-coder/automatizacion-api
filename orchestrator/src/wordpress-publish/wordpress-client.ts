import { HttpService } from '@nestjs/axios';
import { Injectable, Logger } from '@nestjs/common';
import { AxiosError } from 'axios';
import FormData from 'form-data';
import { createReadStream } from 'node:fs';
import { basename } from 'node:path';
import { firstValueFrom } from 'rxjs';
import { WordpressSitio } from '../paginas/wordpress-credenciales.util';

// Sin timeout explícito axios espera indefinidamente. Un solo sitio colgado
// detrás de Cloudflare (el ~25% de UND_ERR_CONNECT_TIMEOUT ya documentado)
// bloqueaba el borrado entero de una columna más allá de los 300s de nginx: el
// browser veía un 504 mientras el backend seguía trabajando. Va por request y
// no en el HttpModule para no acortarle el tiempo a `subirMedia`, que
// legítimamente tarda con imágenes grandes.
const TIMEOUT_BORRADO_MS = 20_000;

// Subir la imagen es la única llamada que legítimamente tarda (la foto viaja
// entera), así que tiene su propio presupuesto, más generoso que el resto.
// Pero SIN LÍMITE no puede quedar: un sitio que no contesta retenía uno de los
// 3 workers de la cola hasta que el sistema operativo se rendía, y con eso los
// destinos se apilaban en `publicando` durante minutos (visto en producción el
// 2026-09-01: 27 destinos a la vez con concurrency 3).
const TIMEOUT_SUBIDA_MS = 90_000;

// Todo lo demás son requests chicos contra el REST de WordPress.
const TIMEOUT_ESTANDAR_MS = 30_000;

// Un sitio que no contesta no devuelve ninguna respuesta HTTP. Se le da un
// código propio en vez de dejarlo caer en el `?? 500` de `wrapError`, donde
// quedaba indistinguible de un 500 real del servidor. Sigue siendo 5xx a
// propósito: `esErrorTransitorio` lo trata como reintentable, y los reintentos
// funcionan — en producción 41.365 destinos terminaron publicados contra 173
// en error. Lo que estaba mal no era reintentar, era esperar para siempre.
const SIN_RESPUESTA_HTTP = 503;

// `??` solo sustituye null/undefined, NO la cadena vacía: por eso un error sin
// mensaje dejaba el log de producción cortado en "No se pudo subir la imagen a
// X: " y ese mismo vacío terminaba guardado en `Destino.error_message`, donde
// la pantalla no le decía nada a quien iba a reintentar.
function primerTextoUtil(...candidatos: (string | undefined)[]): string | undefined {
  return candidatos.find((c) => typeof c === 'string' && c.trim().length > 0);
}

export class WordpressClientError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
  }
}

export function esErrorTransitorio(error: WordpressClientError): boolean {
  return error.statusCode === 429 || error.statusCode >= 500;
}

interface WordpressErrorBody {
  message?: string;
  code?: string;
  data?: { term_id?: number };
}

interface WordpressPostResponse {
  id: number;
  link: string;
}

interface WordpressCategoria {
  id: number;
  slug: string;
}

export interface DatosPost {
  title: string;
  content: string;
  featuredMedia: number;
  categoryId: number;
  excerpt?: string;
}

export interface TerminoWordpress {
  id: number;
  slug: string;
  name: string;
}

export interface DatosTermino {
  name: string;
  slug: string;
  description?: string;
  meta?: Record<string, string | number>;
}

export interface DatosPostTipado {
  title: string;
  content: string;
  excerpt?: string;
  featuredMedia?: number;
  // { columnista: [18] } — clave = slug de la taxonomía en el sitio.
  taxonomias?: Record<string, number[]>;
}

@Injectable()
export class WordpressClient {
  private readonly logger = new Logger(WordpressClient.name);

  constructor(private readonly httpService: HttpService) {}

  async subirMedia(sitio: WordpressSitio, archivoPath: string): Promise<number> {
    const form = new FormData();
    form.append('file', createReadStream(archivoPath), {
      filename: basename(archivoPath),
    });

    try {
      const response = await firstValueFrom(
        this.httpService.post<{ id: number }>(
          `${sitio.url}/wp-json/wp/v2/media`,
          form,
          {
            headers: { ...form.getHeaders(), ...this.authHeader(sitio) },
            timeout: TIMEOUT_SUBIDA_MS,
          },
        ),
      );
      return response.data.id;
    } catch (error) {
      throw this.wrapError(error, `No se pudo subir la imagen a ${sitio.url}`);
    }
  }

  async resolverCategoriaId(sitio: WordpressSitio, slug: string): Promise<number> {
    try {
      const response = await firstValueFrom(
        this.httpService.get<WordpressCategoria[]>(
          `${sitio.url}/wp-json/wp/v2/categories`,
          {
            params: { slug },
            headers: this.authHeader(sitio),
            timeout: TIMEOUT_ESTANDAR_MS,
          },
        ),
      );
      const categoria = response.data[0];
      if (!categoria) {
        throw new WordpressClientError(
          `La categoría "${slug}" no existe en ${sitio.url}`,
          404,
        );
      }
      return categoria.id;
    } catch (error) {
      if (error instanceof WordpressClientError) {
        throw error;
      }
      throw this.wrapError(error, `No se pudo resolver la categoría "${slug}" en ${sitio.url}`);
    }
  }

  async crearPost(sitio: WordpressSitio, datos: DatosPost): Promise<{ id: number; link: string }> {
    try {
      const response = await firstValueFrom(
        this.httpService.post<WordpressPostResponse>(
          `${sitio.url}/wp-json/wp/v2/posts`,
          {
            title: datos.title,
            content: datos.content,
            featured_media: datos.featuredMedia,
            categories: [datos.categoryId],
            status: 'publish',
            excerpt: datos.excerpt,
          },
          { headers: this.authHeader(sitio), timeout: TIMEOUT_ESTANDAR_MS },
        ),
      );
      return { id: response.data.id, link: response.data.link };
    } catch (error) {
      throw this.wrapError(error, `No se pudo crear el post en ${sitio.url}`);
    }
  }

  async actualizarPost(
    sitio: WordpressSitio,
    wpPostId: number,
    datos: DatosPost,
  ): Promise<{ id: number; link: string }> {
    try {
      const response = await firstValueFrom(
        this.httpService.patch<WordpressPostResponse>(
          `${sitio.url}/wp-json/wp/v2/posts/${wpPostId}`,
          {
            title: datos.title,
            content: datos.content,
            featured_media: datos.featuredMedia,
            categories: [datos.categoryId],
            excerpt: datos.excerpt,
          },
          { headers: this.authHeader(sitio), timeout: TIMEOUT_ESTANDAR_MS },
        ),
      );
      return { id: response.data.id, link: response.data.link };
    } catch (error) {
      throw this.wrapError(error, `No se pudo actualizar el post ${wpPostId} en ${sitio.url}`);
    }
  }

  async borrarPost(sitio: WordpressSitio, wpPostId: number): Promise<void> {
    try {
      await firstValueFrom(
        this.httpService.delete(`${sitio.url}/wp-json/wp/v2/posts/${wpPostId}`, {
          params: { force: true },
          headers: this.authHeader(sitio),
          timeout: TIMEOUT_BORRADO_MS,
        }),
      );
    } catch (error) {
      throw this.wrapError(error, `No se pudo borrar el post ${wpPostId} en ${sitio.url}`);
    }
  }

  async buscarTerminoPorSlug(
    sitio: WordpressSitio,
    taxonomia: string,
    slug: string,
  ): Promise<TerminoWordpress | null> {
    try {
      const response = await firstValueFrom(
        this.httpService.get<TerminoWordpress[]>(
          `${sitio.url}/wp-json/wp/v2/${taxonomia}`,
          {
            params: { slug },
            headers: this.authHeader(sitio),
            timeout: TIMEOUT_ESTANDAR_MS,
          },
        ),
      );
      return response.data[0] ?? null;
    } catch (error) {
      throw this.wrapError(
        error,
        `No se pudo buscar el término "${slug}" en ${sitio.url}`,
      );
    }
  }

  // `term_exists` no es un error: es el camino normal cuando el columnista ya
  // existe en el sitio. El 400 trae el id en data.term_id, así que se reintenta
  // como update contra ese id sin una llamada extra de búsqueda.
  async crearOActualizarTermino(
    sitio: WordpressSitio,
    taxonomia: string,
    datos: DatosTermino,
    termId?: number,
  ): Promise<TerminoWordpress> {
    const url = termId
      ? `${sitio.url}/wp-json/wp/v2/${taxonomia}/${termId}`
      : `${sitio.url}/wp-json/wp/v2/${taxonomia}`;

    try {
      const response = await firstValueFrom(
        this.httpService.post<TerminoWordpress>(url, datos, {
          headers: this.authHeader(sitio),
          timeout: TIMEOUT_ESTANDAR_MS,
        }),
      );
      return response.data;
    } catch (error) {
      const cuerpo = (error as AxiosError<WordpressErrorBody>).response?.data;
      const idExistente = cuerpo?.code === 'term_exists' ? cuerpo.data?.term_id : undefined;
      if (idExistente && !termId) {
        return this.crearOActualizarTermino(sitio, taxonomia, datos, idExistente);
      }
      throw this.wrapError(
        error,
        `No se pudo guardar el término "${datos.slug}" en ${sitio.url}`,
      );
    }
  }

  async crearPostDeTipo(
    sitio: WordpressSitio,
    postType: string,
    datos: DatosPostTipado,
  ): Promise<{ id: number; link: string }> {
    try {
      const response = await firstValueFrom(
        this.httpService.post<WordpressPostResponse>(
          `${sitio.url}/wp-json/wp/v2/${postType}`,
          { ...this.cuerpoDePost(datos), status: 'publish' },
          { headers: this.authHeader(sitio), timeout: TIMEOUT_ESTANDAR_MS },
        ),
      );
      return { id: response.data.id, link: response.data.link };
    } catch (error) {
      throw this.wrapError(error, `No se pudo crear el ${postType} en ${sitio.url}`);
    }
  }

  // El hermano de `borrarPost` para post types propios. `borrarPost` pega a
  // `/wp/v2/posts/{id}`, que para un `opinion` NO existe: WordPress responde
  // 404 `rest_post_invalid_id` y el borrado falla siempre, sin importar
  // credenciales ni red. No reusar `borrarPost` para nada que no sea `post`.
  async borrarPostDeTipo(
    sitio: WordpressSitio,
    postType: string,
    wpPostId: number,
  ): Promise<void> {
    try {
      await firstValueFrom(
        this.httpService.delete(`${sitio.url}/wp-json/wp/v2/${postType}/${wpPostId}`, {
          params: { force: true },
          headers: this.authHeader(sitio),
          timeout: TIMEOUT_BORRADO_MS,
        }),
      );
    } catch (error) {
      throw this.wrapError(
        error,
        `No se pudo borrar el ${postType} ${wpPostId} en ${sitio.url}`,
      );
    }
  }

  async actualizarPostDeTipo(
    sitio: WordpressSitio,
    postType: string,
    wpPostId: number,
    datos: DatosPostTipado,
  ): Promise<{ id: number; link: string }> {
    try {
      const response = await firstValueFrom(
        this.httpService.patch<WordpressPostResponse>(
          `${sitio.url}/wp-json/wp/v2/${postType}/${wpPostId}`,
          this.cuerpoDePost(datos),
          { headers: this.authHeader(sitio), timeout: TIMEOUT_ESTANDAR_MS },
        ),
      );
      return { id: response.data.id, link: response.data.link };
    } catch (error) {
      throw this.wrapError(
        error,
        `No se pudo actualizar el ${postType} ${wpPostId} en ${sitio.url}`,
      );
    }
  }

  private cuerpoDePost(datos: DatosPostTipado): Record<string, unknown> {
    return {
      title: datos.title,
      content: datos.content,
      ...(datos.excerpt !== undefined ? { excerpt: datos.excerpt } : {}),
      // Omitido a propósito si el columnista no tiene foto: mandar
      // featured_media: 0 haría que WordPress descarte la que ya tenga.
      ...(datos.featuredMedia !== undefined ? { featured_media: datos.featuredMedia } : {}),
      ...(datos.taxonomias ?? {}),
    };
  }

  private authHeader(sitio: WordpressSitio): Record<string, string> {
    const token = Buffer.from(`${sitio.usuario}:${sitio.appPassword}`).toString('base64');
    return { Authorization: `Basic ${token}` };
  }

  private wrapError(error: unknown, context: string): WordpressClientError {
    const axiosError = error as AxiosError<WordpressErrorBody>;
    const respuesta = axiosError.response;

    // Sin `response` no hubo respuesta HTTP: el sitio no contestó (timeout de
    // conexión, DNS, socket cortado). Antes caía en un `?? 500` y quedaba
    // indistinguible de un 500 real del servidor; el código de axios, que es
    // el único dato útil que hay en ese caso, se perdía entero.
    if (!respuesta) {
      const detalle = primerTextoUtil(axiosError.code, axiosError.message) ?? 'sin detalle';
      const message = `El sitio no respondió (${detalle}).`;
      this.logger.error(`${context}: ${message}`);
      return new WordpressClientError(message, SIN_RESPUESTA_HTTP);
    }

    const message =
      primerTextoUtil(respuesta.data?.message, axiosError.message) ??
      `WordPress respondió ${respuesta.status} sin ningún detalle.`;
    this.logger.error(`${context}: ${message}`);
    return new WordpressClientError(message, respuesta.status);
  }
}
