import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { detectarPlataforma } from './plataforma.util';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

export type YtDlpErrorKind = 'transitorio' | 'permanente';

export class YtDlpError extends Error {
  constructor(
    message: string,
    public readonly kind: YtDlpErrorKind,
  ) {
    super(message);
    this.name = 'YtDlpError';
  }
}

export interface YtDlpResult {
  outputPath: string;
}

const DEFAULT_MAX_FILESIZE_MB = 500;
const DEFAULT_MAX_DURATION_S = 600;

@Injectable()
export class YtDlpClient {
  private readonly logger = new Logger(YtDlpClient.name);

  constructor(private readonly config: ConfigService) {}

  async descargar(url: string): Promise<YtDlpResult> {
    const uploadDir = this.config.get<string>('UPLOAD_DIR') ?? './uploads';
    const maxMb = Number(
      this.config.get<string>('YTDLP_MAX_FILESIZE_MB') ?? DEFAULT_MAX_FILESIZE_MB,
    );
    const maxDur = Number(
      this.config.get<string>('YTDLP_MAX_DURATION_S') ?? DEFAULT_MAX_DURATION_S,
    );
    const cookies = this.config.get<string>('YTDLP_COOKIES_PATH');
    const outputPath = resolve(uploadDir, `${randomUUID()}.mp4`);

    const args = [
      '--no-playlist',
      '--max-filesize',
      `${maxMb}m`,
      // `<=?` (no `<=`) hace que el filtro también acepte cuando `duration`
      // viene desconocida: Instagram (y a veces Facebook) no exponen la
      // duración antes de bajar, y con `<=` yt-dlp descarta la entrada y sale
      // con código 0 sin dejar archivo — rompía TODOS los reels de IG aunque
      // duren segundos. El tope de tamaño (--max-filesize) sigue acotando.
      '--match-filter',
      `duration<=?${maxDur}`,
      '-f',
      'mp4/bestvideo[ext=mp4]+bestaudio[ext=m4a]/best',
      '--merge-output-format',
      'mp4',
      '-o',
      outputPath,
      url,
    ];
    // yt-dlp REESCRIBE el archivo de cookies al final de CADA corrida
    // (rotación de sesión), incluso con -s. En prod el archivo vive en un
    // mount read-only (/secrets:ro en docker-compose) y ese write crashea el
    // proceso entero (OSError Errno 30 / PYI-232, excepción no controlada)
    // DESPUÉS de haber descargado — el job quedaba en error genérico con el
    // video ya bajado en disco. Bug real de prod: con cookies configuradas,
    // TODAS las descargas (TikTok/FB/IG) salían exit != 0. Se le pasa una
    // copia efímera en un path escribible; la rotación de sesión que yt-dlp
    // escriba ahí se descarta a propósito (el original queda intacto).
    let cookiesEfimeras: string | undefined;
    if (cookies) {
      cookiesEfimeras = await this.copiarCookies(cookies);
      args.unshift('--cookies', cookiesEfimeras);
    }

    // Proxy SOLO para TikTok, y solo si hay uno configurado. TikTok le sirve
    // una página de verificación al IP de datacenter del server (medido el
    // 2026-09-02: 0/7 desde el server contra 2/3 desde una IP residencial,
    // misma URL y misma versión de yt-dlp), y el filtro es datacenter vs
    // residencial — no "proxy sí/no".
    //
    // Facebook e Instagram siguen saliendo DIRECTO a propósito: no tiene
    // sentido pagar tránsito por ellos (466 descargas de FB en agosto contra
    // 29 de TikTok) y, sobre todo, sus descargas van con el archivo de
    // cookies de sesión del usuario — no se manda eso a través de un tercero
    // sin una razón.
    const proxy = this.config.get<string>('YTDLP_PROXY_URL');
    if (proxy && detectarPlataforma(url) === 'tiktok') {
      args.unshift('--proxy', proxy);
      // Nunca loguear la URL del proxy: lleva usuario y contraseña.
      this.logger.log(`TikTok: descargando a través del proxy configurado`);
    }

    try {
      const { code, stderr } = await this.ejecutar(args);
      if (code !== 0) {
        // yt-dlp reescribe el archivo de cookies al SALIR y ese write puede
        // crashear después de una descarga ya completa (visto en prod
        // 2026-07-30: PermissionError intermitente sobre la copia efímera,
        // con el mp4 entero en disco y timestamp idéntico al crash). Si el
        // archivo final existe y el traceback es del guardado de cookies,
        // la descarga fue exitosa — la rotación de cookies se descarta a
        // propósito, nunca es parte del éxito del job.
        if (this.existeArchivo(outputPath) && stderr.includes('save_cookies')) {
          this.logger.warn(
            `yt-dlp crasheó guardando cookies tras una descarga completa — se ignora (${url})`,
          );
          return { outputPath };
        }
        throw this.clasificarError(stderr);
      }
      // yt-dlp puede salir 0 sin bajar nada cuando el --match-filter descarta el
      // video (p. ej. supera la duración) — el archivo no queda en disco.
      if (!this.existeArchivo(outputPath)) {
        throw new YtDlpError(
          'El video no cumple los límites (duración o tamaño máximos).',
          'permanente',
        );
      }
      return { outputPath };
    } finally {
      if (cookiesEfimeras) {
        await rm(cookiesEfimeras, { force: true }).catch(() => undefined);
      }
    }
  }

  protected async copiarCookies(origen: string): Promise<string> {
    const destino = resolve(tmpdir(), `ytdlp-cookies-${randomUUID()}.txt`);
    await copyFile(origen, destino);
    return destino;
  }

  protected ejecutar(
    args: string[],
  ): Promise<{ code: number; stderr: string }> {
    return new Promise((resolvePromise) => {
      const proc = spawn('yt-dlp', args, { stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      proc.stderr!.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      proc.on('error', (err) => {
        resolvePromise({ code: 1, stderr: `spawn error: ${err.message}` });
      });
      proc.on('close', (code) => {
        resolvePromise({ code: code ?? 1, stderr });
      });
    });
  }

  protected existeArchivo(path: string): boolean {
    return existsSync(path);
  }

  private clasificarError(stderr: string): YtDlpError {
    const s = stderr.toLowerCase();
    this.logger.warn(`yt-dlp falló: ${stderr.slice(0, 500)}`);

    // TikTok sirve intermitentemente una página de challenge sin los datos
    // del video (issue abierto upstream, yt-dlp/yt-dlp#15418) — medido real
    // en prod y local: ~1-2 de cada 5 intentos sale bien, el resto cae acá.
    // Reintentar es la mitigación correcta, no un error del link.
    if (
      /unable to extract universal data|unable to extract webpage video data/.test(
        s,
      )
    ) {
      return new YtDlpError(
        'TikTok no devolvió los datos del video (falla intermitente del sitio), se reintentará.',
        'transitorio',
      );
    }
    // TikTok le sirve una página de verificación (captcha) al IP del server:
    // yt-dlp recibe 200 con HTML que no trae los datos del video y responde
    // esto. Medido 2026-08-10: 0/8 desde prod contra 2/3 desde una IP
    // residencial, misma versión — y el nightly falla igual, así que no es el
    // pin. Reintentar no lo destraba (a diferencia del challenge viejo de
    // "universal data"), pero el mensaje genérico hacía parecer que el link
    // estaba mal. Permanente CON causa, no permanente mudo.
    if (/unexpected response from webpage request/.test(s)) {
      return new YtDlpError(
        'TikTok está bloqueando las descargas desde el servidor (le responde con una verificación). No es el link.',
        'permanente',
      );
    }
    // Errores del PROXY, no del link ni del sitio. Van antes que las ramas
    // de conexión y de contenido porque su texto las pisa: un 402 llega como
    // "Unable to download webpage: ... CONNECT tunnel failed", que sin esto
    // caía en el genérico permanente y el usuario leía "no se pudo descargar
    // desde el link provisto" — con el link perfectamente sano y el problema
    // en la cuenta del proxy. Medido el 2026-09-02: el proxy Webshare
    // configurado responde "Bandwidth limit reached" y 402 en el CONNECT.
    if (/bandwidth limit reached|response 402|http error 402/.test(s)) {
      return new YtDlpError(
        'El proxy se quedó sin ancho de banda contratado. No es el link: hay que recargar el plan del proxy.',
        'permanente',
      );
    }
    if (/proxyerror|connect tunnel failed|proxy authentication|http error 407/.test(s)) {
      return new YtDlpError(
        'El proxy rechazó la conexión (credenciales o disponibilidad), se reintentará.',
        'transitorio',
      );
    }
    // Fallo de CONEXIÓN, no del link: la conectividad del server hacia la red
    // de Meta viene intermitente (medido 2026-08-10: 4/10 con curl a la IP de
    // Facebook, 100% de pérdida de ICMP, con el enlace general sano). El mismo
    // link fallaba y minutos después funcionaba; sin esta rama caía en el
    // genérico permanente y la cola no reintentaba. Va ANTES de los patrones
    // de contenido, pero se matchea el establecimiento de la conexión (no un
    // "Unable to download webpage" a secas, que también trae los 404).
    if (
      /network is unreachable|failed to establish a new connection|connection refused|no route to host|errno 101|errno 111|temporary failure in name resolution/.test(
        s,
      )
    ) {
      return new YtDlpError(
        'No se pudo conectar con el sitio del video (falla de red del servidor), se reintentará.',
        'transitorio',
      );
    }
    if (/no video|only images|no formats|unsupported url/.test(s)) {
      return new YtDlpError(
        'El link no contiene un video descargable (¿es una foto o carrusel?).',
        'permanente',
      );
    }
    // "empty media response": Instagram dejó de servir media a clientes
    // anónimos (verificado 2026-07-29 desde server E IP residencial — no es
    // el IP del datacenter). Sin cookies de una sesión real
    // (YTDLP_COOKIES_PATH) ningún link de Instagram baja.
    if (
      /private|login required|log in|sign in|not available|http error 401|http error 403|empty media response/.test(
        s,
      )
    ) {
      return new YtDlpError(
        'No se pudo descargar: el video es privado o requiere iniciar sesión.',
        'permanente',
      );
    }
    if (/max-filesize|larger than|file is larger/.test(s)) {
      return new YtDlpError(
        'El video supera el tamaño máximo permitido.',
        'permanente',
      );
    }
    if (
      /http error 5\d\d|http error 429|timed out|timeout|temporary failure|connection reset/.test(
        s,
      )
    ) {
      return new YtDlpError(
        'Error temporal al descargar el video, se reintentará.',
        'transitorio',
      );
    }
    return new YtDlpError(
      'No se pudo descargar el video desde el link provisto.',
      'permanente',
    );
  }
}
