// Contrato entre la IA y el renderizador: la IA devuelve bloques tipados, nunca
// HTML. Todos los campos son obligatorios en el json_schema (`strict: true` lo
// exige) y llegan vacíos cuando no aplican al tipo.
export type TipoBloque = 'parrafo' | 'subtitulo' | 'lista' | 'cita' | 'tabla';

export const TIPOS_BLOQUE: readonly TipoBloque[] = [
  'parrafo',
  'subtitulo',
  'lista',
  'cita',
  'tabla',
];

export interface Bloque {
  tipo: TipoBloque;
  texto: string; // parrafo | subtitulo | cita
  items: string[]; // lista
  ordenada: boolean; // lista numerada (true) o con viñetas (false)
  encabezados: string[]; // tabla
  filas: string[][]; // tabla
}

// Topes de la red de contención. El prompt los pide; normalizarBloques los
// garantiza cuando el modelo desobedece.
export const MAX_SUBTITULOS = 2;
// Bloques de CONTENIDO (todo menos los propios subtítulos), no párrafos: el
// nombre viejo, MIN_PARRAFOS_PARA_SUBTITULO, indujo a contar solo `parrafo` y
// una nota con tabla y lista terminaba perdiendo sus subtítulos.
export const MIN_BLOQUES_PARA_SUBTITULO = 5;
export const MAX_NEGRITAS = 3;
export const MIN_ITEMS_LISTA = 2;
export const MIN_FILAS_TABLA = 2;
export const MIN_COLUMNAS_TABLA = 2;
// Más ancha que esto se desborda en celular en los temas de los sitios.
export const MAX_COLUMNAS_TABLA = 4;

export function esTipoBloque(valor: unknown): valor is TipoBloque {
  return typeof valor === 'string' && (TIPOS_BLOQUE as readonly string[]).includes(valor);
}
