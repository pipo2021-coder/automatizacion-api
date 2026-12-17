import { detectarPlataforma } from './plataforma.util';

describe('detectarPlataforma', () => {
  it.each([
    ['https://www.tiktok.com/@user/video/123', 'tiktok'],
    ['https://vm.tiktok.com/ZM123/', 'tiktok'],
    ['https://www.facebook.com/watch/?v=123', 'facebook'],
    ['https://fb.watch/abc/', 'facebook'],
    ['https://www.instagram.com/reel/abc/', 'instagram'],
    ['https://instagr.am/p/abc/', 'instagram'],
  ])('detecta %s como %s', (url, esperado) => {
    expect(detectarPlataforma(url)).toBe(esperado);
  });

  it('devuelve null para un dominio no soportado', () => {
    expect(detectarPlataforma('https://youtube.com/watch?v=123')).toBeNull();
  });

  it('devuelve null para una URL inválida', () => {
    expect(detectarPlataforma('no-es-una-url')).toBeNull();
  });
});
