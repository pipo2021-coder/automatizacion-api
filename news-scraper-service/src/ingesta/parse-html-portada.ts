import { ItemListado } from './listado.types';

// Una "URL de nota" en los medios bolivianos con portada HTML lleva la fecha
// AAAAMMDD en el path. El separador que sigue varía por medio: Correo del Sur
// y Los Tiempos la ponen entre barras (`/20260729/titulo`), El Potosí la pega
// al slug con guion bajo (`/local/20260729_titulo.html`) — sondeado el
// 2026-07-30. Exigir barra dejaba a El Potosí afuera, que es la única fuente
// viable del departamento de Potosí.
const PATRON_FECHA_EN_PATH = /\/(\d{4})(\d{2})(\d{2})[/_-]/;

// El path solo da granularidad de día, así que se devuelve el instante MÁS
// TARDÍO que esa nota podría tener: el final del día boliviano (UTC-4), o sea
// las 04:00 UTC del día siguiente. La ingesta usa esa cota superior para
// descartar barato lo que es viejo con certeza; el corte fino por hora lo hace
// después, con la fecha real de los meta tags del artículo. Sobreestimar acá
// es lo correcto: como mucho baja un artículo de más, nunca se pierde uno.
function fechaDelPath(pathname: string): Date | undefined {
  const match = PATRON_FECHA_EN_PATH.exec(pathname);
  if (!match) return undefined;
  const [, anio, mes, dia] = match;
  const fecha = new Date(Date.UTC(Number(anio), Number(mes) - 1, Number(dia) + 1, 4, 0, 0));
  return isNaN(fecha.getTime()) ? undefined : fecha;
}

export function parseHtmlPortada(html: string, urlBase: string): ItemListado[] {
  const host = new URL(urlBase).host;
  const candidatas = new Set<string>();

  // 1. hrefs relativos o absolutos. El sondeo original registró a Los
  //    Tiempos usando comillas simples; el fixture real bajado el
  //    2026-07-28 trae comillas dobles (ver task-4-report.md, sección
  //    "Ajuste vs el brief") — se normalizan antes de matchear para
  //    soportar ambos casos sin depender de cuál use cada medio en un
  //    momento dado.
  const normalizado = html.replace(/'/g, '"');
  for (const match of normalizado.matchAll(/href="([^"]+)"/g)) {
    candidatas.add(match[1]);
  }
  // 2. URLs absolutas embebidas en JSON/JS — Correo del Sur no pone sus
  //    notas en <a>, vienen dentro de un island de Astro.
  for (const match of html.matchAll(/https?:\/\/[^"'\s<>\\]+/g)) {
    candidatas.add(match[0]);
  }

  const porUrl = new Map<string, Date | undefined>();
  for (const cruda of candidatas) {
    let url: URL;
    try {
      url = new URL(cruda, urlBase);
    } catch {
      continue;
    }
    if (url.host !== host) continue;
    const fecha = fechaDelPath(url.pathname);
    if (!fecha) continue; // sin segmento de fecha no es una nota
    url.search = ''; // sin query ni hash: canonicaliza para el dedup por URL
    url.hash = '';
    porUrl.set(url.toString(), fecha);
  }
  return [...porUrl].map(([url, fecha]) => ({ url, fecha }));
}
