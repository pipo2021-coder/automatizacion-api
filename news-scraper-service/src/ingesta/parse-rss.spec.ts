import { readFileSync } from 'fs';
import { join } from 'path';
import { parseRss } from './parse-rss';

const fixture = (nombre: string) =>
  readFileSync(join(__dirname, 'test-fixtures', nombre), 'utf-8');

describe('parseRss', () => {
  it.each(['opinion-rss.xml', 'erbol-rss.xml'])('extrae items del RSS real %s', (archivo) => {
    const items = parseRss(fixture(archivo));
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(item.url).toMatch(/^https?:\/\//);
    }
  });

  it('devuelve [] ante contenido que no es RSS', () => {
    expect(parseRss('<urlset></urlset>')).toEqual([]);
  });

  it('devuelve [] ante markup genuinamente malformado (parser tira excepción)', () => {
    expect(parseRss('not xml at all &&& <<<')).toEqual([]);
  });
});
