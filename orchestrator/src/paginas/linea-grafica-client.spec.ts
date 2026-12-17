import { Test, TestingModule } from '@nestjs/testing';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { AxiosError, AxiosHeaders } from 'axios';
import { of, throwError } from 'rxjs';
import { LineaGraficaClient, LineaGraficaClientError } from './linea-grafica-client';

describe('LineaGraficaClient', () => {
  let client: LineaGraficaClient;
  const postMock = jest.fn();

  beforeEach(async () => {
    postMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LineaGraficaClient,
        { provide: HttpService, useValue: { post: postMock } },
        {
          provide: ConfigService,
          useValue: { get: () => 'http://localhost:3050' },
        },
      ],
    }).compile();

    client = module.get<LineaGraficaClient>(LineaGraficaClient);
  });

  function fakeFile(): Express.Multer.File {
    return {
      originalname: 'linea-grafica.zip',
      mimetype: 'application/zip',
      buffer: Buffer.from('zip-bytes'),
    } as Express.Multer.File;
  }

  it('posts the zip to render-service as multipart form-data and returns the result', async () => {
    postMock.mockReturnValue(
      of({
        data: {
          paginaId: 'pagina-1',
          formatosHabilitados: ['vertical'],
          formatosIncompletos: [],
          advertencias: [],
          fontPath: '/fuente.ttf',
          fontPreviewBase64: 'base64',
        },
      }),
    );

    const result = await client.subir('pagina-1', fakeFile());

    expect(result.formatosHabilitados).toEqual(['vertical']);
    expect(postMock).toHaveBeenCalledWith(
      'http://localhost:3050/paginas/pagina-1/linea-grafica',
      expect.anything(),
      expect.objectContaining({
        headers: expect.any(Object),
        maxBodyLength: Infinity,
      }),
    );
  });

  it('wraps a 400 response from render-service into a LineaGraficaClientError', async () => {
    const axiosError = new AxiosError(
      'Request failed',
      '400',
      { headers: new AxiosHeaders() },
      {},
      {
        status: 400,
        statusText: 'Bad Request',
        headers: {},
        config: { headers: new AxiosHeaders() },
        data: { message: 'El archivo subido no es un .zip válido.' },
      },
    );
    postMock.mockReturnValue(throwError(() => axiosError));

    let caught: unknown;
    try {
      await client.subir('pagina-1', fakeFile());
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(LineaGraficaClientError);
    expect((caught as LineaGraficaClientError).statusCode).toBe(400);
    expect((caught as LineaGraficaClientError).message).toContain(
      'no es un .zip válido',
    );
  });
});
