import {
  CapaForma,
  CapaGrafica,
  CapaImagen,
  CapaTextoFijo,
  Efectos,
} from './capa.types';
import { prefijarIds } from './prefijar-ids';

export interface PiezaEnMemoria {
  contenido: Buffer;
  // Con punto, tal cual la devuelve `extname` (".svg", ".png").
  extension: string;
}

export interface ConstruirPlanchaOptions {
  capas: CapaGrafica[];
  canonicalWidth: number;
  canonicalHeight: number;
  // Clave: capa.archivo, tal cual está guardado.
  piezas: Map<string, PiezaEnMemoria>;
  // Nombre de familia real de cada fuente, leído del propio archivo .ttf.
  // resvg matchea por NOMBRE DE FAMILIA, nunca por ruta: emitir la ruta como
  // font-family deja el texto con la fuente equivocada, en silencio. Quien
  // resuelve los nombres es plancha-cache (Task 5) con opentype.js; el
  // builder se queda puro.
  familias: Map<string, string>; // clave: capa.fuente (la ruta), valor: el nombre de familia
}

export interface PlanchaSvg {
  svg: string;
  // Rutas de fuente que resvg tiene que cargar para rasterizar esta plancha
  // — sin esto, una capa de texto fijo sale con la fuente por defecto del
  // sistema (o con nada, dentro del contenedor). Rutas, no nombres: es lo
  // que necesita el `fontFiles` de resvg.
  fuentes: string[];
}

const MIME_POR_EXTENSION: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

function escaparXml(texto: string): string {
  return texto
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function preserveAspectRatio(ajuste: 'contener' | 'estirar'): string {
  return ajuste === 'estirar' ? 'none' : 'xMidYMid meet';
}

// Una pieza .svg exportada tal cual (Illustrator/Inkscape) trae su propio
// <?xml ...?> al principio del archivo — legal como documento standalone,
// pero un token inválido en cuanto ese texto queda ANIDADO dentro de otro
// documento XML (la plancha). resvg rechaza el documento entero con "unknown
// token" en vez de ignorarlo. Detectado recién contra un asset real
// (RADAR ILLIMANI) — ningún fixture de test lo traía. Un DOCTYPE, si
// apareciera, tiene el mismo problema y se quita por la misma razón.
function quitarPrologoXml(svg: string): string {
  return svg
    .replace(/^\s*<\?xml[^>]*\?>\s*/i, '')
    .replace(/^\s*<!DOCTYPE[^>]*>\s*/i, '');
}

// Los atributos que la etiqueta <svg> anidada SIEMPRE termina llevando —
// posición/tamaño impuestos por la capa, más los dos que evitan el bug de
// resvg documentado en embeberSvgAnidado. Una sola lista: tanto quien limpia
// el root de la pieza como quien arma la etiqueta final leen de ACÁ, para
// que no puedan desincronizarse. Hallazgo real de review (no cubierto por
// ningún test hasta ahora): la limpieza y la inyección enumeraban los
// atributos por separado, y alcanzaba con que una pieza real trajera
// `preserveAspectRatio` en su propio root (común en exports "responsive" de
// Illustrator/Inkscape) para que quedara duplicado igual que en el bug del
// width/height — mismo fallo de resvg, atributo distinto, sin ningún test
// que lo agarrara porque ni los fixtures ni el asset real usado para
// verificar declaraban ese atributo.
const ATRIBUTOS_IMPUESTOS = [
  'x',
  'y',
  'width',
  'height',
  'preserveAspectRatio',
  'overflow',
] as const;

// El root <svg> de una pieza exportada casi siempre trae su propio
// x/y/width/height (Illustrator los declara por default), y a veces también
// preserveAspectRatio. Si no se quitan antes de imponer los propios, la
// etiqueta queda con el atributo repetido dos veces y resvg rechaza el
// documento ENTERO — no solo esa pieza. Detectado recién contra assets
// reales (RADAR ILLIMANI): ningún fixture de test declaraba estos atributos
// en su root, así que los tests a nivel de string no lo veían.
//
// Cubre comillas simples Y dobles — ambas son XML válido, y algunas
// herramientas de exportación (Figma) emiten simples. Cubrir solo dobles
// reintroduce el mismo choque de atributo duplicado que esta función existe
// para evitar: un atributo con comillas simples sobrevive sin tocar y
// `embeberSvgAnidado` le suma un segundo con el mismo nombre.
function quitarAtributosImpuestos(svg: string): string {
  const alternativas = ATRIBUTOS_IMPUESTOS.join('|');
  const regex = new RegExp(`\\s(?:${alternativas})=(?:"[^"]*"|'[^']*')`, 'gi');
  return svg.replace(
    /^(<svg\b)([^>]*)>/i,
    (_m, apertura: string, atributos: string) => {
      const limpios = atributos.replace(regex, '');
      return `${apertura}${limpios}>`;
    },
  );
}

// Reescribe la etiqueta raíz de la pieza para posicionarla dentro de la
// plancha, conservando su viewBox (que es lo que le da la escala). Un <svg>
// anidado es SVG 1.1 válido y resvg lo soporta.
function embeberSvgAnidado(capa: CapaImagen, contenido: string): string {
  // El default de <svg> anidado es recortar al propio viewport (equivalente
  // a overflow:hidden). resvg 2.6.2 (última estable) PANICA — abort nativo,
  // no una excepción JS atrapable — al calcular ese recorte contra ciertas
  // combinaciones reales de trazos que exceden su viewBox (visto con las
  // franjas de círculos concéntricos de RADAR ILLIMANI, que a propósito
  // sangran fuera del lienzo). "visible" evita ese camino de cálculo
  // enteramente. No es solo un parche al bug: coincide con el comportamiento
  // previo a esta fase, donde cada pieza se rasterizaba SOLA — nunca hubo
  // recorte cruzado entre piezas. La contraparte de esta decisión (una caja
  // más chica que el lienzo completo ya no recorta el arte que se le pase)
  // queda documentada en `CapaImagen.ajuste` (capa.types.ts).
  const valores: Record<(typeof ATRIBUTOS_IMPUESTOS)[number], string> = {
    x: `${capa.x}`,
    y: `${capa.y}`,
    width: `${capa.w}`,
    height: `${capa.h}`,
    preserveAspectRatio: preserveAspectRatio(capa.ajuste),
    overflow: 'visible',
  };

  const limpio = quitarAtributosImpuestos(quitarPrologoXml(contenido));
  const prefijado = prefijarIds(limpio, capa.id);
  const atributos = ATRIBUTOS_IMPUESTOS.map(
    (nombre) => `${nombre}="${valores[nombre]}"`,
  ).join(' ');

  return prefijado.replace(/<svg\b/, `<svg ${atributos}`);
}

function embeberRaster(capa: CapaImagen, pieza: PiezaEnMemoria): string {
  const mime = MIME_POR_EXTENSION[pieza.extension.toLowerCase()] ?? 'image/png';
  const datos = pieza.contenido.toString('base64');
  return [
    `<image x="${capa.x}" y="${capa.y}" width="${capa.w}" height="${capa.h}"`,
    `preserveAspectRatio="${preserveAspectRatio(capa.ajuste)}"`,
    `href="data:${mime};base64,${datos}"/>`,
  ].join(' ');
}

// Los colores entran a un atributo XML, así que se escapan como cualquier
// otro texto. Hoy los datos migrados son hex (`#ff0000`) y nunca podrían
// romper nada; desde la fase 2 los escribe un formulario de admin, y una
// comilla doble en un color no rompe ESE elemento: cierra el atributo, deja
// el documento mal formado y resvg RECHAZA LA PLANCHA ENTERA — o sea, todos
// los medios que compartan esa pila. `escaparXml` ya se aplicaba al nombre
// de familia y al texto; los colores se habían quedado afuera.
function construirForma(capa: CapaForma, defs: string[]): string {
  const radio = capa.radio ? ` rx="${capa.radio}"` : '';
  let fill: string;
  let opacidad = '';

  if (capa.relleno.modo === 'solido') {
    fill = escaparXml(capa.relleno.color);
    if (capa.relleno.alfa !== undefined) {
      opacidad = ` fill-opacity="${capa.relleno.alfa}"`;
    }
  } else {
    // `capa.id` viene de un documento guardado (editor/migración), no de un
    // literal del código — el DTO restringe el juego de caracteres a
    // `[A-Za-z0-9_-]+` (Task 8, Step 2), pero eso protege lo que se escriba
    // de acá en más, no un documento ya guardado en Mongo. Se escapa igual
    // que cualquier otro valor que entre a un atributo XML: un id con `"`
    // rompería el atributo `id=` y resvg rechazaría la plancha ENTERA, no
    // solo esta capa.
    const gradId = escaparXml(`${capa.id}__grad`);
    const stops = capa.relleno.stops
      .map((stop) => {
        const alfa =
          stop.alfa === undefined ? '' : ` stop-opacity="${stop.alfa}"`;
        return `<stop offset="${stop.offset}" stop-color="${escaparXml(stop.color)}"${alfa}/>`;
      })
      .join('');
    // objectBoundingBox + rotate alrededor del centro (0.5 0.5): el ángulo
    // queda independiente del tamaño de la caja, que es lo que espera quien
    // dibuja en el editor.
    defs.push(
      `<linearGradient id="${gradId}" gradientTransform="rotate(${capa.relleno.angulo} 0.5 0.5)">${stops}</linearGradient>`,
    );
    fill = `url(#${gradId})`;
  }

  return `<rect x="${capa.x}" y="${capa.y}" width="${capa.w}" height="${capa.h}"${radio} fill="${fill}"${opacidad}/>`;
}

// Ruling B (pre-flight): resvg matchea fuentes por el NOMBRE DE FAMILIA
// declarado dentro del propio .ttf (name table), nunca por la ruta del
// archivo. El brief original emitía `font-family="<ruta>"`, que resvg no
// puede resolver — el texto sale con la fuente por defecto del contenedor
// (o sin glifos), en silencio, sin ningún error que lo delate. `familias`
// resuelve la ruta declarada en la capa al nombre real; si falta, se
// rechaza acá mismo en vez de dejar pasar un render silenciosamente roto.
function construirTextoFijo(
  capa: CapaTextoFijo,
  familias: Map<string, string>,
): string {
  const familia = familias.get(capa.fuente);
  if (familia === undefined) {
    throw new Error(
      `Falta el nombre de familia de la fuente "${capa.fuente}" para la capa de texto fijo "${capa.nombre}".`,
    );
  }

  const x = capa.align === 'centro' ? capa.x + capa.w / 2 : capa.x;
  const anchor = capa.align === 'centro' ? 'middle' : 'start';
  // dominant-baseline no es confiable entre rasterizadores: se ancla la
  // línea de base al pie de la caja declarada, que es como se calibra a ojo
  // en el editor.
  const y = capa.y + capa.h;
  return [
    `<text x="${x}" y="${y}" font-family="${escaparXml(familia)}"`,
    `font-size="${capa.tamano}" fill="${escaparXml(capa.color)}" text-anchor="${anchor}">`,
    escaparXml(capa.texto),
    '</text>',
  ].join(' ');
}

function construirFiltro(id: string, efectos: Efectos): string {
  const partes: string[] = [];
  if (efectos.desenfoque !== undefined) {
    partes.push(`<feGaussianBlur stdDeviation="${efectos.desenfoque}"/>`);
  }
  if (efectos.sombra) {
    const s = efectos.sombra;
    partes.push(
      `<feDropShadow dx="${s.dx}" dy="${s.dy}" stdDeviation="${s.desenfoque}" flood-color="${escaparXml(s.color)}" flood-opacity="${s.alfa}"/>`,
    );
  }
  // Sin x/y/width/height explícitos el filtro recorta al 110% de la caja y
  // una sombra grande sale mutilada.
  return `<filter id="${id}" x="-25%" y="-25%" width="150%" height="150%">${partes.join('')}</filter>`;
}

export function construirPlanchaSvg(opts: ConstruirPlanchaOptions): PlanchaSvg {
  const defs: string[] = [];
  const cuerpo: string[] = [];
  const fuentes: string[] = [];

  for (const capa of opts.capas) {
    let contenido: string;

    if (capa.tipo === 'imagen') {
      const pieza = opts.piezas.get(capa.archivo);
      if (!pieza) {
        throw new Error(
          `Falta la pieza "${capa.archivo}" de la capa "${capa.nombre}".`,
        );
      }
      contenido =
        pieza.extension.toLowerCase() === '.svg'
          ? embeberSvgAnidado(capa, pieza.contenido.toString('utf-8'))
          : embeberRaster(capa, pieza);
    } else if (capa.tipo === 'forma') {
      contenido = construirForma(capa, defs);
    } else {
      fuentes.push(capa.fuente);
      contenido = construirTextoFijo(capa, opts.familias);
    }

    const atributosGrupo: string[] = [];
    if (capa.opacidad !== undefined) {
      atributosGrupo.push(`opacity="${capa.opacidad}"`);
    }
    if (capa.rotacion) {
      const cx = capa.x + capa.w / 2;
      const cy = capa.y + capa.h / 2;
      atributosGrupo.push(`transform="rotate(${capa.rotacion} ${cx} ${cy})"`);
    }
    if (capa.efectos) {
      // Mismo motivo que gradId más arriba: capa.id interpola sin parser en
      // el id del <filter> y en la referencia url(#…) que lo activa.
      const filtroId = escaparXml(`${capa.id}__fx`);
      defs.push(construirFiltro(filtroId, capa.efectos));
      atributosGrupo.push(`filter="url(#${filtroId})"`);
    }

    cuerpo.push(
      `<g ${atributosGrupo.join(' ')}>${contenido}</g>`.replace('<g >', '<g>'),
    );
  }

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"`,
    ` width="${opts.canonicalWidth}" height="${opts.canonicalHeight}"`,
    ` viewBox="0 0 ${opts.canonicalWidth} ${opts.canonicalHeight}">`,
    defs.length > 0 ? `<defs>${defs.join('')}</defs>` : '',
    cuerpo.join(''),
    '</svg>',
  ].join('');

  return { svg, fuentes };
}
