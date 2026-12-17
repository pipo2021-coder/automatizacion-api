import { JsreportClient, JsreportClientError } from './jsreport-client';
import { ConfigService } from '@nestjs/config';
import { of, throwError } from 'rxjs';

describe('JsreportClient', () => {
  const post = jest.fn();
  const httpService = { post } as any;
  const config = new ConfigService({
    JSREPORT_URL: 'http://jsreport.test:5488',
    JSREPORT_USERNAME: 'admin',
    JSREPORT_PASSWORD: 'secreta',
  });
  const client = new JsreportClient(httpService, config);

  beforeEach(() => post.mockReset());

  it('renderPdf postea template inline con recipe chrome-pdf y basic auth', async () => {
    post.mockReturnValue(of({ data: Buffer.from('PDF') }));
    const buffer = await client.renderPdf('<html>x</html>');
    expect(buffer).toEqual(Buffer.from('PDF'));
    const [url, body, opciones] = post.mock.calls[0];
    expect(url).toBe('http://jsreport.test:5488/api/report');
    expect(body.template).toMatchObject({
      content: '<html>x</html>',
      engine: 'handlebars',
      recipe: 'chrome-pdf',
      chrome: { format: 'A4', printBackground: true },
    });
    expect(opciones.auth).toEqual({ username: 'admin', password: 'secreta' });
    expect(opciones.responseType).toBe('arraybuffer');
  });

  it('renderJpg usa recipe chrome-image con viewport A4 fijo, no fullPage', async () => {
    post.mockReturnValue(of({ data: Buffer.from('JPG') }));
    await client.renderJpg('<html>x</html>');
    const [, body] = post.mock.calls[0];
    expect(body.template).toMatchObject({
      recipe: 'chrome-image',
      chromeImage: {
        type: 'jpeg',
        quality: 90,
        fullPage: false,
        viewportWidth: 794,
        viewportHeight: 1123,
      },
    });
  });

  it('error HTTP → JsreportClientError con statusCode', async () => {
    post.mockReturnValue(
      throwError(() => ({ response: { status: 400, data: {} }, message: 'Bad Request' })),
    );
    await expect(client.renderPdf('<html>x</html>')).rejects.toThrow(JsreportClientError);
    await expect(client.renderPdf('<html>x</html>')).rejects.toMatchObject({ statusCode: 400 });
  });
});
