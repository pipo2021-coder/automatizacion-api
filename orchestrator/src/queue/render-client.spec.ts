import { Test, TestingModule } from '@nestjs/testing';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { AxiosError, AxiosHeaders } from 'axios';
import { of, throwError } from 'rxjs';
import { RenderClient, RenderClientError } from './render-client';

describe('RenderClient', () => {
  let client: RenderClient;
  const postMock = jest.fn();

  beforeEach(async () => {
    postMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RenderClient,
        { provide: HttpService, useValue: { post: postMock } },
        { provide: ConfigService, useValue: { get: () => 'http://localhost:3000' } },
      ],
    }).compile();

    client = module.get<RenderClient>(RenderClient);
  });

  it('returns the outputPath on a successful render', async () => {
    postMock.mockReturnValue(of({ data: { outputPath: 'rendered/out.mp4' } }));

    const result = await client.render({
      videoPath: '/in.mp4',
      pageId: 'page-1',
      text: 'Titular',
    });

    expect(result).toEqual({ outputPath: 'rendered/out.mp4' });
    expect(postMock).toHaveBeenCalledWith('http://localhost:3000/render', {
      videoPath: '/in.mp4',
      pageId: 'page-1',
      text: 'Titular',
    });
  });

  it('wraps a 400 response into a RenderClientError with the render-service message', async () => {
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
        data: {
          message:
            'La página X no tiene línea gráfica configurada para el formato horizontal',
        },
      },
    );
    postMock.mockReturnValue(throwError(() => axiosError));

    let caught: unknown;
    try {
      await client.render({
        videoPath: '/in.mp4',
        pageId: 'page-1',
        text: 'Titular',
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(RenderClientError);
    expect((caught as RenderClientError).statusCode).toBe(400);
    expect((caught as RenderClientError).message).toContain(
      'no tiene línea gráfica configurada',
    );
  });

  it('includes subtitle in the request body when provided', async () => {
    postMock.mockReturnValue(of({ data: { outputPath: 'rendered/out.mp4' } }));

    await client.render({
      videoPath: '/in.mp4',
      pageId: 'page-1',
      text: 'Título',
      subtitle: 'Bajada',
    });

    expect(postMock).toHaveBeenCalledWith('http://localhost:3000/render', {
      videoPath: '/in.mp4',
      pageId: 'page-1',
      text: 'Título',
      subtitle: 'Bajada',
    });
  });

  it('includes categoria in the request body when provided', async () => {
    postMock.mockReturnValue(of({ data: { outputPath: 'rendered/out.mp4' } }));

    await client.render({
      videoPath: '/in.mp4',
      pageId: 'page-1',
      text: 'Título',
      categoria: 'Deportes',
    });

    expect(postMock).toHaveBeenCalledWith('http://localhost:3000/render', {
      videoPath: '/in.mp4',
      pageId: 'page-1',
      text: 'Título',
      categoria: 'Deportes',
    });
  });
});
