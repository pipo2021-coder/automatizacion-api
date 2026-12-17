import { readFileSync } from 'fs';
import { join } from 'path';
import { parseSitemapNews } from './parse-sitemap-news';

const fixture = (nombre: string) =>
  readFileSync(join(__dirname, 'test-fixtures', nombre), 'utf-8');

describe('parseSitemapNews', () => {
  it('extrae url, titulo y fecha del sitemap real de El Deber', () => {
    const items = parseSitemapNews(fixture('eldeber-sitemap-news.xml'));
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(item.url).toMatch(/^https?:\/\//);
    }
    // El sitemap de news trae news:title — al menos la mayoría deben tenerlo
    expect(items.filter((i) => i.titulo).length).toBeGreaterThan(0);
    expect(items.filter((i) => i.fecha instanceof Date && !isNaN(i.fecha.getTime())).length).toBeGreaterThan(0);
  });

  it('devuelve [] ante XML sin urlset', () => {
    expect(parseSitemapNews('<html>no soy un sitemap</html>')).toEqual([]);
  });

  it('devuelve [] ante markup genuinamente malformado (parser tira excepción)', () => {
    expect(parseSitemapNews('not xml at all &&& <<<')).toEqual([]);
  });

  it('tolera un urlset con una sola url (objeto, no array)', () => {
    const xml = `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://ejemplo.bo/nota-1</loc></url></urlset>`;
    expect(parseSitemapNews(xml)).toEqual([{ url: 'https://ejemplo.bo/nota-1', titulo: undefined, fecha: undefined }]);
  });
});
