import { prefijarIds } from './prefijar-ids';

describe('prefijarIds', () => {
  it('prefija el id y la referencia por url()', () => {
    const svg =
      '<svg><defs><linearGradient id="a"/></defs><rect fill="url(#a)"/></svg>';
    expect(prefijarIds(svg, 'c0')).toBe(
      '<svg><defs><linearGradient id="c0__a"/></defs><rect fill="url(#c0__a)"/></svg>',
    );
  });

  // `url("#a")` y `url('#a')` son tan válidas como la desnuda y hay
  // exportadores que las emiten. Si la referencia no se reescribe, la
  // declaración renombrada queda huérfana y el relleno desaparece sin error.
  it('prefija la referencia por url() con comillas dobles y simples', () => {
    const dobles =
      '<svg><defs><linearGradient id="a"/></defs><rect fill=\'url("#a")\'/></svg>';
    expect(prefijarIds(dobles, 'c0')).toContain('url("#c0__a")');

    const simples =
      '<svg><defs><linearGradient id="a"/></defs><rect fill="url(\'#a\')"/></svg>';
    expect(prefijarIds(simples, 'c0')).toContain("url('#c0__a')");
  });

  it('prefija referencias por href y xlink:href', () => {
    const svg =
      '<svg><path id="p"/><use href="#p"/><use xlink:href="#p"/></svg>';
    const salida = prefijarIds(svg, 'c1');
    expect(salida).toContain('id="c1__p"');
    expect(salida).toContain('href="#c1__p"');
    expect(salida).toContain('xlink:href="#c1__p"');
  });

  it('dos piezas con el mismo id no colisionan', () => {
    const pieza = '<linearGradient id="a"/><rect fill="url(#a)"/>';
    const juntas = prefijarIds(pieza, 'c0') + prefijarIds(pieza, 'c1');
    expect(juntas).toContain('id="c0__a"');
    expect(juntas).toContain('id="c1__a"');
    expect(juntas).not.toContain('id="a"');
  });

  it('no toca un id que aparece en el texto del documento', () => {
    const svg = '<svg><text>el id="a" del cliente</text></svg>';
    expect(prefijarIds(svg, 'c0')).toBe(svg);
  });

  it('deja intacto un svg sin ids', () => {
    const svg = '<svg><rect fill="#fff"/></svg>';
    expect(prefijarIds(svg, 'c0')).toBe(svg);
  });

  // `prefijo` es `capa.id`, y puede llegar sin haber pasado nunca por el
  // DTO (documento legacy en Mongo, u otro camino de escritura). Con una
  // comilla y un paréntesis sin sanear, la declaración `id="a"b(c__a"`
  // rompería el atributo a mitad de camino — el mismo bug de fondo que
  // Task 8 Step 2 ya cerró en plancha-svg.ts, por esta otra puerta. Acá NO
  // corresponde escapar: la prueba real no es solo "sigue siendo XML
  // válido" (eso lo daría escapar también) sino que la referencia
  // `url(#…)` siga apuntando EXACTAMENTE a la misma cadena que la
  // declaración — eso es lo que distingue sanear (mismo prefijoSeguro en
  // las dos ramas) de escapar (que podría transformar cada ocurrencia de
  // forma distinta según el contexto del atributo y desalinearlas).
  it('sanea un id hostil (comillas y paréntesis) y la referencia sigue apuntando a la declaración', () => {
    const svg =
      '<svg><defs><linearGradient id="a"/></defs><rect fill="url(#a)"/></svg>';
    const hostil = 'a"b(c';

    const salida = prefijarIds(svg, hostil);

    expect(salida).toBe(
      '<svg><defs><linearGradient id="a_b_c__a"/></defs><rect fill="url(#a_b_c__a)"/></svg>',
    );
    // Ningún resto del prefijo hostil sin sanear en la salida.
    expect(salida).not.toContain('"b(c');
  });
});
