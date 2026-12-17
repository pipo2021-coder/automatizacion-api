import { JSDOM } from 'jsdom';
import { Readability } from '@mozilla/readability';

export interface ArticuloExtraido {
  titulo: string;
  cuerpo: string;
  imagenUrl: string;
  fecha?: Date;
}

export class ExtraccionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExtraccionError';
  }
}

const MIN_CUERPO_CHARS = 300;

// Convierte el HTML que devuelve Readability a texto plano con párrafos
// separados por doble salto de línea — el formato que armarContenido()
// del Módulo C vuelve a convertir en <p> al publicar en WordPress.
function htmlAParrafos(htmlContenido: string): string {
  const dom = new JSDOM(htmlContenido);
  const parrafos = Array.from(dom.window.document.querySelectorAll('p'))
    .map((p) => p.textContent?.replace(/\s+/g, ' ').trim() ?? '')
    .filter((texto) => texto.length > 0);
  return parrafos.join('\n\n');
}

// Muchos medios devuelven un og:image por defecto (logo o fondo del sitio)
// cuando la nota no tiene foto propia. Visto en producción el 2026-07-29:
// correodelsur.com/img/bg_default_content.jpg entró en 11 noticias y termino
// como imagen destacada de 28 posts reales. Una foto generica repetida en
// varios sitios de la red es peor que no publicar la nota — el criterio ya
// vigente para un articulo sin og:image.
// `getogimage`: el generador de tarjetas de Unitel — produce el card rojo
// "UNITEL.bo" con URL opaca (uuid, sin ninguna palabra genérica) para toda
// nota sin foto propia. Bug real 2026-07-30: 26 noticias, 51 posts reales.
const PATRON_IMAGEN_GENERICA =
  /(^|[\/_-])(bg[_-]?default|default[_-]?(content|image|thumb)|placeholder|no[_-]?image|sin[_-]?imagen|logo|getogimage)([_.\/-]|$)/i;

export function esImagenGenerica(imagenUrl: string): boolean {
  try {
    return PATRON_IMAGEN_GENERICA.test(new URL(imagenUrl).pathname);
  } catch {
    return PATRON_IMAGEN_GENERICA.test(imagenUrl);
  }
}

export function extraerArticulo(html: string, url: string): ArticuloExtraido {
  const dom = new JSDOM(html, { url });
  const doc = dom.window.document;
  const meta = (selector: string): string | undefined =>
    doc.querySelector(`meta[property="${selector}"], meta[name="${selector}"]`)
      ?.getAttribute('content') ?? undefined;

  // Leer los og:* ANTES de Readability — Readability muta el documento.
  const imagenUrl = meta('og:image');
  const ogTitulo = meta('og:title');
  const fechaCruda = meta('article:published_time');

  if (!imagenUrl) {
    throw new ExtraccionError('Artículo sin og:image — sin imagen destacada no se publica');
  }
  if (esImagenGenerica(imagenUrl)) {
    throw new ExtraccionError(
      `og:image es la imagen por defecto del sitio (${imagenUrl}) — sin foto propia no se publica`,
    );
  }

  const resultado = new Readability(doc).parse();
  if (!resultado?.content) {
    throw new ExtraccionError('Readability no pudo aislar el cuerpo del artículo');
  }
  const cuerpo = htmlAParrafos(resultado.content);
  if (cuerpo.length < MIN_CUERPO_CHARS) {
    throw new ExtraccionError(`Cuerpo extraído demasiado corto (${cuerpo.length} caracteres)`);
  }

  const titulo = (ogTitulo ?? resultado.title ?? '').trim();
  if (!titulo) {
    throw new ExtraccionError('Artículo sin título');
  }

  const fecha = fechaCruda ? new Date(fechaCruda) : undefined;
  return {
    titulo,
    cuerpo,
    imagenUrl,
    fecha: fecha && !isNaN(fecha.getTime()) ? fecha : undefined,
  };
}
