import {
  ordenarSeparandoPaginas,
  repartirEnVentana,
  VentanaInvalidaError,
} from './repartir-en-ventana';

const AHORA = new Date('2026-09-23T12:00:00Z');
const MIN = 60_000;
const ESP = 20_000;
const en = (minutos: number) => new Date(AHORA.getTime() + minutos * MIN);
const opciones = (random: () => number = () => 0.5) => ({
  ahora: AHORA,
  espaciadoMinMs: ESP,
  random,
});
// `paginas` páginas con `porPagina` destinos cada una (p. ej. Facebook + Instagram).
const destinos = (paginas: number, porPagina = 1) =>
  Array.from({ length: paginas * porPagina }, (_, i) => ({
    id: `d${i}`,
    paginaId: `p${i % paginas}`,
  }));

describe('repartirEnVentana', () => {
  it('un destino con ventana de ancho cero sale exactamente a esa hora', () => {
    const horarios = repartirEnVentana(destinos(1), { inicio: en(10), fin: en(10) }, opciones());
    expect(horarios.get('d0')).toEqual(en(10));
  });

  it('las dos redes de una misma página a una hora exacta: la segunda sale un espaciado después', () => {
    const horarios = repartirEnVentana(destinos(1, 2), { inicio: en(10), fin: en(10) }, opciones());
    const fechas = [...horarios.values()].map((f) => f.getTime()).sort((a, b) => a - b);
    expect(fechas).toEqual([en(10).getTime(), en(10).getTime() + ESP]);
  });

  it('ancho cero con destinos de páginas distintas se rechaza', () => {
    expect(() =>
      repartirEnVentana(destinos(2), { inicio: en(10), fin: en(10) }, opciones()),
    ).toThrow(VentanaInvalidaError);
  });

  it('rechaza un inicio a menos de 2 minutos', () => {
    expect(() =>
      repartirEnVentana(destinos(1), { inicio: en(1), fin: en(30) }, opciones()),
    ).toThrow(/2 minutos/);
  });

  it('rechaza un fin anterior al inicio', () => {
    expect(() =>
      repartirEnVentana(destinos(1), { inicio: en(30), fin: en(10) }, opciones()),
    ).toThrow(VentanaInvalidaError);
  });

  it('rechaza un fin a más de 60 días', () => {
    expect(() =>
      repartirEnVentana(destinos(1), { inicio: en(10), fin: en(60 * 24 * 60 + 1) }, opciones()),
    ).toThrow(/60 días/);
  });

  it('rechaza fechas inválidas', () => {
    expect(() =>
      repartirEnVentana(destinos(1), { inicio: new Date('x'), fin: en(10) }, opciones()),
    ).toThrow(VentanaInvalidaError);
  });

  it('rechaza una lista vacía', () => {
    expect(() => repartirEnVentana([], { inicio: en(10), fin: en(20) }, opciones())).toThrow(
      VentanaInvalidaError,
    );
  });

  it('rechaza una ventana donde no entra el espaciado mínimo, sugiriendo el fin', () => {
    // 10 destinos × 20 s = 200 s; la ventana dura 60 s.
    const inicio = en(10);
    const fin = new Date(inicio.getTime() + 60_000);
    expect(() => repartirEnVentana(destinos(10), { inicio, fin }, opciones())).toThrow(
      /10 destinos/,
    );
  });

  it('devuelve exactamente una hora por destino', () => {
    const lista = destinos(7, 2);
    const horarios = repartirEnVentana(lista, { inicio: en(60), fin: en(180) }, opciones(Math.random));
    expect(new Set(horarios.keys())).toEqual(new Set(lista.map((d) => d.id)));
  });

  it('cada destino cae dentro de su propio tramo de la ventana', () => {
    const inicio = en(60);
    const fin = en(180);
    const n = 12;
    const horarios = repartirEnVentana(destinos(n), { inicio, fin }, opciones(() => 0.999));
    const fechas = [...horarios.values()].map((f) => f.getTime()).sort((a, b) => a - b);
    const tramo = (fin.getTime() - inicio.getTime()) / n;
    fechas.forEach((f, i) => {
      expect(f).toBeGreaterThanOrEqual(inicio.getTime() + i * tramo);
      expect(f).toBeLessThan(inicio.getTime() + (i + 1) * tramo);
    });
  });
});

describe('ordenarSeparandoPaginas', () => {
  it('las dos redes de una misma página nunca quedan contiguas si hay más de una página', () => {
    for (let intento = 0; intento < 50; intento++) {
      const orden = ordenarSeparandoPaginas(destinos(3, 2), Math.random);
      for (let i = 1; i < orden.length; i++) {
        expect(orden[i].paginaId).not.toBe(orden[i - 1].paginaId);
      }
    }
  });

  it('con páginas desbalanceadas (p0:2, p1:1, p2:2, p3:1), nunca hay destinos contiguas de la misma página', () => {
    // Construir explícitamente: p0 con 2 destinos, p1 con 1, p2 con 2, p3 con 1
    const lista = [
      { id: 'd0', paginaId: 'p0' },
      { id: 'd1', paginaId: 'p0' },
      { id: 'd2', paginaId: 'p1' },
      { id: 'd3', paginaId: 'p2' },
      { id: 'd4', paginaId: 'p2' },
      { id: 'd5', paginaId: 'p3' },
    ];
    for (let intento = 0; intento < 200; intento++) {
      const orden = ordenarSeparandoPaginas(lista, Math.random);
      for (let i = 1; i < orden.length; i++) {
        expect(orden[i].paginaId).not.toBe(orden[i - 1].paginaId);
      }
    }
  });

  it('con 2 páginas desbalanceadas (una con 2 destinos, otra con 1), la forma es siempre [A, B, A]', () => {
    const lista = [
      { id: 'd0', paginaId: 'p0' },
      { id: 'd1', paginaId: 'p0' },
      { id: 'd2', paginaId: 'p1' },
    ];
    for (let intento = 0; intento < 50; intento++) {
      const orden = ordenarSeparandoPaginas(lista, Math.random);
      expect(orden).toHaveLength(3);
      expect(orden[0].paginaId).toBe('p0');
      expect(orden[1].paginaId).toBe('p1');
      expect(orden[2].paginaId).toBe('p0');
    }
  });
});
