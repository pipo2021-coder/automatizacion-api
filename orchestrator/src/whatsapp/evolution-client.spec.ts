import { Test, TestingModule } from '@nestjs/testing';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { AxiosError, AxiosHeaders } from 'axios';
import { of, throwError } from 'rxjs';
import { EvolutionClient, EvolutionClientError } from './evolution-client';

describe('EvolutionClient', () => {
  let client: EvolutionClient;
  const postMock = jest.fn();

  const ENV: Record<string, string> = {
    EVOLUTION_API_URL: 'http://localhost:8080',
    INSTANCE_API_KEY: 'clave-secreta',
    EVOLUTION_INSTANCE_NAME: 'mi-instancia',
  };

  beforeEach(async () => {
    postMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EvolutionClient,
        { provide: HttpService, useValue: { post: postMock } },
        {
          provide: ConfigService,
          useValue: { get: (key: string) => ENV[key] },
        },
      ],
    }).compile();

    client = module.get<EvolutionClient>(EvolutionClient);
  });

  it('enviarTexto posts to /message/sendText/<instancia> with apikey header and body { number, text }', async () => {
    postMock.mockReturnValue(of({ data: {} }));

    await client.enviarTexto('59171234567', 'Hola, este es un mensaje');

    expect(postMock).toHaveBeenCalledWith(
      'http://localhost:8080/message/sendText/mi-instancia',
      { number: '59171234567', text: 'Hola, este es un mensaje' },
      { headers: { apikey: 'clave-secreta' } },
    );
  });

  it('enviarImagen sends mediatype image, mimetype image/jpeg, and media as the buffer base64', async () => {
    postMock.mockReturnValue(of({ data: {} }));
    const archivo = Buffer.from('contenido-imagen-falso');

    await client.enviarImagen(
      '59171234567',
      archivo,
      'portada.jpg',
      'Un caption',
    );

    expect(postMock).toHaveBeenCalledWith(
      'http://localhost:8080/message/sendMedia/mi-instancia',
      {
        number: '59171234567',
        mediatype: 'image',
        mimetype: 'image/jpeg',
        media: archivo.toString('base64'),
        fileName: 'portada.jpg',
        caption: 'Un caption',
      },
      { headers: { apikey: 'clave-secreta' } },
    );
  });

  it('enviarDocumento sends mediatype document, mimetype application/pdf, and fileName', async () => {
    postMock.mockReturnValue(of({ data: {} }));
    const archivo = Buffer.from('contenido-pdf-falso');

    await client.enviarDocumento(
      '59171234567',
      archivo,
      'informe.pdf',
      'Informe diario',
    );

    expect(postMock).toHaveBeenCalledWith(
      'http://localhost:8080/message/sendMedia/mi-instancia',
      {
        number: '59171234567',
        mediatype: 'document',
        mimetype: 'application/pdf',
        media: archivo.toString('base64'),
        fileName: 'informe.pdf',
        caption: 'Informe diario',
      },
      { headers: { apikey: 'clave-secreta' } },
    );
  });

  it('wraps an HTTP error into an EvolutionClientError with statusCode', async () => {
    const axiosError = new AxiosError(
      'Request failed',
      '500',
      { headers: new AxiosHeaders() },
      {},
      {
        status: 500,
        statusText: 'Internal Server Error',
        headers: {},
        config: { headers: new AxiosHeaders() },
        data: { message: 'Instancia no conectada' },
      },
    );
    postMock.mockReturnValue(throwError(() => axiosError));

    let caught: unknown;
    try {
      await client.enviarTexto('59171234567', 'Hola');
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(EvolutionClientError);
    expect((caught as EvolutionClientError).statusCode).toBe(500);
    expect((caught as EvolutionClientError).message).toBe(
      'Instancia no conectada',
    );
  });
});
