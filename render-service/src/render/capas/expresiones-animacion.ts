import { AnimacionResuelta, TransicionResuelta } from './recortar-animacion';

export interface Lienzo {
  width: number;
  height: number;
}

/**
 * Filtros de opacidad para una capa animada.
 *
 * `alpha=1` no es opcional: sin eso `fade` funde contra NEGRO en vez de tocar
 * el canal alfa, y una capa que "aparece" arrancaría como un rectángulo negro
 * encima del video.
 */
export function filtrosDeOpacidad(animacion: AnimacionResuelta): string[] {
  const filtros: string[] = [];

  if (animacion.entrada?.tipo === 'aparecer') {
    const { inicioS, duracionS } = animacion.entrada;
    filtros.push(`fade=t=in:st=${inicioS}:d=${duracionS}:alpha=1`);
  }
  if (animacion.salida?.tipo === 'aparecer') {
    const { inicioS, duracionS } = animacion.salida;
    filtros.push(`fade=t=out:st=${inicioS}:d=${duracionS}:alpha=1`);
  }

  return filtros;
}

const EJE_DE: Record<string, 'x' | 'y'> = {
  izquierda: 'x',
  derecha: 'x',
  arriba: 'y',
  abajo: 'y',
};

// Signo del lado por el que la capa está FUERA del lienzo: entrando desde la
// izquierda arranca en -ancho; desde la derecha, en +ancho.
const SIGNO_DE: Record<string, number> = {
  izquierda: -1,
  derecha: 1,
  arriba: -1,
  abajo: 1,
};

/**
 * Expresión de desplazamiento para un eje, en el lenguaje de expresiones de
 * FFmpeg (la variable disponible es `t`, en segundos).
 *
 * La plancha de una capa animada es del tamaño del lienzo completo, con la
 * capa ya en su posición final: desplazarla es correr el PNG entero, así que
 * el offset va de ±lado hasta 0 (entrada) o de 0 hasta ±lado (salida).
 *
 * Entrada y salida se SUMAN en vez de resolverse con ramas anidadas: las dos
 * son desplazamientos respecto de la misma posición final, así que componen
 * sin que el orden decida cuál gana.
 */
export function expresionOffset(
  animacion: AnimacionResuelta,
  eje: 'x' | 'y',
  lienzo: Lienzo,
): string {
  const lado = eje === 'x' ? lienzo.width : lienzo.height;
  const terminos: string[] = [];

  const entrada = animacion.entrada;
  if (entrada?.tipo === 'deslizar' && entrada.desde && EJE_DE[entrada.desde] === eje) {
    terminos.push(terminoDeEntrada(entrada, SIGNO_DE[entrada.desde] * lado));
  }

  const salida = animacion.salida;
  if (salida?.tipo === 'deslizar' && salida.desde && EJE_DE[salida.desde] === eje) {
    terminos.push(terminoDeSalida(salida, SIGNO_DE[salida.desde] * lado));
  }

  return terminos.length === 0 ? '0' : terminos.join('+');
}

// De `desplazamiento` a 0 durante la transición, y 0 después. El `max(0,t-st)`
// mantiene el valor inicial durante el retardo, sin necesitar un `if`.
//
// Se emite factorizado —`d*(1-avance)`— y no `d - d*avance`: con un
// desplazamiento negativo la segunda forma produce `-1080--1080*...`, un `--`
// que ningún parser agradece.
function terminoDeEntrada(t: TransicionResuelta, desplazamiento: number): string {
  const avance = `max(0,t-${t.inicioS})/${t.duracionS}`;
  const crudo = `${desplazamiento}*(1-${avance})`;
  return desplazamiento < 0 ? `min(0,${crudo})` : `max(0,${crudo})`;
}

// De 0 a `desplazamiento`, arrancando en `inicioS`.
function terminoDeSalida(t: TransicionResuelta, desplazamiento: number): string {
  const avance = `max(0,t-${t.inicioS})/${t.duracionS}`;
  const crudo = `${desplazamiento}*${avance}`;
  return desplazamiento < 0 ? `max(${desplazamiento},${crudo})` : `min(${desplazamiento},${crudo})`;
}

/**
 * Expresión de opacidad para `drawtext:alpha`, entre 0 y 1.
 *
 * Existe aparte de `filtrosDeOpacidad` porque el texto dinámico NO pasa por
 * `overlay`: se dibuja con `drawtext`, que no admite un `fade` delante y en
 * cambio acepta su propia expresión de alfa.
 *
 * Entrada y salida se MULTIPLICAN: una capa que aparece y después desaparece
 * vale 1 en el medio y 0 en los dos extremos, sin ramas que ordenar.
 */
export function expresionAlpha(animacion: AnimacionResuelta): string | undefined {
  const factores: string[] = [];

  if (animacion.entrada?.tipo === 'aparecer') {
    const { inicioS, duracionS } = animacion.entrada;
    factores.push(`min(1,max(0,(t-${inicioS})/${duracionS}))`);
  }
  if (animacion.salida?.tipo === 'aparecer') {
    const { inicioS, duracionS } = animacion.salida;
    factores.push(`min(1,max(0,(${inicioS + duracionS}-t)/${duracionS}))`);
  }

  return factores.length === 0 ? undefined : factores.join('*');
}
