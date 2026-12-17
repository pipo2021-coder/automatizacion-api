import { Bloque } from './bloques.types';

// Mismo separador que usa la degradación de tablas en normalizar-bloques.ts.
// Nunca "|": ese carácter terminaría impreso en una portada.
const SEPARADOR_CELDAS = ' — ';

/**
 * Saca las marcas de énfasis y deja el texto pelado. Es lo que evita que un
 * "**custodia**" termine impreso tal cual en una portada — pasó el 2026-08-12
 * en 5 de las 20 portadas del día.
 *
 * Asteriscos desbalanceados se borran completamente (nunca son contenido
 * legítimo en una nota en español). Guiones bajos sobrantes se preservan
 * (pueden ser legítimos en nombres de variables o palabras compuestas).
 *
 * Los guiones bajos de énfasis solo se reconocen si van rodeados de límites
 * de palabra (espacio, puntuación, inicio/fin), no dentro de identificadores.
 */
export function quitarMarcasInline(valor: string): string {
  return valor
    .replace(/\*\*([^*]+)\*\*/g, '$1') // Pares de asteriscos
    .replace(/(?<![a-zA-Z0-9])_([^_]+)_(?![a-zA-Z0-9])/g, '$1') // Pares de guiones bajos con límites
    .replace(/\*/g, ''); // Asteriscos sobrantes
}

/** Toda línea aplanada cierra con punto: el ajustador de portadas parte por oraciones. */
function comoOracion(valor: string): string {
  const limpio = quitarMarcasInline(valor).trim();
  return /[.!?]$/.test(limpio) ? limpio : `${limpio}.`;
}

function bloqueATexto(bloque: Bloque): string {
  switch (bloque.tipo) {
    case 'parrafo':
    case 'subtitulo':
    case 'cita':
      return quitarMarcasInline(bloque.texto);
    case 'lista':
      return bloque.items.map(comoOracion).join(' ');
    case 'tabla': {
      const filas = bloque.encabezados.length
        ? [bloque.encabezados, ...bloque.filas]
        : bloque.filas;
      return filas.map((fila) => comoOracion(fila.join(SEPARADOR_CELDAS))).join(' ');
    }
  }
}

/**
 * Texto plano equivalente a los mismos bloques que se renderizan a HTML. Los
 * párrafos van separados por doble salto de línea: es la convención que ya
 * esperan armarContenido() y el ajustador de portadas.
 */
export function bloquesATexto(bloques: Bloque[]): string {
  return bloques
    .map(bloqueATexto)
    .map((linea) => linea.trim())
    .filter((linea) => linea.length > 0)
    .join('\n\n');
}
