import { ConfigService } from '@nestjs/config';
import { YtDlpClient, YtDlpError } from './yt-dlp-client';

class YtDlpClientTestable extends YtDlpClient {
  public respuesta: { code: number; stderr: string } = { code: 0, stderr: '' };
  public archivoExiste = true;
  public argsRecibidos: string[] = [];
  public cookiesOrigenRecibido?: string;

  protected async ejecutar(args: string[]) {
    this.argsRecibidos = args;
    return this.respuesta;
  }
  protected existeArchivo(): boolean {
    return this.archivoExiste;
  }
  protected async copiarCookies(origen: string): Promise<string> {
    this.cookiesOrigenRecibido = origen;
    return '/tmp/ytdlp-cookies-copia.txt';
  }
}

function nuevoCliente(env: Record<string, string> = {}) {
  const config = {
    get: (k: string) => env[k],
  } as unknown as ConfigService;
  return new YtDlpClientTestable(config);
}

describe('YtDlpClient', () => {
  it('descarga OK y devuelve un outputPath dentro de UPLOAD_DIR', async () => {
    const cliente = nuevoCliente({ UPLOAD_DIR: '/tmp/up' });
    const { outputPath } = await cliente.descargar('https://tiktok.com/x');
    expect(outputPath).toMatch(/^\/tmp\/up\/.+\.mp4$/);
    expect(cliente.argsRecibidos).toEqual(
      expect.arrayContaining(['--max-filesize', '500m', '--no-playlist']),
    );
    // El filtro de duración usa `<=?` (no `<=`) para tolerar duración
    // desconocida — si no, Instagram descarta TODOS los reels (sale 0 sin
    // archivo). Regresión: no volver a `duration<=600`.
    const i = cliente.argsRecibidos.indexOf('--match-filter');
    expect(cliente.argsRecibidos[i + 1]).toBe('duration<=?600');
  });

  it('pasa --cookies con una COPIA escribible, nunca el archivo original', async () => {
    // El original vive en un mount read-only (/secrets:ro) y yt-dlp lo
    // reescribe al final de cada corrida — pasar el path original crashea
    // el proceso entero (Errno 30) aunque la descarga haya salido bien.
    const cliente = nuevoCliente({ YTDLP_COOKIES_PATH: '/secrets/c.txt' });
    await cliente.descargar('https://instagram.com/reel/x');
    expect(cliente.cookiesOrigenRecibido).toBe('/secrets/c.txt');
    expect(cliente.argsRecibidos).toEqual(
      expect.arrayContaining(['--cookies', '/tmp/ytdlp-cookies-copia.txt']),
    );
    expect(cliente.argsRecibidos).not.toContain('/secrets/c.txt');
  });

  describe('proxy (solo TikTok)', () => {
    const PROXY = 'http://u:p@proxy.local:80';

    function proxyDe(cliente: YtDlpClientTestable): string | undefined {
      const i = cliente.argsRecibidos.indexOf('--proxy');
      return i === -1 ? undefined : cliente.argsRecibidos[i + 1];
    }

    it('lo usa en una URL de TikTok', async () => {
      const cliente = nuevoCliente({ YTDLP_PROXY_URL: PROXY });
      await cliente.descargar('https://www.tiktok.com/@a/video/123');
      expect(proxyDe(cliente)).toBe(PROXY);
    });

    // Facebook e Instagram salen directo a propósito: no se paga tránsito
    // por ellos (466 descargas de FB en agosto contra 29 de TikTok) y sus
    // descargas van con el archivo de cookies de sesión del usuario, que no
    // se manda a través de un tercero sin razón.
    it('NO lo usa en Facebook ni en Instagram, aunque esté configurado', async () => {
      for (const url of [
        'https://www.facebook.com/watch/?v=1',
        'https://fb.watch/abc',
        'https://www.instagram.com/reel/x',
      ]) {
        const cliente = nuevoCliente({ YTDLP_PROXY_URL: PROXY });
        await cliente.descargar(url);
        expect(proxyDe(cliente)).toBeUndefined();
      }
    });

    it('sin la env configurada no pasa --proxy ni para TikTok', async () => {
      const cliente = nuevoCliente({});
      await cliente.descargar('https://www.tiktok.com/@a/video/123');
      expect(proxyDe(cliente)).toBeUndefined();
    });

    // El 402 llega envuelto en "Unable to download webpage: ... CONNECT
    // tunnel failed", texto que sin esta rama cae en el genérico permanente
    // y le dice al usuario que el link está mal.
    it('un 402 del proxy se explica como falta de ancho de banda, no como link roto', async () => {
      const cliente = nuevoCliente({ YTDLP_PROXY_URL: PROXY });
      cliente.respuesta = {
        code: 1,
        stderr:
          'ERROR: [TikTok] 123: Unable to download webpage: Failed to perform, curl: (56) CONNECT tunnel failed, response 402',
      };
      cliente.archivoExiste = false;

      const error: YtDlpError = await cliente
        .descargar('https://www.tiktok.com/@a/video/123')
        .then(() => { throw new Error('debería haber fallado'); })
        .catch((e: YtDlpError) => e);

      expect(error.kind).toBe('permanente');
      expect(error.message).toContain('ancho de banda');
    });

    it('un fallo de conexión del proxy se reintenta', async () => {
      const cliente = nuevoCliente({ YTDLP_PROXY_URL: PROXY });
      cliente.respuesta = {
        code: 1,
        stderr: "ProxyError('Failed to perform, curl: (56) CONNECT tunnel failed')",
      };
      cliente.archivoExiste = false;

      const error: YtDlpError = await cliente
        .descargar('https://www.tiktok.com/@a/video/123')
        .then(() => { throw new Error('debería haber fallado'); })
        .catch((e: YtDlpError) => e);

      expect(error.kind).toBe('transitorio');
    });
  });

  it('NO pasa --cookies cuando no está seteado', async () => {
    const cliente = nuevoCliente({});
    await cliente.descargar('https://tiktok.com/x');
    expect(cliente.argsRecibidos).not.toContain('--cookies');
  });

  it('clasifica login/privado como permanente', async () => {
    const cliente = nuevoCliente({});
    cliente.respuesta = {
      code: 1,
      stderr: 'ERROR: [instagram] Requested content is private. Login required.',
    };
    await expect(cliente.descargar('https://instagram.com/reel/x')).rejects.toMatchObject(
      { kind: 'permanente' } as Partial<YtDlpError>,
    );
  });

  it('clasifica error de red/5xx como transitorio', async () => {
    const cliente = nuevoCliente({});
    cliente.respuesta = { code: 1, stderr: 'ERROR: Unable to download: HTTP Error 503' };
    await expect(cliente.descargar('https://tiktok.com/x')).rejects.toMatchObject({
      kind: 'transitorio',
    });
  });

  // Causa REAL de "el downloader dejó de funcionar" (2026-08-10): la
  // conectividad TCP del server hacia la red de Meta falla ~60% de los
  // intentos (medido: 4/10 con curl a 157.240.197.35, 100% de pérdida de
  // ICMP; el enlace en general está sano — 0% a 8.8.8.8). El mismo link
  // fallaba y minutos después funcionaba, pero este stderr no matcheaba
  // ningún patrón transitorio y caía en el genérico PERMANENTE: sin
  // reintentos de la cola, el usuario lo veía como un link roto.
  it('clasifica "Network is unreachable" al conectar (falla de red del server) como transitorio', async () => {
    const cliente = nuevoCliente({});
    cliente.respuesta = {
      code: 1,
      stderr:
        "ERROR: [facebook] 1571422687797016: Unable to download webpage: HTTPSConnection(host='www.facebook.com', port=443): Failed to establish a new connection: [Errno 101] Network is unreachable (caused by TransportError(...))",
    };
    await expect(cliente.descargar('https://www.facebook.com/reel/1571422687797016')).rejects.toMatchObject({
      kind: 'transitorio',
    });
  });

  it('clasifica "Failed to establish a new connection" genérico como transitorio', async () => {
    const cliente = nuevoCliente({});
    cliente.respuesta = {
      code: 1,
      stderr:
        "ERROR: [Instagram] Unable to download webpage: HTTPSConnection(host='www.instagram.com', port=443): Failed to establish a new connection: [Errno 111] Connection refused",
    };
    await expect(cliente.descargar('https://instagram.com/reel/x')).rejects.toMatchObject({
      kind: 'transitorio',
    });
  });

  // TikTok le sirve página de verificación al IP del server (medido
  // 2026-08-10: 0/8 en prod contra 2/3 desde IP residencial, misma versión;
  // el nightly falla igual). Reintentar no lo arregla — pero el mensaje
  // genérico hacía parecer que el link estaba mal.
  it('clasifica el bloqueo de TikTok (unexpected response) como permanente y lo dice', async () => {
    const cliente = nuevoCliente({});
    cliente.respuesta = {
      code: 1,
      stderr:
        'ERROR: [TikTok] 7666171661670010142: Unexpected response from webpage request; please report this issue on https://github.com/yt-dlp/yt-dlp',
    };
    await expect(cliente.descargar('https://tiktok.com/x')).rejects.toMatchObject({
      kind: 'permanente',
      message: expect.stringContaining('TikTok'),
    });
  });

  it('clasifica "empty media response" de Instagram (exige sesión) como permanente', async () => {
    const cliente = nuevoCliente({});
    cliente.respuesta = {
      code: 1,
      stderr:
        'ERROR: [Instagram] DaoOk-7qONo: Instagram sent an empty media response. Check if this post is accessible in your browser without being logged-in',
    };
    await expect(cliente.descargar('https://instagram.com/reels/x')).rejects.toMatchObject({
      kind: 'permanente',
      message: 'No se pudo descargar: el video es privado o requiere iniciar sesión.',
    });
  });

  it('clasifica el challenge intermitente de TikTok (universal data) como transitorio', async () => {
    const cliente = nuevoCliente({});
    cliente.respuesta = {
      code: 1,
      stderr:
        'ERROR: [TikTok] 7619857681917938965: Unable to extract universal data for rehydration; please report this issue',
    };
    await expect(cliente.descargar('https://tiktok.com/x')).rejects.toMatchObject({
      kind: 'transitorio',
    });
  });

  it('clasifica "Unable to extract webpage video data" de TikTok como transitorio', async () => {
    const cliente = nuevoCliente({});
    cliente.respuesta = {
      code: 1,
      stderr: 'ERROR: [TikTok] 123: Unable to extract webpage video data',
    };
    await expect(cliente.descargar('https://tiktok.com/x')).rejects.toMatchObject({
      kind: 'transitorio',
    });
  });

  it('clasifica un 404 (link muerto) como permanente, no transitorio', async () => {
    const cliente = nuevoCliente({});
    cliente.respuesta = {
      code: 1,
      stderr: 'ERROR: Unable to download webpage: HTTP Error 404: Not Found',
    };
    await expect(cliente.descargar('https://tiktok.com/x')).rejects.toMatchObject({
      kind: 'permanente',
    });
  });

  it('clasifica post-de-foto (sin video) como permanente', async () => {
    const cliente = nuevoCliente({});
    cliente.respuesta = { code: 1, stderr: 'ERROR: There is no video in this post' };
    await expect(cliente.descargar('https://instagram.com/p/x')).rejects.toMatchObject({
      kind: 'permanente',
    });
  });

  it('trata exit 0 pero sin archivo (filtrado por duración) como permanente', async () => {
    const cliente = nuevoCliente({});
    cliente.archivoExiste = false;
    await expect(cliente.descargar('https://tiktok.com/x')).rejects.toMatchObject({
      kind: 'permanente',
    });
  });

  it('exit != 0 por crash al guardar cookies CON el video ya bajado → éxito', async () => {
    // Bug real de prod (2026-07-30 00:18 UTC): yt-dlp descargó el mp4 completo
    // y crasheó al reescribir la copia efímera de cookies (PermissionError
    // intermitente) — el job moría como permanente con el video en disco.
    const cliente = nuevoCliente({ UPLOAD_DIR: '/tmp/up' });
    cliente.archivoExiste = true;
    cliente.respuesta = {
      code: 1,
      stderr:
        'Traceback (most recent call last):\n' +
        '  File "yt_dlp/YoutubeDL.py", line 1057, in save_cookies\n' +
        '  File "yt_dlp/cookies.py", line 1305, in open\n' +
        "PermissionError: [Errno 13] Permission denied: '/tmp/ytdlp-cookies-x.txt'",
    };
    const { outputPath } = await cliente.descargar('https://tiktok.com/x');
    expect(outputPath).toMatch(/^\/tmp\/up\/.+\.mp4$/);
  });

  it('crash al guardar cookies SIN archivo bajado sigue siendo error', async () => {
    const cliente = nuevoCliente({ UPLOAD_DIR: '/tmp/up' });
    cliente.archivoExiste = false;
    cliente.respuesta = {
      code: 1,
      stderr: '  File "yt_dlp/YoutubeDL.py", line 1057, in save_cookies\nPermissionError: x',
    };
    await expect(cliente.descargar('https://tiktok.com/x')).rejects.toThrow(YtDlpError);
  });
});
