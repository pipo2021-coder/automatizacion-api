import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// 4 segundos: alcanza para una entrada y una salida sin que se pisen, y no
// convierte el preview en una espera. Medido en produccion sobre un clip de
// este largo: ~2,1 s de render en regimen, 3,25 s con el cache de planchas
// frio, 90 KB de salida.
export const DURACION_MUESTRA_S = 4;

// La muestra de VIDEO se genera a partir de la muestra PNG que ya existe por
// bucket, en vez de versionar archivos .mp4 nuevos. Dos motivos: no hay que
// conseguir ni mantener videos de prueba con la proporcion exacta de cada
// bucket (el PNG ya la tiene, y ya hay un test que lo verifica con ffprobe
// real), y el clip resultante recorre el camino de VIDEO del render, que es
// el unico que ejecuta la animacion — un preview sobre la imagen la
// ignoraria por completo.
export async function obtenerMuestraVideo(
  rutaPng: string,
  cacheDir: string,
): Promise<string> {
  const destino = join(cacheDir, `muestra-${DURACION_MUESTRA_S}s-${nombreDe(rutaPng)}.mp4`);
  if (existsSync(destino)) return destino;

  await mkdir(dirname(destino), { recursive: true });
  await execFileAsync('ffmpeg', [
    '-y',
    '-loglevel',
    'error',
    '-loop',
    '1',
    '-i',
    rutaPng,
    '-t',
    String(DURACION_MUESTRA_S),
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-r',
    '30',
    destino,
  ]);

  return destino;
}

function nombreDe(rutaPng: string): string {
  return rutaPng.replace(/[^a-zA-Z0-9_-]/g, '_');
}
