import { FUENTES_SEED } from './fuentes-seed.data';

describe('FUENTES_SEED', () => {
  it('trae las 22 fuentes (16 nacionales/del eje + 6 departamentales)', () => {
    expect(FUENTES_SEED).toHaveLength(22);
  });

  // El motivo de sumarlas: sin fuentes de esos departamentos, las páginas de la
  // red que están ahí publican 100% contenido nacional (medido el 2026-07-29:
  // 0 noticias de Oruro, Pando y Beni sobre 177 clasificadas).
  it('cubre los departamentos que no tenían ninguna fuente', () => {
    for (const nombre of ['La Patria', 'Sol de Pando', 'El Periódico', 'El Andaluz', 'El Potosí']) {
      expect(FUENTES_SEED.find((f) => f.nombre === nombre)?.activa).toBe(true);
    }
  });

  it('El Potosí apunta a /local/, no a la portada (que se arma por JS)', () => {
    const elPotosi = FUENTES_SEED.find((f) => f.nombre === 'El Potosí');
    expect(elPotosi?.estrategia).toBe('html');
    expect(elPotosi?.url_listado).toBe('https://elpotosi.net/local/');
  });

  it('La Razón nace desactivada (Cloudflare)', () => {
    const laRazon = FUENTES_SEED.find((f) => f.nombre === 'La Razón');
    expect(laRazon?.activa).toBe(false);
  });

  it('Erbol nace desactivada (feed muerto, verificado en el E2E de la Task 14)', () => {
    const erbol = FUENTES_SEED.find((f) => f.nombre === 'Erbol');
    expect(erbol?.activa).toBe(false);
  });

  it('El Sajama nace desactivada (RSS sano pero artículos sin og:image)', () => {
    expect(FUENTES_SEED.find((f) => f.nombre === 'El Sajama')?.activa).toBe(false);
  });

  it('solo La Razón, Erbol y El Sajama nacen desactivadas', () => {
    const inactivas = FUENTES_SEED.filter((f) => !f.activa).map((f) => f.nombre);
    expect(inactivas.sort()).toEqual(['El Sajama', 'Erbol', 'La Razón']);
    expect(FUENTES_SEED.filter((f) => f.activa)).toHaveLength(19);
  });

  it('Diez es deportes: categoría fija; el resto sin categoría propia', () => {
    const diez = FUENTES_SEED.find((f) => f.nombre === 'Diez');
    expect(diez?.categoria_slug).toBe('deportes');
    expect(diez?.estrategia).toBe('sitemap-news');
    const conCategoria = FUENTES_SEED.filter((f) => f.categoria_slug !== undefined);
    expect(conCategoria).toHaveLength(1);
  });

  it('cada fuente tiene estrategia válida y url_listado absoluta', () => {
    for (const f of FUENTES_SEED) {
      expect(['sitemap-news', 'rss', 'wp-json', 'html']).toContain(f.estrategia);
      expect(f.url_listado).toMatch(/^https:\/\//);
      expect(f.url_base).toMatch(/^https:\/\//);
    }
  });

  it('no hay nombres ni URLs repetidas', () => {
    expect(new Set(FUENTES_SEED.map((f) => f.nombre)).size).toBe(22);
    expect(new Set(FUENTES_SEED.map((f) => f.url_listado)).size).toBe(22);
  });
});
