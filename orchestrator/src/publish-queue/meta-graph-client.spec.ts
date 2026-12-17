import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import { AxiosError, AxiosHeaders } from 'axios';
import { statSync } from 'node:fs';
import { of, throwError } from 'rxjs';
import {
  MetaGraphClient,
  MetaGraphClientError,
  esErrorTransitorio,
  esLimiteAppAlcanzado,
  esLimitePublicacionInstagram,
} from './meta-graph-client';

describe('MetaGraphClient', () => {
  let client: MetaGraphClient;
  const getMock = jest.fn();
  const postMock = jest.fn();
  const deleteMock = jest.fn();
  let loggerErrorSpy: jest.SpyInstance;

  const httpServiceMock = { get: getMock, post: postMock, delete: deleteMock } as unknown as HttpService;
  const configValues: Record<string, string> = {
    META_GRAPH_API_VERSION: 'v21.0',
    META_SYSTEM_USER_TOKEN: 'system-user-token',
  };
  const configServiceMock = {
    get: jest.fn((key: string) => configValues[key]),
  } as unknown as ConfigService;

  beforeEach(async () => {
    getMock.mockReset();
    postMock.mockReset();
    deleteMock.mockReset();
    loggerErrorSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MetaGraphClient,
        { provide: HttpService, useValue: httpServiceMock },
        { provide: ConfigService, useValue: configServiceMock },
      ],
    }).compile();

    client = module.get<MetaGraphClient>(MetaGraphClient);
  });

  afterEach(() => {
    loggerErrorSpy.mockRestore();
  });

  function axiosError(
    status: number,
    graphMessage?: string,
    graphCode?: number,
    graphSubcode?: number,
  ): AxiosError {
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
        data: graphMessage
          ? {
              error: {
                message: graphMessage,
                code: graphCode,
                error_subcode: graphSubcode,
              },
            }
          : undefined,
      },
    } as AxiosError;
  }

  describe('obtenerTokenDePagina', () => {
    it('requests the page access token using the system user token', async () => {
      getMock.mockReturnValue(of({ data: { access_token: 'page-token-123' } }));

      const token = await client.obtenerTokenDePagina('fb-page-1');

      expect(token).toBe('page-token-123');
      expect(getMock).toHaveBeenCalledWith(
        'https://graph.facebook.com/v21.0/fb-page-1',
        { params: { fields: 'access_token', access_token: 'system-user-token' } },
      );
    });

    it('wraps a Graph API error into MetaGraphClientError with the statusCode and graphErrorCode', async () => {
      getMock.mockReturnValue(
        throwError(() => axiosError(400, 'Invalid OAuth access token', 190)),
      );

      await expect(client.obtenerTokenDePagina('fb-page-1')).rejects.toMatchObject({
        message: 'Invalid OAuth access token',
        statusCode: 400,
        graphErrorCode: 190,
      });
    });

    it('also captures the error_subcode when Graph API includes one', async () => {
      getMock.mockReturnValue(
        throwError(() =>
          axiosError(400, 'content publishing limit reached', 9, 2207042),
        ),
      );

      await expect(client.obtenerTokenDePagina('fb-page-1')).rejects.toMatchObject({
        graphErrorCode: 9,
        graphErrorSubcode: 2207042,
      });
    });
  });

  describe('publicarVideoFacebook', () => {
    it('posts to /{page}/videos with the file and message', async () => {
      postMock.mockReturnValue(of({ data: { id: 'video-post-1' } }));

      const result = await client.publicarVideoFacebook(
        'fb-page-1',
        'page-token',
        __filename,
        'Título del video',
      );

      expect(result).toEqual({ postId: 'video-post-1' });
      expect(postMock).toHaveBeenCalledWith(
        'https://graph.facebook.com/v21.0/fb-page-1/videos',
        expect.anything(),
        expect.objectContaining({ headers: expect.anything() }),
      );
    });

    it('throws MetaGraphClientError on failure', async () => {
      postMock.mockReturnValue(throwError(() => axiosError(500)));

      await expect(
        client.publicarVideoFacebook('fb-page-1', 'page-token', __filename, 'texto'),
      ).rejects.toBeInstanceOf(MetaGraphClientError);
    });
  });

  describe('publicarImagenFacebook', () => {
    it('posts to /{page}/photos with the file and message', async () => {
      postMock.mockReturnValue(of({ data: { post_id: 'photo-post-1' } }));

      const result = await client.publicarImagenFacebook(
        'fb-page-1',
        'page-token',
        __filename,
        'Título de la imagen',
      );

      expect(result).toEqual({ postId: 'photo-post-1' });
      expect(postMock).toHaveBeenCalledWith(
        'https://graph.facebook.com/v21.0/fb-page-1/photos',
        expect.anything(),
        expect.objectContaining({ headers: expect.anything() }),
      );
    });
  });

  describe('iniciarReelFacebook', () => {
    it('starts an upload session and returns the video id + upload url', async () => {
      postMock.mockReturnValue(
        of({
          data: {
            video_id: 'video-1',
            upload_url: 'https://rupload.facebook.com/video-upload/v21.0/video-1',
          },
        }),
      );

      const result = await client.iniciarReelFacebook('fb-page-1', 'page-token');

      expect(result).toEqual({
        videoId: 'video-1',
        uploadUrl: 'https://rupload.facebook.com/video-upload/v21.0/video-1',
      });
      expect(postMock).toHaveBeenCalledWith(
        'https://graph.facebook.com/v21.0/fb-page-1/video_reels',
        null,
        { params: { upload_phase: 'start', access_token: 'page-token' } },
      );
    });

    it('throws MetaGraphClientError on failure', async () => {
      postMock.mockReturnValue(throwError(() => axiosError(500)));

      await expect(
        client.iniciarReelFacebook('fb-page-1', 'page-token'),
      ).rejects.toBeInstanceOf(MetaGraphClientError);
    });
  });

  describe('subirArchivoReelFacebook', () => {
    it('uploads the file with Authorization/offset/file_size headers plus Content-Length/Content-Type', async () => {
      postMock.mockReturnValue(of({ data: { success: true } }));
      const tamañoReal = statSync(__filename).size;

      await client.subirArchivoReelFacebook(
        'https://rupload.facebook.com/video-upload/v21.0/video-1',
        'page-token',
        __filename,
      );

      expect(postMock).toHaveBeenCalledWith(
        'https://rupload.facebook.com/video-upload/v21.0/video-1',
        expect.anything(),
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: 'OAuth page-token',
            offset: '0',
            file_size: String(tamañoReal),
            'Content-Length': String(tamañoReal),
            'Content-Type': 'application/octet-stream',
          }),
        }),
      );
    });

    it('throws MetaGraphClientError on failure', async () => {
      postMock.mockReturnValue(throwError(() => axiosError(500)));

      await expect(
        client.subirArchivoReelFacebook(
          'https://rupload.facebook.com/video-upload/v21.0/video-1',
          'page-token',
          __filename,
        ),
      ).rejects.toBeInstanceOf(MetaGraphClientError);
    });

    it('throws MetaGraphClientError when the file does not exist', async () => {
      await expect(
        client.subirArchivoReelFacebook(
          'https://rupload.facebook.com/video-upload/v21.0/video-1',
          'page-token',
          '/nonexistent/path/does-not-exist.mp4',
        ),
      ).rejects.toBeInstanceOf(MetaGraphClientError);
    });

    it('logs the raw response body when rupload returns an error outside the standard Graph API shape', async () => {
      const rawBody = 'Bad request: file offset mismatch';
      postMock.mockReturnValue(
        throwError(
          () =>
            ({
              isAxiosError: true,
              name: 'AxiosError',
              message: 'Request failed with status code 400',
              config: { headers: new AxiosHeaders() },
              toJSON: () => ({}),
              response: {
                status: 400,
                statusText: 'Bad Request',
                headers: {},
                config: { headers: new AxiosHeaders() },
                data: rawBody,
              },
            }) as AxiosError,
        ),
      );

      await expect(
        client.subirArchivoReelFacebook(
          'https://rupload.facebook.com/video-upload/v21.0/video-1',
          'page-token',
          __filename,
        ),
      ).rejects.toBeInstanceOf(MetaGraphClientError);

      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining(rawBody),
      );
    });

    it('does not log a redundant raw-body line when the error already has the standard Graph API shape', async () => {
      postMock.mockReturnValue(
        throwError(() => axiosError(400, 'Invalid OAuth access token', 190)),
      );

      await expect(
        client.subirArchivoReelFacebook(
          'https://rupload.facebook.com/video-upload/v21.0/video-1',
          'page-token',
          __filename,
        ),
      ).rejects.toBeInstanceOf(MetaGraphClientError);

      expect(loggerErrorSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('finalizarReelFacebook', () => {
    it('finishes the upload session with video_state PUBLISHED', async () => {
      postMock.mockReturnValue(of({ data: { success: true } }));

      const result = await client.finalizarReelFacebook(
        'fb-page-1',
        'video-1',
        'page-token',
        'Un reel',
      );

      expect(result).toEqual({ postId: 'video-1' });
      expect(postMock).toHaveBeenCalledWith(
        'https://graph.facebook.com/v21.0/fb-page-1/video_reels',
        null,
        {
          params: {
            video_id: 'video-1',
            upload_phase: 'finish',
            video_state: 'PUBLISHED',
            description: 'Un reel',
            access_token: 'page-token',
          },
        },
      );
    });

    it('throws MetaGraphClientError on failure', async () => {
      postMock.mockReturnValue(throwError(() => axiosError(500)));

      await expect(
        client.finalizarReelFacebook('fb-page-1', 'video-1', 'page-token', 'texto'),
      ).rejects.toBeInstanceOf(MetaGraphClientError);
    });
  });

  describe('crearContenedorInstagram', () => {
    it('creates a VIDEO container (not REELS) with video_url for video content', async () => {
      postMock.mockReturnValue(of({ data: { id: 'container-1' } }));

      const result = await client.crearContenedorInstagram(
        'ig-business-1',
        'page-token',
        'https://public.example.com/renders/1/media-publico?exp=1&sig=abc',
        'mensaje',
        'video',
        'post',
      );

      expect(result).toEqual({ containerId: 'container-1' });
      expect(postMock).toHaveBeenCalledWith(
        'https://graph.facebook.com/v21.0/ig-business-1/media',
        null,
        {
          params: {
            caption: 'mensaje',
            access_token: 'page-token',
            media_type: 'VIDEO',
            video_url: 'https://public.example.com/renders/1/media-publico?exp=1&sig=abc',
          },
        },
      );
    });

    it('creates an image container with image_url and no media_type for image content', async () => {
      postMock.mockReturnValue(of({ data: { id: 'container-2' } }));

      await client.crearContenedorInstagram(
        'ig-business-1',
        'page-token',
        'https://public.example.com/renders/2/media-publico?exp=1&sig=def',
        'mensaje',
        'imagen',
        'post',
      );

      expect(postMock).toHaveBeenCalledWith(
        'https://graph.facebook.com/v21.0/ig-business-1/media',
        null,
        {
          params: {
            caption: 'mensaje',
            access_token: 'page-token',
            image_url: 'https://public.example.com/renders/2/media-publico?exp=1&sig=def',
          },
        },
      );
    });

    it('creates a REELS container when tipoPublicacion is reel', async () => {
      postMock.mockReturnValue(of({ data: { id: 'container-3' } }));

      await client.crearContenedorInstagram(
        'ig-business-1',
        'page-token',
        'https://public.example.com/renders/3/media-publico?exp=1&sig=ghi',
        'mensaje',
        'video',
        'reel',
      );

      expect(postMock).toHaveBeenCalledWith(
        'https://graph.facebook.com/v21.0/ig-business-1/media',
        null,
        {
          params: {
            caption: 'mensaje',
            access_token: 'page-token',
            media_type: 'REELS',
            video_url: 'https://public.example.com/renders/3/media-publico?exp=1&sig=ghi',
          },
        },
      );
    });
  });

  describe('consultarEstadoContenedor', () => {
    it('returns the status_code field', async () => {
      getMock.mockReturnValue(of({ data: { status_code: 'FINISHED' } }));

      const result = await client.consultarEstadoContenedor('container-1', 'page-token');

      expect(result).toEqual({ status: 'FINISHED' });
      expect(getMock).toHaveBeenCalledWith(
        'https://graph.facebook.com/v21.0/container-1',
        { params: { fields: 'status_code', access_token: 'page-token' } },
      );
    });
  });

  describe('esErrorTransitorio', () => {
    it('returns true for a 429 rate limit response', () => {
      expect(
        esErrorTransitorio(new MetaGraphClientError('Rate limited', 429)),
      ).toBe(true);
    });

    it('returns true for a 5xx response (network fallback / container poll errors included)', () => {
      expect(
        esErrorTransitorio(new MetaGraphClientError('Server error', 503)),
      ).toBe(true);
    });

    it('returns true for a known Meta rate-limit graphErrorCode even with a non-5xx statusCode', () => {
      expect(
        esErrorTransitorio(
          new MetaGraphClientError('Custom rate limit triggered', 400, 613),
        ),
      ).toBe(true);
    });

    it('returns false for the app-level request limit (code 4) — its hourly window outlives the seconds-scale queue backoff', () => {
      expect(
        esErrorTransitorio(
          new MetaGraphClientError('Application request limit reached', 403, 4),
        ),
      ).toBe(false);
    });

    it('returns false for a permanent error like an invalid/expired token', () => {
      expect(
        esErrorTransitorio(
          new MetaGraphClientError('Invalid OAuth access token', 400, 190),
        ),
      ).toBe(false);
    });

    it('returns false for the Instagram content publishing limit (code 9 / subcode 2207042) even though it is not a permanent token/permission error', () => {
      expect(
        esErrorTransitorio(
          new MetaGraphClientError(
            'The account has reached its content publishing limit',
            400,
            9,
            2207042,
          ),
        ),
      ).toBe(false);
    });
  });

  describe('esLimitePublicacionInstagram', () => {
    it('returns true only for the exact code 9 / subcode 2207042 combination', () => {
      expect(
        esLimitePublicacionInstagram(
          new MetaGraphClientError('limit reached', 400, 9, 2207042),
        ),
      ).toBe(true);
    });

    it('returns false for code 9 with a different subcode', () => {
      expect(
        esLimitePublicacionInstagram(
          new MetaGraphClientError('some other code-9 error', 400, 9, 1),
        ),
      ).toBe(false);
    });

    it('returns false when there is no subcode at all', () => {
      expect(
        esLimitePublicacionInstagram(
          new MetaGraphClientError('unsupported request', 400, 9),
        ),
      ).toBe(false);
    });
  });

  describe('esLimiteAppAlcanzado', () => {
    it('returns true for graph error code 4 regardless of HTTP status', () => {
      expect(
        esLimiteAppAlcanzado(
          new MetaGraphClientError('Application request limit reached', 403, 4),
        ),
      ).toBe(true);
    });

    it('returns false for other rate-limit codes', () => {
      expect(
        esLimiteAppAlcanzado(
          new MetaGraphClientError('Page request limit reached', 403, 32),
        ),
      ).toBe(false);
    });

    it('returns false when there is no graph error code', () => {
      expect(
        esLimiteAppAlcanzado(new MetaGraphClientError('Rate limited', 429)),
      ).toBe(false);
    });
  });

  describe('publicarContenedorInstagram', () => {
    it('publishes via media_publish with creation_id', async () => {
      postMock.mockReturnValue(of({ data: { id: 'ig-post-1' } }));

      const result = await client.publicarContenedorInstagram(
        'ig-business-1',
        'page-token',
        'container-1',
      );

      expect(result).toEqual({ postId: 'ig-post-1' });
      expect(postMock).toHaveBeenCalledWith(
        'https://graph.facebook.com/v21.0/ig-business-1/media_publish',
        null,
        { params: { creation_id: 'container-1', access_token: 'page-token' } },
      );
    });
  });

  describe('obtenerPermalinkInstagram', () => {
    it('fetches the permalink field for the media id', async () => {
      getMock.mockReturnValue(
        of({ data: { permalink: 'https://www.instagram.com/p/abc123/' } }),
      );

      const permalink = await client.obtenerPermalinkInstagram(
        'ig-post-1',
        'page-token',
      );

      expect(permalink).toBe('https://www.instagram.com/p/abc123/');
      expect(getMock).toHaveBeenCalledWith(
        'https://graph.facebook.com/v21.0/ig-post-1',
        { params: { fields: 'permalink', access_token: 'page-token' } },
      );
    });

    it('throws MetaGraphClientError on failure', async () => {
      getMock.mockReturnValue(
        throwError(() => axiosError(404, 'No encontrado', 100)),
      );

      await expect(
        client.obtenerPermalinkInstagram('ig-post-1', 'page-token'),
      ).rejects.toBeInstanceOf(MetaGraphClientError);
    });
  });

  describe('eliminarPublicacion', () => {
    it('sends a DELETE request with the access token', async () => {
      deleteMock.mockReturnValue(of({ data: { success: true } }));

      await client.eliminarPublicacion('post-123', 'page-token');

      expect(deleteMock).toHaveBeenCalledWith(
        'https://graph.facebook.com/v21.0/post-123',
        { params: { access_token: 'page-token' } },
      );
    });

    it('throws MetaGraphClientError on failure', async () => {
      deleteMock.mockReturnValue(
        throwError(() => axiosError(400, 'No se pudo eliminar', 100)),
      );

      await expect(
        client.eliminarPublicacion('post-123', 'page-token'),
      ).rejects.toBeInstanceOf(MetaGraphClientError);
    });
  });
});
