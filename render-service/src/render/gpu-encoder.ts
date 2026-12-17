import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type VideoEncoder = 'h264_nvenc' | 'libx264';

// No alcanza con listar los encoders compilados (`ffmpeg -encoders`) — el
// binario de Debian trae h264_nvenc compilado incluso en una máquina sin GPU
// o sin nvidia-container-toolkit configurado, y ahí un intento real de
// usarlo falla ("Cannot init CUDA"/"Unknown encoder"). Una micro-codificación
// real (1 frame, 64x64) es la única forma de distinguir "compilado" de
// "utilizable ahora mismo" en este contenedor puntual.
export async function detectVideoEncoder(): Promise<VideoEncoder> {
  try {
    await execFileAsync('ffmpeg', [
      '-f',
      'lavfi',
      '-i',
      'color=black:size=64x64:rate=1',
      '-frames:v',
      '1',
      '-c:v',
      'h264_nvenc',
      '-f',
      'null',
      '-',
    ]);
    return 'h264_nvenc';
  } catch {
    return 'libx264';
  }
}
