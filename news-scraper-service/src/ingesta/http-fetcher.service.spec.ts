import { of } from 'rxjs';
import { HttpFetcher, USER_AGENT } from './http-fetcher.service';

describe('HttpFetcher', () => {
  it('manda el User-Agent identificable y respeta timeout', async () => {
    const get = jest.fn().mockReturnValue(of({ data: 'hola' }));
    const fetcher = new HttpFetcher({ get } as any);
    const texto = await fetcher.getTexto('https://x.bo');
    expect(texto).toBe('hola');
    expect(get).toHaveBeenCalledWith(
      'https://x.bo',
      expect.objectContaining({
        timeout: 15_000,
        headers: expect.objectContaining({ 'User-Agent': USER_AGENT }),
        responseType: 'text',
      }),
    );
  });

  it('getJson pide responseType json y devuelve el body parseado', async () => {
    const cuerpo = [{ id: 1 }];
    const get = jest.fn().mockReturnValue(of({ data: cuerpo }));
    const fetcher = new HttpFetcher({ get } as any);
    const json = await fetcher.getJson('https://x.bo/wp-json/wp/v2/posts');
    expect(json).toBe(cuerpo);
    expect(get).toHaveBeenCalledWith(
      'https://x.bo/wp-json/wp/v2/posts',
      expect.objectContaining({
        timeout: 15_000,
        headers: expect.objectContaining({ 'User-Agent': USER_AGENT }),
        responseType: 'json',
      }),
    );
  });
});
