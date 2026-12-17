import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface MediaResolution {
  width: number;
  height: number;
  // Ausente en una imagen: no tiene linea de tiempo. La necesita el recorte
  // de la animacion, porque `salida` se ancla al final del clip.
  //
  // El nombre `probeResolution` queda corto respecto de lo que devuelve; se
  // conserva a proposito para no tocar a todos sus llamadores por un rename.
  durationSeconds?: number;
}

interface FfprobeSideData {
  rotation?: number;
}

interface FfprobeOutput {
  format?: { duration?: string };
  streams: Array<{
    width: number;
    height: number;
    side_data_list?: FfprobeSideData[];
    tags?: { rotate?: string };
  }>;
}

// Un video de celular en vertical (ej. iPhone .mov) suele guardarse con
// dimensiones "crudas" en horizontal (ej. 1920x1080) más una matriz de
// rotación de ±90° en los metadatos — el decoder de FFmpeg ya rota el
// frame real antes de que llegue al filtergraph (scale/pad en
// ffmpeg-command.ts), pero ffprobe reporta width/height SIN rotar. Sin
// esto, un video vertical real se clasificaba como horizontal
// (classifyAspectRatio recibía 1920x1080 en vez de 1080x1920) y el
// resultado quedaba con el video encogido y con bandas negras a los
// costados — bug real, encontrado con un .mov de iPhone real, no
// hipotético.
function leerRotacionGrados(
  stream: FfprobeOutput['streams'][0],
): number {
  const desdeSideData = stream.side_data_list?.find(
    (sd) => typeof sd.rotation === 'number',
  )?.rotation;
  if (desdeSideData !== undefined) {
    return desdeSideData;
  }
  const desdeTag = stream.tags?.rotate;
  return desdeTag ? parseInt(desdeTag, 10) : 0;
}

export async function probeResolution(
  filePath: string,
): Promise<MediaResolution> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-show_entries',
    'stream=width,height:stream_tags=rotate:stream_side_data=rotation:format=duration',
    '-of',
    'json',
    filePath,
  ]);

  const parsed = JSON.parse(stdout) as FfprobeOutput;
  const stream = parsed.streams[0];
  if (!stream) {
    throw new Error(`No se pudo leer la resolución de ${filePath}`);
  }

  const rotacion = ((leerRotacionGrados(stream) % 360) + 360) % 360;
  const invertida = rotacion === 90 || rotacion === 270;

  // ffprobe reporta "N/A" cuando el contenedor no la trae: se descarta en vez
  // de dejar pasar un NaN, que mas adelante saldria dentro de una expresion
  // del filtergraph y rompería el render sin decir por que.
  const duracionCruda = parsed.format?.duration;
  const duracion = duracionCruda === undefined ? NaN : Number(duracionCruda);
  const durationSeconds = Number.isFinite(duracion) ? duracion : undefined;

  const resolucion = invertida
    ? { width: stream.height, height: stream.width }
    : { width: stream.width, height: stream.height };

  return { ...resolucion, durationSeconds };
}
