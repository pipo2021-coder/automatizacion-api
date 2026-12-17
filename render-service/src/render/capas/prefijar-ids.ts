// Los id de un SVG (linearGradient, clipPath, mask, filter, symbol) son
// globales al documento. Al fusionar varias piezas en una sola plancha, dos
// exportaciones de Illustrator con `id="a"` cada una se pisan y una sale con
// el relleno de la otra. Se prefijan todos los id declarados y se reescriben
// sus referencias.
//
// Enfoque por expresión regular, no por parser de XML: el SVG que entra ya
// pasó por resvg sin problemas y sumar una dependencia de parseo para esto
// no se paga. La contra conocida y aceptada: solo se prefijan los id que
// aparecen dentro de una etiqueta, y una referencia dentro de un bloque
// <style> con selectores CSS (`#a { … }`) no se reescribe — ningún SVG de
// las 49 páginas los usa hoy, y una pieza que los use se vería mal en el
// preview, no fallaría en silencio en producción.
const ID_DECLARADO = /(<[^>]*\sid=")([^"]+)(")/g;
// `url(#a)`, `url("#a")` y `url('#a')` son las tres formas válidas, y hay
// exportadores que emiten las de comillas. Cubrir solo la desnuda dejaba la
// referencia apuntando al id VIEJO mientras su declaración sí se renombraba:
// el relleno desaparece, sin ningún error — el mismo tipo de fallo silencioso
// que ya se pagó con las comillas simples en `quitarAtributosImpuestos`.
const REFERENCIA_URL = /(url\(["']?#)([^)"']+)(["']?\))/g;
const REFERENCIA_HREF = /((?:xlink:)?href="#)([^"]+)(")/g;

// `prefijo` es `capa.id`, y puede llegar acá sin haber pasado por el DTO
// (un documento ya guardado en Mongo antes de que existiera la validación,
// o un futuro camino de escritura que no valide) — `validarCapas`, que sí
// corre antes de cada escritura, solo exige unicidad, no un juego de
// caracteres. Acá NO corresponde escapar (convertir `"` en `&quot;`, como
// sí se hace en plancha-svg.ts para colores y texto): un id no es texto
// libre, es un IDENTIFICADOR que tiene que coincidir letra por letra entre
// su declaración (`id="…"`) y cada referencia (`url(#…)`, `href="#…"`) —
// esas referencias son texto plano dentro del atributo, no pasan por un
// parser XML, así que escapar la declaración pero no (o de otra forma) la
// referencia las desalinearía en SILENCIO, un fallo peor que el bug
// original. Se SANEA en cambio al mismo juego de caracteres que ya exige
// `CapaBaseDto.id` (`[A-Za-z0-9_-]+`), acá adentro y no en el call site,
// para que ningún llamador futuro pueda olvidarlo. Con un id ya válido es
// un no-op; con uno legacy u hostil, reemplaza lo que no entre.
function sanearPrefijo(prefijo: string): string {
  return prefijo.replace(/[^A-Za-z0-9_-]/g, '_');
}

export function prefijarIds(svg: string, prefijo: string): string {
  const prefijoSeguro = sanearPrefijo(prefijo);
  const declarados = new Set<string>();
  for (const match of svg.matchAll(ID_DECLARADO)) {
    declarados.add(match[2]);
  }
  if (declarados.size === 0) return svg;

  const renombrar = (id: string): string =>
    declarados.has(id) ? `${prefijoSeguro}__${id}` : id;

  return svg
    .replace(
      ID_DECLARADO,
      (_m, abre, id, cierra) => `${abre}${renombrar(id)}${cierra}`,
    )
    .replace(
      REFERENCIA_URL,
      (_m, abre, id, cierra) => `${abre}${renombrar(id)}${cierra}`,
    )
    .replace(
      REFERENCIA_HREF,
      (_m, abre, id, cierra) => `${abre}${renombrar(id)}${cierra}`,
    );
}
