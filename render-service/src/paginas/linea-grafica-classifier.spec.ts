import { classifyLineaGraficaEntry } from './linea-grafica-classifier';

describe('classifyLineaGraficaEntry', () => {
  it('classifies a fondo SVG by aspect ratio keyword, case-insensitively', () => {
    expect(classifyLineaGraficaEntry('FONDO VERTICAL.svg')).toEqual({
      kind: 'fondo',
      bucket: 'vertical',
    });
    expect(classifyLineaGraficaEntry('fondo horizontal.svg')).toEqual({
      kind: 'fondo',
      bucket: 'horizontal',
    });
    expect(classifyLineaGraficaEntry('FONDO CUADRADO.svg')).toEqual({
      kind: 'fondo',
      bucket: 'square',
    });
  });

  it('classifies a logo SVG the same way', () => {
    expect(classifyLineaGraficaEntry('LOGO HORIZONTAL.svg')).toEqual({
      kind: 'logo',
      bucket: 'horizontal',
    });
  });

  it('classifies a credito SVG separately from fondo, since it is an optional standalone layer', () => {
    expect(classifyLineaGraficaEntry('CREDITO VERTICAL.svg')).toEqual({
      kind: 'credito',
      bucket: 'vertical',
    });
    expect(classifyLineaGraficaEntry('credito-16x9.svg')?.kind).toBe(
      'credito',
    );
  });

  it('accepts "franja" as a synonym for fondo', () => {
    expect(classifyLineaGraficaEntry('franja-vertical.svg')).toEqual({
      kind: 'fondo',
      bucket: 'vertical',
    });
  });

  it('accepts 9x16/16x9/1x1 as aspect ratio keywords', () => {
    expect(classifyLineaGraficaEntry('fondo-9x16.svg')?.bucket).toBe(
      'vertical',
    );
    expect(classifyLineaGraficaEntry('logo-16x9.svg')?.bucket).toBe(
      'horizontal',
    );
    expect(classifyLineaGraficaEntry('fondo-1x1.svg')?.bucket).toBe('square');
  });

  it('classifies a foto 4:5 SVG as vertical_foto, not vertical', () => {
    expect(classifyLineaGraficaEntry('FONDO 4X5.svg')).toEqual({
      kind: 'fondo',
      bucket: 'vertical_foto',
    });
    expect(classifyLineaGraficaEntry('logo-4x5.svg')?.bucket).toBe(
      'vertical_foto',
    );
    expect(classifyLineaGraficaEntry('FONDO FOTO.svg')?.bucket).toBe(
      'vertical_foto',
    );
  });

  it('classifies .ttf and .otf files as font, regardless of name', () => {
    expect(classifyLineaGraficaEntry('BebasNeue-Regular.ttf')).toEqual({
      kind: 'font',
    });
    expect(classifyLineaGraficaEntry('AnyFont.otf')).toEqual({
      kind: 'font',
    });
  });

  it('returns a fondo/logo classification with no bucket when the aspect ratio keyword is missing', () => {
    expect(classifyLineaGraficaEntry('FONDO.svg')).toEqual({
      kind: 'fondo',
      bucket: undefined,
    });
  });

  it('returns null for an svg that is neither fondo nor logo', () => {
    expect(classifyLineaGraficaEntry('reference-mockup.svg')).toBeNull();
  });

  it('returns null for an unrelated file extension', () => {
    expect(classifyLineaGraficaEntry('readme.txt')).toBeNull();
    expect(classifyLineaGraficaEntry('preview.png')).toBeNull();
  });
});
