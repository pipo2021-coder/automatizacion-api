import { EstrategiaFuente } from './fuente.schema';

export interface FuenteSeed {
  nombre: string;
  url_base: string;
  estrategia: EstrategiaFuente;
  url_listado: string;
  activa: boolean;
  // Categoría WP fija para todo lo que venga de esta fuente (ver fuente.schema.ts).
  categoria_slug?: string;
  // Región del medio (ver fuente.schema.ts) — solo medios con anclaje
  // territorial claro; los de alcance nacional (ABI, Red Uno, Unitel…) van sin.
  region?: string;
}

export const FUENTES_SEED: FuenteSeed[] = [
  { nombre: 'El Deber', url_base: 'https://eldeber.com.bo', estrategia: 'sitemap-news', url_listado: 'https://eldeber.com.bo/sitemap-news.xml', activa: true, region: 'Santa Cruz' },
  { nombre: 'Los Tiempos', url_base: 'https://www.lostiempos.com', estrategia: 'html', url_listado: 'https://www.lostiempos.com', activa: true, region: 'Cochabamba' },
  // Cloudflare devuelve challenge a los fetch simples — queda para una fase con headless.
  { nombre: 'La Razón', url_base: 'https://www.la-razon.com', estrategia: 'html', url_listado: 'https://www.la-razon.com', activa: false },
  { nombre: 'Visión 360', url_base: 'https://www.vision360.bo', estrategia: 'sitemap-news', url_listado: 'https://www.vision360.bo/sitemap-news.xml', activa: true },
  { nombre: 'Correo del Sur', url_base: 'https://correodelsur.com', estrategia: 'html', url_listado: 'https://correodelsur.com', activa: true, region: 'Chuquisaca' },
  { nombre: 'El País', url_base: 'https://elpais.bo', estrategia: 'sitemap-news', url_listado: 'https://elpais.bo/sitemap-google-news.xml', activa: true, region: 'Tarija' },
  { nombre: 'Opinión', url_base: 'https://www.opinion.com.bo', estrategia: 'rss', url_listado: 'https://www.opinion.com.bo/rss/', activa: true, region: 'Cochabamba' },
  { nombre: 'El Día', url_base: 'https://www.eldia.com.bo', estrategia: 'sitemap-news', url_listado: 'https://www.eldia.com.bo/news-sitemap.xml', activa: true, region: 'Santa Cruz' },
  { nombre: 'ANF', url_base: 'https://www.noticiasfides.com', estrategia: 'sitemap-news', url_listado: 'https://www.noticiasfides.com/news-sitemap.xml', activa: true },
  // Verificado en el E2E de la Task 14 (2026-07-28): el feed devuelve solo 4
  // items reales, todos contenido viejo (2019-2021, URLs tipo
  // /content/blanco-1) — 3 sin og:image (se descartan por la misma regla
  // que cualquier artículo sin imagen destacada) y 1 con 500 al pedir el
  // artículo. No es un bug del parser (parse-rss.ts extrae bien lo que hay),
  // el feed en sí está muerto/no se actualiza. Queda inactiva hasta que el
  // medio arregle su RSS — ver Automatizacion/CLAUDE.md sección Módulo D.
  { nombre: 'Erbol', url_base: 'https://erbol.com.bo', estrategia: 'rss', url_listado: 'https://erbol.com.bo/rss.xml', activa: false },
  { nombre: 'Brújula Digital', url_base: 'https://brujuladigital.net', estrategia: 'sitemap-news', url_listado: 'https://brujuladigital.net/news-sitemap.xml', activa: true },
  { nombre: 'ABI', url_base: 'https://abi.bo', estrategia: 'wp-json', url_listado: 'https://abi.bo/wp-json/wp/v2/posts?per_page=20&_fields=link,title,date', activa: true },
  { nombre: 'Unitel', url_base: 'https://unitel.bo', estrategia: 'sitemap-news', url_listado: 'https://unitel.bo/sitemapforgoogle.xml', activa: true },
  { nombre: 'Red Uno', url_base: 'https://www.reduno.com.bo', estrategia: 'sitemap-news', url_listado: 'https://www.reduno.com.bo/sitemap-news.xml', activa: true },
  { nombre: 'Bolivisión', url_base: 'https://redbolivision.tv.bo', estrategia: 'sitemap-news', url_listado: 'https://redbolivision.tv.bo/news-sitemap.xml', activa: true },
  // Marca deportiva de El Deber (misma plataforma, mismo sitemap de Google
  // News). 100% deportes → categoría fija 'deportes' (sondeada 2026-07-29:
  // sitemap-news OK, artículos con og:image).
  { nombre: 'Diez', url_base: 'https://diez.bo', estrategia: 'sitemap-news', url_listado: 'https://diez.bo/sitemap-news.xml', activa: true, categoria_slug: 'deportes' },

  // --- Fuentes departamentales (sondeadas el 2026-07-30) ---
  // Las 16 fuentes de arriba son nacionales o del eje, y eso dejaba a varias
  // páginas de la red sin NADA local: medido el 2026-07-29, de 177 noticias
  // clasificadas ninguna era de Oruro, Pando ni Beni, así que Pulso Orureño,
  // Minería 4.0 Oruro y Amazonas News publicaban 100% contenido nacional.
  { nombre: 'La Patria', url_base: 'https://lapatria.bo', estrategia: 'wp-json', url_listado: 'https://lapatria.bo/wp-json/wp/v2/posts?per_page=20&_fields=link,title,date', activa: true, region: 'Oruro' },
  { nombre: 'Sol de Pando', url_base: 'https://www.soldepando.com', estrategia: 'wp-json', url_listado: 'https://www.soldepando.com/wp-json/wp/v2/posts?per_page=20&_fields=link,title,date', activa: true, region: 'Pando' },
  { nombre: 'El Periódico', url_base: 'https://elperiodico.com.bo', estrategia: 'wp-json', url_listado: 'https://elperiodico.com.bo/wp-json/wp/v2/posts?per_page=20&_fields=link,title,date', activa: true, region: 'Tarija' },
  { nombre: 'El Andaluz', url_base: 'https://elandaluz.com.bo', estrategia: 'wp-json', url_listado: 'https://elandaluz.com.bo/wp-json/wp/v2/posts?per_page=20&_fields=link,title,date', activa: true, region: 'Tarija' },
  // Único medio viable del departamento de Potosí. La portada se arma por JS
  // (el HTML crudo solo trae assets), pero la sección /local/ sí lista las
  // notas del servidor — y es justo la sección que interesa. Pega la fecha al
  // slug con guion bajo (/local/20260729_titulo.html), por eso
  // PATRON_FECHA_EN_PATH acepta `_` y `-` además de `/`.
  { nombre: 'El Potosí', url_base: 'https://elpotosi.net', estrategia: 'html', url_listado: 'https://elpotosi.net/local/', activa: true, region: 'Potosí' },
  // RSS sano (25 items, al día) pero sus artículos NO traen og:image, así que
  // el extractor los rechaza uno por uno. Mismo tratamiento que Erbol: queda
  // sembrada e inactiva para no re-sondearla, y se activa si el medio suma
  // imagen destacada.
  { nombre: 'El Sajama', url_base: 'https://www.elsajama.com', estrategia: 'rss', url_listado: 'https://www.elsajama.com/rss.xml', activa: false, region: 'Oruro' },

  // Sondeados y NO sembrados (2026-07-30), para no volver a probarlos:
  // - Punto Final Oruro (puntofinalorurobolivia.com): el dominio no resuelve.
  // - Tarija 200 (tarija200.com): portada y secciones se arman por JS, no hay
  //   sitemap, /feed y /wp-json dan 404. Necesitaría headless.
  // - La Palabra del Beni: la URL disponible es su ficha en notibol.com
  //   (agregador), no un sitio propio con listado.
  // - Diario Contacto (Beni): publica en issuu.com, son PDFs, no artículos web.
  // => BENI SIGUE SIN NINGUNA FUENTE. Pulso del Beni (página de la red) va a
  //    seguir publicando solo contenido nacional hasta que aparezca un medio
  //    beniano con listado accesible.
];
