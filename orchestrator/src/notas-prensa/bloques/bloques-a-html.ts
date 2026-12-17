import { Bloque } from './bloques.types';

/**
 * Escapa TODO el texto que viene de la IA. Es la misma función que hoy vive
 * privada en WordpressPublishProcessor: pasa a vivir acá y el processor la
 * importa (Task 7), para que exista una sola.
 */
export function escaparHtml(valor: string): string {
  return valor
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Escapa primero y recién después convierte las marcas de énfasis. El orden es
 * la garantía completa del diseño: como las etiquetas las emite esta función y
 * nunca la IA, "**<script>**" termina en "<strong>&lt;script&gt;</strong>".
 *
 * Los sitios corren con `unfiltered_html` (usuarios administrator), así que
 * WordPress no filtra nada: acá no hay una segunda línea de defensa.
 *
 * Asteriscos desbalanceados se borran completamente (nunca son contenido
 * legítimo en una nota en español). Guiones bajos sobrantes se preservan
 * (pueden ser legítimos en nombres de variables o palabras compuestas).
 *
 * Los guiones bajos de énfasis solo se reconocen si van rodeados de límites
 * de palabra (espacio, puntuación, inicio/fin), no dentro de identificadores.
 */
export function textoInlineAHtml(valor: string): string {
  return escaparHtml(valor)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(?<![a-zA-Z0-9])_([^_]+)_(?![a-zA-Z0-9])/g, '<em>$1</em>')
    .replace(/\*/g, ''); // Asteriscos sobrantes
}

function celdas(fila: string[], etiqueta: 'td' | 'th'): string {
  return fila.map((celda) => `<${etiqueta}>${textoInlineAHtml(celda)}</${etiqueta}>`).join('');
}

function bloqueAHtml(bloque: Bloque): string {
  switch (bloque.tipo) {
    case 'parrafo':
      return `<p>${textoInlineAHtml(bloque.texto)}</p>`;
    case 'subtitulo':
      // Un solo nivel a propósito: con 2 subtítulos como tope, una jerarquía
      // de h2/h3 no aporta y agrega una regla más que la IA puede romper.
      return `<h2>${textoInlineAHtml(bloque.texto)}</h2>`;
    case 'cita':
      return `<blockquote><p>${textoInlineAHtml(bloque.texto)}</p></blockquote>`;
    case 'lista': {
      const etiqueta = bloque.ordenada ? 'ol' : 'ul';
      const items = bloque.items
        .map((item) => `<li>${textoInlineAHtml(item)}</li>`)
        .join('');
      return `<${etiqueta}>${items}</${etiqueta}>`;
    }
    case 'tabla': {
      const thead = bloque.encabezados.length
        ? `<thead><tr>${celdas(bloque.encabezados, 'th')}</tr></thead>`
        : '';
      const tbody = bloque.filas
        .map((fila) => `<tr>${celdas(fila, 'td')}</tr>`)
        .join('');
      return `<table>${thead}<tbody>${tbody}</tbody></table>`;
    }
  }
}

export function bloquesAHtml(bloques: Bloque[]): string {
  return bloques.map(bloqueAHtml).join('');
}
