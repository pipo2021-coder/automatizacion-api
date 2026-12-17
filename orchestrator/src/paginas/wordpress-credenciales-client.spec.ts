import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { AxiosError, AxiosHeaders } from 'axios';
import { of, throwError } from 'rxjs';
import {
  WordpressCredencialesClient,
  WordpressCredencialesClientError,
} from './wordpress-credenciales-client';

describe('WordpressCredencialesClient', () => {
  let client: WordpressCredencialesClient;
  const patchMock = jest.fn();

  const httpServiceMock = { patch: patchMock } as unknown as HttpService;
  const configServiceMock = {
    get: jest.fn(() => 'http://localhost:3000'),
  } as unknown as ConfigService;

  beforeEach(async () => {
    patchMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WordpressCredencialesClient,
        { provide: HttpService, useValue: httpServiceMock },
        { provide: ConfigService, useValue: configServiceMock },
      ],
    }).compile();

    client = module.get<WordpressCredencialesClient>(WordpressCredencialesClient);
  });

  it('proxea el PATCH a render-service', async () => {
    patchMock.mockReturnValue(of({ data: { _id: 'p1' } }));

    await client.actualizar('p1', {
      wordpress_url: 'http://localhost:8086',
      wordpress_usuario: 'admin',
      wordpress_app_password_cifrado: 'cifrado-xyz',
    });

    expect(patchMock).toHaveBeenCalledWith(
      'http://localhost:3000/paginas/p1/wordpress',
      {
        wordpress_url: 'http://localhost:8086',
        wordpress_usuario: 'admin',
        wordpress_app_password_cifrado: 'cifrado-xyz',
      },
    );
  });

  it('envuelve un error de render-service en WordpressCredencialesClientError', async () => {
    const axiosError = {
      isAxiosError: true,
      name: 'AxiosError',
      message: 'Request failed',
      config: { headers: new AxiosHeaders() },
      toJSON: () => ({}),
      response: {
        status: 404,
        statusText: '',
        headers: {},
        config: { headers: new AxiosHeaders() },
        data: { message: 'Página no encontrada' },
      },
    } as AxiosError;
    patchMock.mockReturnValue(throwError(() => axiosError));

    await expect(
      client.actualizar('p1', {
        wordpress_url: 'http://localhost:8086',
        wordpress_usuario: 'admin',
        wordpress_app_password_cifrado: 'cifrado-xyz',
      }),
    ).rejects.toThrow(WordpressCredencialesClientError);
  });
});
