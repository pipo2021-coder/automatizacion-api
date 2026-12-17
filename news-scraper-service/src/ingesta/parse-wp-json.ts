import { ItemListado } from './listado.types';

export function parseWpJson(posts: unknown): ItemListado[] {
  if (!Array.isArray(posts)) return [];
  return posts
    .filter((p: any) => typeof p?.link === 'string')
    .map((p: any) => {
      const fecha = p.date ? new Date(p.date) : undefined;
      return {
        url: p.link,
        titulo: typeof p.title?.rendered === 'string' ? p.title.rendered : undefined,
        fecha: fecha && !isNaN(fecha.getTime()) ? fecha : undefined,
      };
    });
}
