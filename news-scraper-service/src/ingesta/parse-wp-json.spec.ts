import { readFileSync } from 'fs';
import { join } from 'path';
import { parseWpJson } from './parse-wp-json';

describe('parseWpJson', () => {
  it('extrae link/titulo/fecha del JSON real de ABI', () => {
    const posts = JSON.parse(
      readFileSync(join(__dirname, 'test-fixtures', 'abi-wp-json.json'), 'utf-8'),
    );
    const items = parseWpJson(posts);
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(item.url).toMatch(/^https?:\/\//);
    }
  });

  it('devuelve [] si la respuesta no es un array (p.ej. objeto de error de WP)', () => {
    expect(parseWpJson({ code: 'rest_forbidden' })).toEqual([]);
  });
});
