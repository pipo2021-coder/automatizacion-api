import sanitizeHtml from 'sanitize-html';

// sanitize-html pinado a 2.17.5 (exacto, no ^2.17.5) por dos límites:
// - No se puede SUBIR: 2.17.6+ depende de htmlparser2@^12 (ESM-only), que
//   rompe ts-jest/Jest porque no tiene export condition de CommonJS.
// - No se puede BAJAR: GHSA-vccv-cmxp-4j9h (bypass de javascript: en atributos
//   action/formaction/data/poster/background) afecta hasta 2.17.4.
// La exposición es baja porque esta allowlist NO incluye esos atributos
// (solo href en <a>), así que la barrera está intacta.

// Los 22 sitios corren con usuarios `administrator` (unfiltered_html), así que
// wp_kses_post NO corre del otro lado: esta allowlist es la única barrera real.
// `table` queda afuera a propósito — ninguno de los 22 temas la estila y una
// tabla con los defaults del navegador se publica ilegible en modo oscuro.
export const ETIQUETAS_PERMITIDAS = [
  'p',
  'h2',
  'h3',
  'strong',
  'em',
  'ul',
  'ol',
  'li',
  'blockquote',
  'a',
  'br',
];

export function sanitizarCuerpoColumna(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ETIQUETAS_PERMITIDAS,
    allowedAttributes: { a: ['href'] },
    allowedSchemes: ['http', 'https'],
    disallowedTagsMode: 'discard',
  });
}

// Para los campos que viajan a WordPress SIN pasar por la allowlist del cuerpo:
// el titular y la bajada. Los 22 sitios corren con unfiltered_html y el tema
// imprime el título con `the_title()` sin escapar, así que un `<script>` en el
// titular se publica y se ejecuta. Se aplica al GUARDAR, no al publicar, para
// que la base quede en texto llano y un PATCH posterior no lo reintroduzca.
export function aTextoLlano(texto: string): string {
  return sanitizeHtml(texto, { allowedTags: [], allowedAttributes: {} }).trim();
}

const ENTIDADES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
};

// `cuerpo_texto` es la versión sin marcado que se guarda al lado del HTML.
// sanitize-html no inserta saltos al quitar bloques, así que los ponemos
// nosotros antes de despojar: sin esto, dos párrafos salen pegados.
export function htmlATextoPlano(html: string): string {
  const conSaltos = html
    .replace(/<\/(p|h2|h3|li|blockquote)>/gi, '$&\n\n')
    .replace(/<br\s*\/?>/gi, '\n');

  const plano = sanitizeHtml(conSaltos, { allowedTags: [], allowedAttributes: {} });

  return plano
    .replace(/&amp;|&lt;|&gt;|&quot;|&#39;/g, (entidad) => ENTIDADES[entidad])
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
