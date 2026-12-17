import { readFileSync } from 'fs';
import { join } from 'path';
import { esImagenGenerica, extraerArticulo, ExtraccionError } from './articulo-extractor';

const fixture = (nombre: string) =>
  readFileSync(join(__dirname, 'test-fixtures', nombre), 'utf-8');

describe('extraerArticulo', () => {
  it.each([
    ['articulo-eldeber.html', 'https://eldeber.com.bo/nota'],
    ['articulo-abi.html', 'https://abi.bo/nota'],
    ['articulo-lostiempos.html', 'https://www.lostiempos.com/nota'],
  ])('extrae titulo, cuerpo con párrafos e imagen de %s', (archivo, url) => {
    const articulo = extraerArticulo(fixture(archivo), url);
    expect(articulo.titulo.length).toBeGreaterThan(10);
    expect(articulo.cuerpo.length).toBeGreaterThanOrEqual(300);
    expect(articulo.cuerpo).toContain('\n\n'); // párrafos separados
    expect(articulo.imagenUrl).toMatch(/^https?:\/\//);
  });

  it('lanza ExtraccionError si no hay og:image (sin imagen no se publica)', () => {
    const html = `<html><head><title>t</title></head><body><article>${'<p>texto largo de relleno para el cuerpo.</p>'.repeat(30)}</article></body></html>`;
    expect(() => extraerArticulo(html, 'https://x.bo/nota')).toThrow(ExtraccionError);
  });

  it('lanza ExtraccionError si el cuerpo es demasiado corto', () => {
    const html = `<html><head><meta property="og:image" content="https://x.bo/f.jpg"><title>t</title></head>
      <body><p>muy corto</p></body></html>`;
    expect(() => extraerArticulo(html, 'https://x.bo/nota')).toThrow(ExtraccionError);
  });

  it('lanza ExtraccionError si no hay título (sin <title> ni og:title)', () => {
    // Sin <title> ni og:title, pero con og:image y cuerpo largo de sobra
    // (>300 chars) para no confundirse con el camino de "cuerpo corto".
    // Readability, sin <title>, devuelve title: '' — no lo infiere de otro
    // lado (verificado corriendo Readability real contra este HTML antes
    // de escribir el test).
    const html = `<html><head><meta property="og:image" content="https://x.bo/f.jpg"></head>
      <body><article>${'<p>texto largo de relleno para el cuerpo del articulo de prueba sin titulo alguno definido en ningun lado del documento html.</p>'.repeat(5)}</article></body></html>`;
    expect(() => extraerArticulo(html, 'https://x.bo/nota')).toThrow(ExtraccionError);
  });

  // Caso real de producción: Correo del Sur devuelve este og:image en toda
  // nota sin foto propia. Entró en 11 noticias y terminó como imagen destacada
  // de 28 posts reales, repetida en 11 de los 13 sitios de la red.
  it('rechaza el og:image por defecto del sitio', () => {
    const html = `<html><head>
      <meta property="og:image" content="https://correodelsur.com/img/bg_default_content.jpg">
      <title>t</title></head>
      <body><article>${'<p>texto largo de relleno para el cuerpo.</p>'.repeat(30)}</article></body></html>`;
    expect(() => extraerArticulo(html, 'https://correodelsur.com/n/1')).toThrow(/imagen por defecto/);
  });
});

describe('esImagenGenerica', () => {
  it.each([
    'https://correodelsur.com/img/bg_default_content.jpg',
    'https://x.bo/assets/placeholder.png',
    'https://x.bo/img/no-image.jpg',
    'https://x.bo/logo.png',
    // Tarjeta generada por Unitel para notas sin foto propia: la URL no dice
    // "default" ni nada — el path getogimage ES el generador del placeholder.
    // Bug real 2026-07-30: entró en 26 noticias y 51 posts reales.
    'https://estaticos.unitel.bo/news-portlet/getogimage/bb6f5fbc-33bb-45e0-a87b-e51d4c3701bd.jpg',
  ])('detecta %s', (url) => expect(esImagenGenerica(url)).toBe(true));

  // Conservador a propósito: ante la duda se publica. Un falso positivo tira
  // una noticia real a la basura; un falso negativo solo repite una foto.
  it.each([
    'https://pxcdn.eldeber.com.bo/eldeber/072026/1783180042566.jpeg',
    'https://x.bo/2026/07/incendio-parque-industrial.jpg',
    'https://x.bo/fotos/default-lo-que-sea.jpg',
  ])('deja pasar %s', (url) => expect(esImagenGenerica(url)).toBe(false));
});
