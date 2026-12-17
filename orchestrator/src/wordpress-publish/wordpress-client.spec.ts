import { HttpService } from '@nestjs/axios';
import { Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AxiosError, AxiosHeaders } from 'axios';
import { of, throwError } from 'rxjs';
import {
  WordpressClient,
  WordpressClientError,
  esErrorTransitorio,
} from './wordpress-client';

describe('WordpressClient', () => {
  let client: WordpressClient;
  const getMock = jest.fn();
  const postMock = jest.fn();
  const patchMock = jest.fn();
  const deleteMock = jest.fn();
  let loggerErrorSpy: jest.SpyInstance;

  const httpServiceMock = {
    get: getMock,
    post: postMock,
    patch: patchMock,
    delete: deleteMock,
  } as unknown as HttpService;

  const sitio = { url: 'http://localhost:8086', usuario: 'admin', appPassword: 'app-pass' };

  beforeEach(async () => {
    getMock.mockReset();
    postMock.mockReset();
    patchMock.mockReset();
    deleteMock.mockReset();
    loggerErrorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [WordpressClient, { provide: HttpService, useValue: httpServiceMock }],
    }).compile();

    client = module.get<WordpressClient>(WordpressClient);
  });

  afterEach(() => {
    loggerErrorSpy.mockRestore();
  });

  function axiosError(status: number, message?: string): AxiosError {
    return {
      isAxiosError: true,
      name: 'AxiosError',
      message: 'Request failed',
      config: { headers: new AxiosHeaders() },
      toJSON: () => ({}),
      response: {
        status,
        statusText: '',
        headers: {},
        config: { headers: new AxiosHeaders() },
        data: message ? { message } : undefined,
      },
    } as AxiosError;
  }

  describe('resolverCategoriaId', () => {
    it('devuelve el id cuando encuentra la categoría', async () => {
      getMock.mockReturnValue(of({ data: [{ id: 5, slug: 'deportes' }] }));

      const id = await client.resolverCategoriaId(sitio, 'deportes');

      expect(id).toBe(5);
      expect(getMock).toHaveBeenCalledWith(
        'http://localhost:8086/wp-json/wp/v2/categories',
        expect.objectContaining({ params: { slug: 'deportes' } }),
      );
    });

    it('lanza WordpressClientError 404 si la categoría no existe', async () => {
      getMock.mockReturnValue(of({ data: [] }));

      await expect(client.resolverCategoriaId(sitio, 'inexistente')).rejects.toThrow(
        WordpressClientError,
      );
    });
  });

  describe('crearPost', () => {
    it('publica el post con status: publish', async () => {
      postMock.mockReturnValue(of({ data: { id: 42, link: 'http://localhost:8086/nota' } }));

      const resultado = await client.crearPost(sitio, {
        title: 'Un titular',
        content: '<p>cuerpo</p>',
        featuredMedia: 7,
        categoryId: 5,
      });

      expect(resultado).toEqual({ id: 42, link: 'http://localhost:8086/nota' });
      expect(postMock).toHaveBeenCalledWith(
        'http://localhost:8086/wp-json/wp/v2/posts',
        {
          title: 'Un titular',
          content: '<p>cuerpo</p>',
          featured_media: 7,
          categories: [5],
          status: 'publish',
        },
        expect.objectContaining({ headers: expect.any(Object) }),
      );
    });

    it('incluye excerpt en el body cuando se manda', async () => {
      postMock.mockReturnValue(of({ data: { id: 42, link: 'http://localhost:8086/nota' } }));

      await client.crearPost(sitio, {
        title: 'Un titular',
        content: '<p>cuerpo</p>',
        featuredMedia: 7,
        categoryId: 5,
        excerpt: 'Una bajada corta',
      });

      expect(postMock).toHaveBeenCalledWith(
        'http://localhost:8086/wp-json/wp/v2/posts',
        expect.objectContaining({ excerpt: 'Una bajada corta' }),
        expect.objectContaining({ headers: expect.any(Object) }),
      );
    });

    it('envuelve un error 500 en WordpressClientError, propagando statusCode y el mensaje real', async () => {
      postMock.mockReturnValue(throwError(() => axiosError(500, 'Internal error')));

      let errorCapturado: WordpressClientError | undefined;
      try {
        await client.crearPost(sitio, { title: 't', content: 'c', featuredMedia: 1, categoryId: 1 });
      } catch (error) {
        errorCapturado = error as WordpressClientError;
      }

      expect(errorCapturado).toBeInstanceOf(WordpressClientError);
      expect(errorCapturado?.statusCode).toBe(500);
      expect(errorCapturado?.message).toBe('Internal error');
    });
  });

  describe('subirMedia', () => {
    it('sube el archivo a /media con Basic Auth y devuelve el id', async () => {
      postMock.mockReturnValue(of({ data: { id: 99 } }));

      const id = await client.subirMedia(sitio, __filename);

      expect(id).toBe(99);
      expect(postMock).toHaveBeenCalledWith(
        'http://localhost:8086/wp-json/wp/v2/media',
        expect.anything(),
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: 'Basic YWRtaW46YXBwLXBhc3M=',
          }),
        }),
      );
    });

    it('envuelve un error en WordpressClientError', async () => {
      postMock.mockReturnValue(throwError(() => axiosError(500, 'Upload failed')));

      await expect(client.subirMedia(sitio, __filename)).rejects.toThrow(WordpressClientError);
    });
  });

  describe('actualizarPost', () => {
    it('actualiza el post por PATCH sin forzar status', async () => {
      patchMock.mockReturnValue(
        of({ data: { id: 42, link: 'http://localhost:8086/nota-editada' } }),
      );

      const resultado = await client.actualizarPost(sitio, 42, {
        title: 'Editado',
        content: '<p>nuevo cuerpo</p>',
        featuredMedia: 8,
        categoryId: 6,
      });

      expect(resultado).toEqual({ id: 42, link: 'http://localhost:8086/nota-editada' });
      expect(patchMock).toHaveBeenCalledWith(
        'http://localhost:8086/wp-json/wp/v2/posts/42',
        {
          title: 'Editado',
          content: '<p>nuevo cuerpo</p>',
          featured_media: 8,
          categories: [6],
        },
        expect.objectContaining({ headers: expect.any(Object) }),
      );
      const bodyEnviado = patchMock.mock.calls[0][1];
      expect(bodyEnviado).not.toHaveProperty('status');
    });

    it('envuelve un error en WordpressClientError', async () => {
      patchMock.mockReturnValue(throwError(() => axiosError(500, 'Update failed')));

      await expect(
        client.actualizarPost(sitio, 42, { title: 't', content: 'c', featuredMedia: 1, categoryId: 1 }),
      ).rejects.toThrow(WordpressClientError);
    });
  });

  describe('borrarPost', () => {
    it('borra con force:true', async () => {
      deleteMock.mockReturnValue(of({ data: {} }));

      await client.borrarPost(sitio, 42);

      expect(deleteMock).toHaveBeenCalledWith(
        'http://localhost:8086/wp-json/wp/v2/posts/42',
        expect.objectContaining({ params: { force: true } }),
      );
    });
  });

  describe('borrarPostDeTipo', () => {
    // Una columna vive bajo /wp/v2/opinion, no bajo /wp/v2/posts: pedirle a la
    // ruta de `posts` que borre el id de un `opinion` devuelve 404
    // `rest_post_invalid_id` (verificado contra altura-digital.com), así que el
    // borrado fallaba siempre y la columna nunca se podía eliminar.
    it('borra contra la ruta del post type, no la de posts', async () => {
      deleteMock.mockReturnValue(of({ data: {} }));

      await client.borrarPostDeTipo(sitio, 'opinion', 2351);

      expect(deleteMock).toHaveBeenCalledWith(
        'http://localhost:8086/wp-json/wp/v2/opinion/2351',
        expect.objectContaining({ params: { force: true } }),
      );
    });

    // Sin timeout explícito axios espera para siempre, y un solo sitio colgado
    // detrás de Cloudflare bloqueaba el borrado entero mas alla de los 300s de
    // nginx. Va acá y no en el HttpModule para no acortarle el tiempo a la
    // subida de imágenes, que legítimamente tarda.
    it('corta por timeout en vez de esperar para siempre', async () => {
      deleteMock.mockReturnValue(of({ data: {} }));

      await client.borrarPostDeTipo(sitio, 'opinion', 2351);

      expect(deleteMock).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ timeout: expect.any(Number) }),
      );
    });

    it('envuelve el fallo en WordpressClientError conservando el status', async () => {
      deleteMock.mockReturnValue(
        throwError(() => ({ response: { status: 404, data: { message: 'ID inválido' } } })),
      );

      await expect(client.borrarPostDeTipo(sitio, 'opinion', 2351)).rejects.toMatchObject({
        constructor: WordpressClientError,
        statusCode: 404,
        message: 'ID inválido',
      });
    });
  });

  // Un sitio que no contesta no devuelve ninguna respuesta HTTP. Todo esto
  // cubre ese caso, que en producción dejaba destinos en `publicando` durante
  // minutos: la subida sin timeout retenía uno de los 3 workers hasta que el
  // sistema operativo se rendía, y el error llegaba sin mensaje.
  describe('sitios que no responden', () => {
    function errorDeRed(code: string, message = ''): AxiosError {
      return {
        isAxiosError: true,
        name: 'AxiosError',
        message,
        code,
        config: { headers: new AxiosHeaders() },
        toJSON: () => ({}),
        // Sin `response` a propósito: es exactamente lo que llega en un
        // timeout de conexión contra Cloudflare.
      } as AxiosError;
    }

    it('subirMedia manda timeout en vez de retener un worker para siempre', async () => {
      postMock.mockReturnValue(of({ data: { id: 7 } }));

      await client.subirMedia(sitio, __filename);

      expect(postMock).toHaveBeenCalledWith(
        expect.stringContaining('/wp/v2/media'),
        expect.anything(),
        expect.objectContaining({ timeout: expect.any(Number) }),
      );
    });

    it('la subida tolera más espera que una lectura: una imagen grande tarda', async () => {
      postMock.mockReturnValue(of({ data: { id: 7 } }));
      getMock.mockReturnValue(of({ data: [{ id: 5, slug: 'deportes' }] }));

      await client.subirMedia(sitio, __filename);
      await client.resolverCategoriaId(sitio, 'deportes');

      const timeoutSubida = postMock.mock.calls[0][2].timeout;
      const timeoutLectura = getMock.mock.calls[0][1].timeout;
      expect(timeoutSubida).toBeGreaterThan(timeoutLectura);
    });

    it('crearPost tampoco espera para siempre', async () => {
      postMock.mockReturnValue(of({ data: { id: 1, link: 'http://x/1' } }));

      await client.crearPost(sitio, {
        titulo: 't', contenido: 'c', extracto: '', mediaId: 1, categoriaId: 1,
      } as any);

      expect(postMock).toHaveBeenCalledWith(
        expect.stringContaining('/wp/v2/posts'),
        expect.anything(),
        expect.objectContaining({ timeout: expect.any(Number) }),
      );
    });

    it('dice que el sitio no respondió, con el código de red', async () => {
      postMock.mockReturnValue(throwError(() => errorDeRed('UND_ERR_CONNECT_TIMEOUT')));

      await expect(client.subirMedia(sitio, __filename)).rejects.toMatchObject({
        message: expect.stringContaining('UND_ERR_CONNECT_TIMEOUT'),
      });
    });

    it('un sitio que no responde se sigue reintentando', async () => {
      postMock.mockReturnValue(throwError(() => errorDeRed('ECONNRESET')));

      // Los reintentos funcionan: en producción 41.299 destinos terminaron
      // publicados contra 4 en error. Marcar esto como permanente convertiría
      // en trabajo manual lo que hoy se resuelve solo.
      const error = await client.subirMedia(sitio, __filename).catch((e) => e);
      expect(esErrorTransitorio(error)).toBe(true);
    });

    it('nunca produce un mensaje de error vacío', async () => {
      // `??` no sustituye la cadena vacía, solo null/undefined: por eso el log
      // de producción cortaba en "No se pudo subir la imagen a X: " y la
      // pantalla no mostraba nada.
      postMock.mockReturnValue(throwError(() => errorDeRed('UND_ERR_SOCKET', '')));

      const error = await client.subirMedia(sitio, __filename).catch((e) => e);
      expect(error.message.trim()).not.toBe('');
    });

    it('un 500 real con cuerpo vacío tampoco queda sin mensaje', async () => {
      const sinDetalle = {
        isAxiosError: true, name: 'AxiosError', message: '',
        config: { headers: new AxiosHeaders() }, toJSON: () => ({}),
        response: { status: 500, statusText: '', headers: {}, data: {},
          config: { headers: new AxiosHeaders() } },
      } as AxiosError;
      postMock.mockReturnValue(throwError(() => sinDetalle));

      const error = await client.subirMedia(sitio, __filename).catch((e) => e);
      expect(error.message.trim()).not.toBe('');
      expect(error.statusCode).toBe(500);
    });
  });

  describe('esErrorTransitorio', () => {
    it('es true para 429 y 5xx', () => {
      expect(esErrorTransitorio(new WordpressClientError('x', 429))).toBe(true);
      expect(esErrorTransitorio(new WordpressClientError('x', 503))).toBe(true);
    });

    it('es false para 401/403/404', () => {
      expect(esErrorTransitorio(new WordpressClientError('x', 401))).toBe(false);
      expect(esErrorTransitorio(new WordpressClientError('x', 404))).toBe(false);
    });
  });

  const SITIO = { url: 'https://medio.bo', usuario: 'u', appPassword: 'p' };

  describe('buscarTerminoPorSlug', () => {
    it('devuelve el primer término del array', async () => {
      getMock.mockReturnValue(of({ data: [{ id: 18, slug: 'ana', name: 'Ana' }] }));
      await expect(client.buscarTerminoPorSlug(SITIO, 'columnista', 'ana')).resolves.toEqual({
        id: 18,
        slug: 'ana',
        name: 'Ana',
      });
    });

    it('devuelve null si el array viene vacío', async () => {
      getMock.mockReturnValue(of({ data: [] }));
      await expect(client.buscarTerminoPorSlug(SITIO, 'columnista', 'ana')).resolves.toBeNull();
    });
  });

  describe('crearOActualizarTermino', () => {
    const datos = { name: 'Ana', slug: 'ana', description: 'Bio', meta: { columnista_cargo: 'X' } };

    it('crea cuando no se pasa termId', async () => {
      postMock.mockReturnValue(of({ data: { id: 18, slug: 'ana', name: 'Ana' } }));
      const termino = await client.crearOActualizarTermino(SITIO, 'columnista', datos);
      expect(termino.id).toBe(18);
      expect(postMock).toHaveBeenCalledWith(
        'https://medio.bo/wp-json/wp/v2/columnista',
        datos,
        expect.anything(),
      );
    });

    it('actualiza contra el id cuando se pasa termId', async () => {
      postMock.mockReturnValue(of({ data: { id: 18, slug: 'ana', name: 'Ana' } }));
      await client.crearOActualizarTermino(SITIO, 'columnista', datos, 18);
      expect(postMock).toHaveBeenCalledWith(
        'https://medio.bo/wp-json/wp/v2/columnista/18',
        datos,
        expect.anything(),
      );
    });

    // El caso más frecuente de un cliente real: el término ya existe en el
    // sitio (creado a mano, o por un mapeo que perdimos). El 400 trae el id
    // en data.term_id, así que no hace falta una llamada extra de búsqueda.
    it('resuelve term_exists como update contra data.term_id', async () => {
      postMock
        .mockReturnValueOnce(
          throwError(() => ({
            response: {
              status: 400,
              data: {
                code: 'term_exists',
                message: 'A term with the name provided already exists',
                data: { status: 400, term_id: 13 },
              },
            },
          })),
        )
        .mockReturnValueOnce(of({ data: { id: 13, slug: 'ana', name: 'Ana' } }));

      const termino = await client.crearOActualizarTermino(SITIO, 'columnista', datos);

      expect(termino.id).toBe(13);
      expect(postMock).toHaveBeenLastCalledWith(
        'https://medio.bo/wp-json/wp/v2/columnista/13',
        datos,
        expect.anything(),
      );
    });

    it('propaga un 400 que no sea term_exists', async () => {
      postMock.mockReturnValue(
        throwError(() => ({
          response: { status: 400, data: { code: 'rest_invalid_param', message: 'mal' } },
        })),
      );
      await expect(client.crearOActualizarTermino(SITIO, 'columnista', datos)).rejects.toBeInstanceOf(
        WordpressClientError,
      );
    });
  });

  describe('crearPostDeTipo', () => {
    it('manda el post type, la taxonomía y status publish', async () => {
      postMock.mockReturnValue(of({ data: { id: 90, link: 'https://medio.bo/o/x' } }));

      const resultado = await client.crearPostDeTipo(SITIO, 'opinion', {
        title: 'T',
        content: '<p>c</p>',
        excerpt: 'e',
        featuredMedia: 71,
        taxonomias: { columnista: [18] },
      });

      expect(resultado).toEqual({ id: 90, link: 'https://medio.bo/o/x' });
      expect(postMock).toHaveBeenCalledWith(
        'https://medio.bo/wp-json/wp/v2/opinion',
        {
          title: 'T',
          content: '<p>c</p>',
          excerpt: 'e',
          status: 'publish',
          featured_media: 71,
          columnista: [18],
        },
        expect.anything(),
      );
    });

    it('omite featured_media cuando el columnista no tiene foto', async () => {
      postMock.mockReturnValue(of({ data: { id: 90, link: 'l' } }));
      await client.crearPostDeTipo(SITIO, 'opinion', {
        title: 'T',
        content: '<p>c</p>',
        taxonomias: { columnista: [18] },
      });
      expect(postMock.mock.calls[0][1]).not.toHaveProperty('featured_media');
    });
  });

  describe('actualizarPostDeTipo', () => {
    it('patchea contra el id y no manda status', async () => {
      patchMock.mockReturnValue(of({ data: { id: 90, link: 'l' } }));
      await client.actualizarPostDeTipo(SITIO, 'opinion', 90, {
        title: 'T',
        content: '<p>c</p>',
        taxonomias: { columnista: [18] },
      });
      expect(patchMock).toHaveBeenCalledWith(
        'https://medio.bo/wp-json/wp/v2/opinion/90',
        expect.not.objectContaining({ status: expect.anything() }),
        expect.anything(),
      );
    });
  });
});
