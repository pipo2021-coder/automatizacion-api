import {
  Bloque,
  MAX_COLUMNAS_TABLA,
  MAX_NEGRITAS,
  MAX_SUBTITULOS,
  MIN_COLUMNAS_TABLA,
  MIN_FILAS_TABLA,
  MIN_ITEMS_LISTA,
  MIN_BLOQUES_PARA_SUBTITULO,
  esTipoBloque,
} from './bloques.types';

// Separador de celdas cuando una tabla se degrada a texto de una sola línea.
// No se usa "|" a propósito: ese carácter terminaría impreso en la portada.
const SEPARADOR_CELDAS = ' — ';

function texto(valor: unknown): string {
  return typeof valor === 'string' ? valor.trim() : '';
}

function listaDeTextos(valor: unknown): string[] {
  if (!Array.isArray(valor)) return [];
  return valor.map(texto).filter((t) => t.length > 0);
}

function matrizDeTextos(valor: unknown): string[][] {
  if (!Array.isArray(valor)) return [];
  return valor
    .map((fila) => (Array.isArray(fila) ? fila.map(texto) : []))
    .filter((fila) => fila.some((celda) => celda.length > 0));
}

function bloqueVacio(tipo: Bloque['tipo']): Bloque {
  return { tipo, texto: '', items: [], ordenada: false, encabezados: [], filas: [] };
}

function comoParrafo(contenido: string): Bloque {
  return { ...bloqueVacio('parrafo'), texto: contenido };
}

/**
 * Limpia un bloque crudo de la IA y lo degrada al tipo más simple que su
 * contenido sostiene: tabla → lista → párrafo. Devuelve null si no queda nada.
 */
function limpiarYDegradar(crudo: any): Bloque | null {
  if (!crudo || !esTipoBloque(crudo.tipo)) return null;

  if (crudo.tipo === 'tabla') {
    // Los encabezados NO se filtran por celda vacía, a diferencia de una lista:
    // la esquina superior izquierda vacía es el caso más común de todos (la
    // columna de etiquetas de fila), y descartarla corría los rótulos una
    // posición — se publicaban los datos bien y los títulos mal, sin error.
    const encabezadosCrudos = Array.isArray(crudo.encabezados)
      ? crudo.encabezados.map(texto)
      : [];
    const encabezados = encabezadosCrudos.some((celda) => celda.length > 0)
      ? encabezadosCrudos.slice(0, MAX_COLUMNAS_TABLA)
      : [];
    const filas = matrizDeTextos(crudo.filas).map((fila) => fila.slice(0, MAX_COLUMNAS_TABLA));
    // El ancho lo definen los DATOS, no los rótulos: contando también los
    // encabezados, un `['', 'A']` sobre filas de una sola celda inventaba una
    // segunda columna vacía en vez de degradar a lista como corresponde.
    const columnas = Math.max(...filas.map((f) => f.length), 0);

    if (columnas >= MIN_COLUMNAS_TABLA && filas.length >= MIN_FILAS_TABLA) {
      // Todas las filas al mismo ancho: una fila corta renderizaba un <tr> con
      // menos <td> que <th> y desalineaba la tabla entera.
      const alAncho = (fila: string[]): string[] =>
        Array.from({ length: columnas }, (_, i) => fila[i] ?? '');
      return {
        ...bloqueVacio('tabla'),
        encabezados: encabezados.length ? alAncho(encabezados) : [],
        filas: filas.map(alAncho),
      };
    }
    // No sostiene una tabla: cada fila pasa a ser un ítem de lista.
    return limpiarYDegradar({
      tipo: 'lista',
      items: filas.map((fila) => fila.join(SEPARADOR_CELDAS)),
      ordenada: false,
    });
  }

  if (crudo.tipo === 'lista') {
    const items = listaDeTextos(crudo.items);
    if (items.length >= MIN_ITEMS_LISTA) {
      return { ...bloqueVacio('lista'), items, ordenada: crudo.ordenada === true };
    }
    if (items.length === 1) return comoParrafo(items[0]);
    return null;
  }

  const contenido = texto(crudo.texto);
  if (!contenido) return null;
  return { ...bloqueVacio(crudo.tipo), texto: contenido };
}

/**
 * Los subtítulos solo se sostienen en una nota larga, nunca abren la nota y no
 * pueden ser más de MAX_SUBTITULOS. Los que no califican bajan a párrafo; el
 * que abría la nota se descarta (un subtítulo inicial duplica el titular).
 */
function acotarSubtitulos(bloques: Bloque[]): Bloque[] {
  // Se cuentan los bloques de CONTENIDO, no solo los párrafos: contando
  // párrafos, una nota con tabla, lista y cita —la que más necesita que le
  // corten secciones— perdía sus subtítulos, al revés de la intención.
  const contenido = bloques.filter((b) => b.tipo !== 'subtitulo').length;
  const permitidos = contenido >= MIN_BLOQUES_PARA_SUBTITULO ? MAX_SUBTITULOS : 0;

  let usados = 0;
  const salida: Bloque[] = [];
  for (const bloque of bloques) {
    if (bloque.tipo !== 'subtitulo') {
      salida.push(bloque);
      continue;
    }
    if (salida.length === 0) continue; // abría la nota
    if (usados < permitidos) {
      usados += 1;
      salida.push(bloque);
      continue;
    }
    salida.push(comoParrafo(bloque.texto));
  }
  return salida;
}

/**
 * Quita las marcas de negrita que pasan del tope, empezando por el final: si la
 * IA resalta media nota, lo resaltado deja de significar algo.
 */
function acotarNegritas(bloques: Bloque[]): Bloque[] {
  let restantes = MAX_NEGRITAS;
  const podar = (valor: string): string =>
    valor.replace(/\*\*([^*]+)\*\*/g, (_coincidencia, contenido: string) => {
      if (restantes > 0) {
        restantes -= 1;
        return `**${contenido}**`;
      }
      return contenido;
    });

  return bloques.map((bloque) => ({
    ...bloque,
    texto: podar(bloque.texto),
    items: bloque.items.map(podar),
    encabezados: bloque.encabezados.map(podar),
    filas: bloque.filas.map((fila) => fila.map(podar)),
  }));
}

/**
 * Red de contención entre lo que la IA devuelve y lo que se publica. Corre UNA
 * sola vez, antes de renderizar: el HTML y el texto plano salen de estos mismos
 * bloques, y así no pueden discrepar.
 */
export function normalizarBloques(bloques: unknown): Bloque[] {
  if (!Array.isArray(bloques)) return [];
  const limpios = bloques
    .map(limpiarYDegradar)
    .filter((bloque): bloque is Bloque => bloque !== null);
  return acotarNegritas(acotarSubtitulos(limpios));
}
