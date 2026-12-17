import { readFileSync } from 'fs';
import { join } from 'path';
import { parseHtmlPortada } from './parse-html-portada';

const fixture = (nombre: string) =>
  readFileSync(join(__dirname, 'test-fixtures', nombre), 'utf-8');

describe('parseHtmlPortada', () => {
  it('Correo del Sur: encuentra URLs absolutas embebidas con patrón /AAAAMMDD/', () => {
    const items = parseHtmlPortada(fixture('correodelsur-portada.html'), 'https://correodelsur.com');
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(item.url).toMatch(/^https:\/\/correodelsur\.com\/.+\/\d{8}\//);
    }
  });

  it('Los Tiempos: encuentra hrefs relativos y los absolutiza', () => {
    const items = parseHtmlPortada(fixture('lostiempos-portada.html'), 'https://www.lostiempos.com');
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(item.url).toMatch(/^https:\/\/www\.lostiempos\.com\/.+\/\d{8}\//);
    }
  });

  it('descarta hosts ajenos y deduplica', () => {
    const html = `<a href="https://otrositio.bo/x/20260101/nota">x</a>
      <a href='/seccion/20260101/mi-nota'>a</a>
      <a href="/seccion/20260101/mi-nota">b</a>`;
    const items = parseHtmlPortada(html, 'https://medio.bo');
    expect(items).toEqual([
      { url: 'https://medio.bo/seccion/20260101/mi-nota', fecha: new Date('2026-01-02T04:00:00.000Z') },
    ]);
  });

  it('canonicaliza query y hash, y deduplica variantes de la misma nota', () => {
    const html = `<a href="/seccion/20260101/mi-nota?utm_source=facebook&utm_medium=social">a</a>
      <a href="/seccion/20260101/mi-nota#comentarios">b</a>
      <a href="/seccion/20260101/mi-nota">c</a>`;
    const items = parseHtmlPortada(html, 'https://medio.bo');
    expect(items).toEqual([
      { url: 'https://medio.bo/seccion/20260101/mi-nota', fecha: new Date('2026-01-02T04:00:00.000Z') },
    ]);
  });

  // El path solo da el día; se devuelve el final del día boliviano (UTC-4)
  // como cota superior, para que la ventana de recencia de la ingesta pueda
  // descartar lo viejo sin bajar el artículo y sin cortar de más una nota
  // publicada a la noche.
  it('devuelve el fin del día boliviano como cota superior de la fecha del path', () => {
    const items = parseHtmlPortada('<a href="/n/20260729/x">a</a>', 'https://medio.bo');
    expect(items[0].fecha).toEqual(new Date('2026-07-30T04:00:00.000Z'));
  });

  it('ignora una URL sin segmento de fecha en el path', () => {
    const items = parseHtmlPortada('<a href="/seccion/politica">a</a>', 'https://medio.bo');
    expect(items).toEqual([]);
  });

  // El Potosí (única fuente viable del departamento de Potosí, sondeada el
  // 2026-07-30) pega la fecha al slug con guion bajo en vez de encerrarla
  // entre barras. Exigir barra lo dejaba afuera.
  it('acepta la fecha pegada al slug con guion bajo (El Potosí)', () => {
    const items = parseHtmlPortada(
      '<a href="/local/20260729_impulsan-estudio-del-cerro-rico.html">a</a>',
      'https://elpotosi.net',
    );
    expect(items).toEqual([
      {
        url: 'https://elpotosi.net/local/20260729_impulsan-estudio-del-cerro-rico.html',
        fecha: new Date('2026-07-30T04:00:00.000Z'),
      },
    ]);
  });

  it('no confunde un número de 8 cifras que no es fecha seguido de letra', () => {
    // sin separador después de las 8 cifras no hay match: /nota12345678xyz
    const items = parseHtmlPortada('<a href="/nota/12345678xyz">a</a>', 'https://medio.bo');
    expect(items).toEqual([]);
  });
});
