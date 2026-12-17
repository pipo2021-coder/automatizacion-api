// Lista cerrada a propósito — la IA elige de acá, no genera texto libre. La
// píldora del chip (render-service) tiene ancho fijo, horneado en el fondo
// estático de cada página; una categoría de texto libre podría desbordarla.
export const CATEGORIAS_NOTICIA = [
  'Política',
  'Economía',
  'Deportes',
  'Cultura',
  'Sociedad',
  'Internacional',
  'Tecnología',
  'Entretenimiento',
  'Seguridad',
  'Salud',
] as const;

export type CategoriaNoticia = (typeof CATEGORIAS_NOTICIA)[number];
