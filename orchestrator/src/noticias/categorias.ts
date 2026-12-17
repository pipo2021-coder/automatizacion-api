// Las 9 categorías que existen en los 11 sitios WordPress de producción
// (validadas sitio por sitio durante la carga de credenciales del Módulo C —
// ver scripts/wordpress-credenciales.mjs). Si se agrega una categoría acá,
// primero tiene que existir el slug en cada sitio, si no el publish de esa
// nota falla por página.
export const CATEGORIAS_WP = [
  'cultura',
  'deportes',
  'economia',
  'entretenimiento',
  'mundo',
  'policial',
  'politica',
  'sociedad',
  'tecnologia',
] as const;

export type CategoriaWp = (typeof CATEGORIAS_WP)[number];

export function esCategoriaValida(valor: unknown): valor is CategoriaWp {
  return typeof valor === 'string' && (CATEGORIAS_WP as readonly string[]).includes(valor);
}
