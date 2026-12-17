import { Animacion, DireccionDeslizar, TipoTransicion } from './capa.types';

export interface TransicionResuelta {
  tipo: TipoTransicion;
  desde?: DireccionDeslizar;
  /** Segundos desde el inicio del clip. */
  inicioS: number;
  duracionS: number;
}

export interface AnimacionResuelta {
  entrada?: TransicionResuelta;
  salida?: TransicionResuelta;
  /** Presente solo si hubo que recortar; se reporta por header en el preview. */
  recorte?: 'salida-acortada' | 'salida-omitida';
}

/**
 * Acota una animación a la duración real del clip.
 *
 * La validación NO pone tope a `duracion_ms` a propósito: el largo del archivo
 * de entrada no se conoce al diseñar la línea gráfica. El recorte vive acá, y
 * es determinista para que el mismo diseño sobre el mismo clip dé siempre lo
 * mismo:
 *
 *   1. La entrada tiene prioridad y se acota al clip.
 *   2. La salida se acorta contra lo que quede libre.
 *   3. Si no queda nada, la salida no se emite.
 *
 * `salida` se ancla al FINAL del clip, no al retardo: un cierre que arranca a
 * mitad de video y termina antes no es un cierre.
 */
export function recortarAnimacion(
  animacion: Animacion,
  duracionClipS: number,
): AnimacionResuelta {
  const resultado: AnimacionResuelta = {};
  const clip = Math.max(0, duracionClipS);
  let finDeEntrada = 0;

  if (animacion.entrada) {
    const inicioS = Math.min(animacion.entrada.retardo_ms / 1000, clip);
    const duracionS = Math.max(
      0,
      Math.min(animacion.entrada.duracion_ms / 1000, clip - inicioS),
    );
    resultado.entrada = {
      tipo: animacion.entrada.tipo,
      desde: animacion.entrada.desde,
      inicioS,
      duracionS,
    };
    finDeEntrada = inicioS + duracionS;
  }

  if (animacion.salida) {
    const pedida = animacion.salida.duracion_ms / 1000;
    const disponible = clip - finDeEntrada;

    if (disponible <= 0) {
      resultado.recorte = 'salida-omitida';
    } else {
      const duracionS = Math.min(pedida, disponible);
      resultado.salida = {
        tipo: animacion.salida.tipo,
        desde: animacion.salida.desde,
        inicioS: clip - duracionS,
        duracionS,
      };
      if (duracionS < pedida) {
        resultado.recorte = 'salida-acortada';
      }
    }
  }

  return resultado;
}
