import { XMLParser } from 'fast-xml-parser';
import { ItemListado } from './listado.types';

const parser = new XMLParser({ ignoreAttributes: false });

function aFecha(valor: unknown): Date | undefined {
  if (typeof valor !== 'string' && typeof valor !== 'number') return undefined;
  const fecha = new Date(valor);
  return isNaN(fecha.getTime()) ? undefined : fecha;
}

function aArray<T>(valor: T | T[] | undefined): T[] {
  if (valor === undefined) return [];
  return Array.isArray(valor) ? valor : [valor];
}

export function parseSitemapNews(xml: string): ItemListado[] {
  let doc: any;
  try {
    doc = parser.parse(xml);
  } catch {
    return [];
  }
  const urls = aArray(doc?.urlset?.url);
  return urls
    .filter((u: any) => typeof u?.loc === 'string' || typeof u?.loc === 'number')
    .map((u: any) => {
      const news = u['news:news'];
      const tituloCrudo = news?.['news:title'];
      return {
        url: String(u.loc),
        titulo: tituloCrudo != null ? String(tituloCrudo) : undefined,
        fecha: aFecha(news?.['news:publication_date'] ?? u.lastmod),
      };
    });
}
