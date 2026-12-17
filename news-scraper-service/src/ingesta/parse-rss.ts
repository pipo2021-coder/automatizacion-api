import { XMLParser } from 'fast-xml-parser';
import { ItemListado } from './listado.types';

const parser = new XMLParser({ ignoreAttributes: false });

export function parseRss(xml: string): ItemListado[] {
  let doc: any;
  try {
    doc = parser.parse(xml);
  } catch {
    return [];
  }
  const items = doc?.rss?.channel?.item;
  const lista = items === undefined ? [] : Array.isArray(items) ? items : [items];
  return lista
    .filter((i: any) => typeof i?.link === 'string')
    .map((i: any) => {
      const fecha = i.pubDate ? new Date(i.pubDate) : undefined;
      return {
        url: i.link.trim(),
        titulo: i.title != null ? String(i.title) : undefined,
        fecha: fecha && !isNaN(fecha.getTime()) ? fecha : undefined,
      };
    });
}
