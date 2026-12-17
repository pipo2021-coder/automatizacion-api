import {
  buscarDia,
  formatearDuracion,
  formatearPorcentaje,
  pendienteDiaria,
  proyeccionDeCierre,
  sumarEntre,
  variacion,
} from './metricas';
import { graficoDeBarras, graficoDeLinea } from './graficos-svg';

describe('métricas del reporte web', () => {
  describe('variacion', () => {
    it('calcula el porcentaje contra el período anterior', () => {
      expect(variacion(150, 100).porcentaje).toBe(50);
      expect(variacion(80, 100).porcentaje).toBeCloseTo(-20);
    });

    // Un "+100%" contra cero es un número inventado, y en un reporte que se lee
    // de un vistazo miente peor que un guion.
    it('devuelve null cuando no hay base de comparación', () => {
      expect(variacion(150, 0).porcentaje).toBeNull();
      expect(formatearPorcentaje(variacion(150, 0).porcentaje)).toBe('—');
    });
  });

  describe('proyección de cierre de mes', () => {
    it('extiende el ritmo de lo que va del mes a los días que faltan', () => {
      // 3.000 usuarios en 10 días → 300/día → 9.300 en un mes de 31.
      expect(proyeccionDeCierre(3000, 10, 31)).toBe(9300);
    });

    it('no proyecta el día 0 del mes (división por cero)', () => {
      expect(proyeccionDeCierre(0, 0, 31)).toBeNull();
    });
  });

  describe('pendiente diaria', () => {
    it('es positiva cuando la serie crece', () => {
      const serie = [10, 20, 30, 40].map((usuarios, i) => ({
        fecha: `2026-08-0${i + 1}`,
        usuarios,
        sesiones: usuarios,
      }));

      expect(pendienteDiaria(serie)).toBeCloseTo(10);
    });

    it('no inventa tendencia con un solo punto', () => {
      expect(pendienteDiaria([{ fecha: '2026-08-01', usuarios: 10, sesiones: 10 }])).toBeNull();
    });
  });

  describe('serie', () => {
    const serie = [
      { fecha: '2026-07-31', usuarios: 5, sesiones: 6 },
      { fecha: '2026-08-01', usuarios: 10, sesiones: 12 },
      { fecha: '2026-08-02', usuarios: 20, sesiones: 22 },
    ];

    it('suma solo el rango pedido, sin arrastrar el mes anterior', () => {
      expect(sumarEntre(serie, '2026-08-01', '2026-08-02')).toBe(30);
    });

    it('encuentra un día puntual para comparar', () => {
      expect(buscarDia(serie, '2026-08-01')?.usuarios).toBe(10);
      expect(buscarDia(serie, '2026-08-09')).toBeUndefined();
    });
  });

  it('formatea duraciones legibles', () => {
    expect(formatearDuracion(204)).toBe('3m 24s');
    expect(formatearDuracion(45)).toBe('45s');
  });
});

describe('gráficos SVG', () => {
  const puntos = [
    { etiqueta: '08-01', valor: 10 },
    { etiqueta: '08-02', valor: 30 },
    { etiqueta: '08-03', valor: 20 },
  ];

  it('dibuja la línea con un punto por dato y marca el pico', () => {
    const svg = graficoDeLinea(puntos);

    expect(svg).toContain('<svg');
    expect(svg).toContain('<circle'); // el pico
    expect(svg).toContain('08-02'); // etiqueta del pico
  });

  // Una serie toda en cero dividía por cero y el SVG salía con "NaN" en los
  // atributos, que Chrome ignora en silencio: el gráfico desaparece y nadie se
  // entera hasta ver el PDF.
  it('no produce NaN con una serie en cero', () => {
    const svg = graficoDeLinea([
      { etiqueta: 'a', valor: 0 },
      { etiqueta: 'b', valor: 0 },
    ]);

    expect(svg).not.toContain('NaN');
  });

  it('sin datos dice que no hay datos, en vez de un gráfico vacío', () => {
    expect(graficoDeLinea([])).toContain('Sin datos');
    expect(graficoDeBarras([])).toContain('Sin datos');
  });

  it('escapa el nombre del medio en las barras (viene de la base)', () => {
    const svg = graficoDeBarras([{ etiqueta: '<script>alert(1)</script>', valor: 5 }]);

    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;script&gt;');
  });

  it('recorta un nombre largo en vez de pisar la barra', () => {
    const svg = graficoDeBarras([{ etiqueta: 'Un medio con un nombre larguísimo que no entra', valor: 5 }]);

    expect(svg).toContain('…');
  });
});
