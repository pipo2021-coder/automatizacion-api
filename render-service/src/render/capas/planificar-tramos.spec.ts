import { Capa } from './capa.types';
import { planificarTramos } from './planificar-tramos';

function grafica(id: string, visible = true): Capa {
  return {
    id,
    nombre: id,
    visible,
    bloqueada: false,
    x: 0,
    y: 0,
    w: 1080,
    h: 1920,
    tipo: 'imagen',
    archivo: `./assets/${id}.svg`,
    ajuste: 'contener',
  };
}

const contenido: Capa = {
  id: 'video',
  nombre: 'Video',
  visible: true,
  bloqueada: false,
  x: 0,
  y: 0,
  w: 1080,
  h: 1920,
  tipo: 'contenido',
  ajuste: 'contener',
};

const titulo: Capa = {
  id: 'titulo',
  nombre: 'Título',
  visible: true,
  bloqueada: false,
  x: 60,
  y: 1400,
  w: 960,
  h: 130,
  tipo: 'titulo',
  fuente: './f.ttf',
  tamano: 52,
  color: 'white',
  anchor: 'abajo',
  align: 'izquierda',
};

describe('planificarTramos', () => {
  it('funde las gráficas contiguas en una sola plancha', () => {
    const tramos = planificarTramos([
      contenido,
      grafica('fondo'),
      grafica('logo'),
      grafica('credito'),
      titulo,
    ], { esImagen: false });

    expect(tramos.map((t) => t.tipo)).toEqual([
      'contenido',
      'plancha',
      'texto',
    ]);
    expect(tramos[1]).toEqual({
      tipo: 'plancha',
      capas: [grafica('fondo'), grafica('logo'), grafica('credito')],
    });
  });

  it('una gráfica por encima del texto abre una segunda plancha', () => {
    const tramos = planificarTramos([
      contenido,
      grafica('fondo'),
      titulo,
      grafica('marco'),
    ], { esImagen: false });

    expect(tramos.map((t) => t.tipo)).toEqual([
      'contenido',
      'plancha',
      'texto',
      'plancha',
    ]);
  });

  it('una gráfica debajo del contenido va en su propia plancha', () => {
    const tramos = planificarTramos([grafica('fondo'), contenido, titulo], { esImagen: false });

    expect(tramos.map((t) => t.tipo)).toEqual([
      'plancha',
      'contenido',
      'texto',
    ]);
  });

  it('saltea las capas invisibles sin cortar la plancha', () => {
    const tramos = planificarTramos([
      contenido,
      grafica('fondo'),
      grafica('oculta', false),
      grafica('logo'),
      titulo,
    ], { esImagen: false });

    expect(tramos).toHaveLength(3);
    expect(tramos[1]).toEqual({
      tipo: 'plancha',
      capas: [grafica('fondo'), grafica('logo')],
    });
  });

  it('cada capa de texto es su propio tramo, en orden', () => {
    const bajada: Capa = { ...titulo, id: 'bajada', tipo: 'bajada' };
    const chip: Capa = { ...titulo, id: 'chip', tipo: 'chip' };
    const tramos = planificarTramos([contenido, titulo, bajada, chip], { esImagen: false });

    expect(tramos.map((t) => t.tipo)).toEqual([
      'contenido',
      'texto',
      'texto',
      'texto',
    ]);
  });

  it('una pila sin gráficas no produce ninguna plancha', () => {
    const tramos = planificarTramos([contenido, titulo], { esImagen: false });
    expect(tramos.some((t) => t.tipo === 'plancha')).toBe(false);
  });

  describe('capas animadas', () => {
    const animada = (capa: Capa): Capa =>
      ({
        ...capa,
        animacion: { entrada: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 300 } },
      }) as Capa;

    it('una capa gráfica animada sale como tramo propio y parte la plancha', () => {
      const tramos = planificarTramos(
        [grafica('fondo'), animada(grafica('logo')), grafica('adorno'), contenido],
        { esImagen: false },
      );

      expect(tramos.map((t) => t.tipo)).toEqual([
        'plancha',
        'animada',
        'plancha',
        'contenido',
      ]);
    });

    // Una imagen fija no tiene linea de tiempo (spec §3.5): la capa vuelve a
    // fundirse con sus vecinas y la foto sigue costando los mismos overlays.
    it('en un render de imagen se funde con sus vecinas', () => {
      const tramos = planificarTramos(
        [grafica('fondo'), animada(grafica('logo')), grafica('adorno'), contenido],
        { esImagen: true },
      );

      expect(tramos.map((t) => t.tipo)).toEqual(['plancha', 'contenido']);
      expect((tramos[0] as { capas: unknown[] }).capas).toHaveLength(3);
    });

    it('una capa de texto animada sigue siendo un tramo de texto', () => {
      const tramos = planificarTramos([contenido, animada(titulo)], { esImagen: false });

      expect(tramos.map((t) => t.tipo)).toEqual(['contenido', 'texto']);
    });

    it('una capa animada invisible no corta nada', () => {
      const tramos = planificarTramos(
        [grafica('fondo'), { ...animada(grafica('logo')), visible: false }, grafica('adorno'), contenido],
        { esImagen: false },
      );

      expect(tramos.map((t) => t.tipo)).toEqual(['plancha', 'contenido']);
    });
  });
});
