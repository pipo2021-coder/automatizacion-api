import { CapaChip, CapaContenido, CapaTitulo } from './capa.types';
import { escalarCapaTexto, escalarRect } from './escalar-capas';

const titulo: CapaTitulo = {
  id: 't',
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
  interlineado: 62,
  placa: 'caja',
  placa_color: '#000',
  placa_alfa: 0.6,
  placa_pad: 12,
  placa_alto: 70,
  halo_radio: 3,
};

describe('escalarCapaTexto', () => {
  it('escala geometría, tamaño de fuente y medidas de placa', () => {
    const r = escalarCapaTexto(titulo, 2);
    expect(r.x).toBe(120);
    expect(r.y).toBe(2800);
    expect(r.w).toBe(1920);
    expect(r.h).toBe(260);
    expect(r.tamano).toBe(104);
    expect(r.interlineado).toBe(124);
    expect(r.placa_pad).toBe(24);
    expect(r.placa_alto).toBe(140);
    expect(r.halo_radio).toBe(6);
  });

  it('no toca lo que no es una medida', () => {
    const r = escalarCapaTexto(titulo, 2);
    expect(r.color).toBe('white');
    expect(r.anchor).toBe('abajo');
    expect(r.placa).toBe('caja');
    expect(r.placa_alfa).toBe(0.6);
    expect(r.fuente).toBe('./f.ttf');
  });

  it('deja en undefined lo que venía en undefined', () => {
    const sinPlaca: CapaTitulo = { ...titulo, placa_pad: undefined, halo_radio: undefined };
    const r = escalarCapaTexto(sinPlaca, 2);
    expect(r.placa_pad).toBeUndefined();
    expect(r.halo_radio).toBeUndefined();
  });

  it('escala los campos propios del chip', () => {
    const chip: CapaChip = {
      ...titulo,
      tipo: 'chip',
      pad_x: 18,
      radio: 8,
      margen: 40,
      max_width: 400,
    };
    const r = escalarCapaTexto(chip, 2);
    expect(r.pad_x).toBe(36);
    expect(r.radio).toBe(16);
    expect(r.margen).toBe(80);
    expect(r.max_width).toBe(800);
  });

  it('redondea, igual que computeScaledTextGeometry', () => {
    const r = escalarCapaTexto({ ...titulo, x: 61 }, 1.5);
    expect(r.x).toBe(92);
  });
});

describe('escalarRect', () => {
  it('escala el rectángulo del contenido', () => {
    const contenido: CapaContenido = {
      id: 'c',
      nombre: 'Video',
      visible: true,
      bloqueada: false,
      x: 60,
      y: 400,
      w: 960,
      h: 540,
      tipo: 'contenido',
      ajuste: 'cubrir',
    };
    expect(escalarRect(contenido, 2)).toEqual({ x: 120, y: 800, w: 1920, h: 1080 });
  });
});
