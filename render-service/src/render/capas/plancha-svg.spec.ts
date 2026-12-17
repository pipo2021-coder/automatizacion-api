import { CapaGrafica } from './capa.types';
import { construirPlanchaSvg, PiezaEnMemoria } from './plancha-svg';

const SVG_PIEZA =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><linearGradient id="a"/><rect fill="url(#a)"/></svg>';

function piezas(
  entradas: Record<string, PiezaEnMemoria>,
): Map<string, PiezaEnMemoria> {
  return new Map(Object.entries(entradas));
}

const base = { canonicalWidth: 1080, canonicalHeight: 1920 };

function imagen(id: string, archivo: string): CapaGrafica {
  return {
    id,
    nombre: id,
    visible: true,
    bloqueada: false,
    x: 0,
    y: 0,
    w: 1080,
    h: 1920,
    tipo: 'imagen',
    archivo,
    ajuste: 'contener',
  };
}

describe('construirPlanchaSvg', () => {
  it('abre el documento con el lienzo canónico', () => {
    const { svg } = construirPlanchaSvg({
      ...base,
      capas: [],
      piezas: piezas({}),
      familias: new Map(),
    });
    expect(svg).toContain('width="1080"');
    expect(svg).toContain('height="1920"');
    expect(svg).toContain('viewBox="0 0 1080 1920"');
  });

  it('embebe una pieza SVG anidada, con sus ids prefijados', () => {
    const { svg } = construirPlanchaSvg({
      ...base,
      capas: [imagen('logo', 'a.svg')],
      piezas: piezas({
        'a.svg': { contenido: Buffer.from(SVG_PIEZA), extension: '.svg' },
      }),
      familias: new Map(),
    });
    expect(svg).toContain('id="logo__a"');
    expect(svg).toContain('url(#logo__a)');
    expect(svg).toContain('viewBox="0 0 100 100"');
    expect(svg).toContain('preserveAspectRatio="xMidYMid meet"');
  });

  it('quita el prólogo <?xml ...?> de una pieza SVG antes de anidarla (los assets reales lo traen; resvg rechaza el documento entero si queda anidado)', () => {
    const svgConPrologo =
      '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect fill="#000"/></svg>';
    const { svg } = construirPlanchaSvg({
      ...base,
      capas: [imagen('fondo', 'a.svg')],
      piezas: piezas({
        'a.svg': { contenido: Buffer.from(svgConPrologo), extension: '.svg' },
      }),
      familias: new Map(),
    });
    expect(svg).not.toContain('<?xml');
    expect(svg).toContain('viewBox="0 0 100 100"');
  });

  it('quita el width/height propio del root <svg> de la pieza antes de imponer el de la capa (los assets reales lo traen; si no, resvg rechaza el documento por atributo repetido)', () => {
    const svgConCajaPropia =
      '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1080 1920"><rect fill="#000"/></svg>';
    const { svg } = construirPlanchaSvg({
      ...base,
      capas: [imagen('fondo', 'a.svg')],
      piezas: piezas({
        'a.svg': {
          contenido: Buffer.from(svgConCajaPropia),
          extension: '.svg',
        },
      }),
      familias: new Map(),
    });
    // La etiqueta anidada tiene que declarar width/height (y x/y) UNA sola
    // vez, con el valor de la capa — nunca los dos juntos.
    const etiquetaAnidada = svg.slice(svg.indexOf('<svg', svg.indexOf('<g')));
    expect((etiquetaAnidada.match(/\swidth="/g) ?? []).length).toBe(1);
    expect((etiquetaAnidada.match(/\sheight="/g) ?? []).length).toBe(1);
    expect(svg).toContain('viewBox="0 0 1080 1920"');
  });

  it('quita el width/height del root de la pieza aunque vengan con comillas SIMPLES (Figma y otras herramientas las emiten; solo cubrir comillas dobles reintroduce el atributo duplicado)', () => {
    const svgComillasSimples =
      "<svg xmlns='http://www.w3.org/2000/svg' width='1080' height='1920' viewBox='0 0 1080 1920'><rect fill='#000'/></svg>";
    const { svg } = construirPlanchaSvg({
      ...base,
      capas: [imagen('fondo', 'a.svg')],
      piezas: piezas({
        'a.svg': {
          contenido: Buffer.from(svgComillasSimples),
          extension: '.svg',
        },
      }),
      familias: new Map(),
    });
    const etiquetaAnidada = svg.slice(svg.indexOf('<svg', svg.indexOf('<g')));
    // Regex SIN comilla: contar solo `\swidth="..."` (con comilla doble) le
    // daría 1 igual aunque el stripper solo cubriera comillas dobles — el
    // width='1080' original (simple) sobreviviría intacto, invisible para
    // esa regex, y quedaría solo contando el inyectado. Reproducido a mano
    // contra el stripper de comillas-dobles-únicamente (pre-fix): esta
    // misma aserción con `="` daba 1 y el test pasaba con el documento
    // realmente duplicado por debajo — la falsa asegurada que reportó la
    // review. Sin comilla en la regex, un duplicado de cualquier estilo de
    // comilla cuenta 2.
    expect((etiquetaAnidada.match(/\swidth=/g) ?? []).length).toBe(1);
    expect((etiquetaAnidada.match(/\sheight=/g) ?? []).length).toBe(1);
    // Y, además del conteo, el valor original con comilla simple no puede
    // sobrevivir en absoluto — belt and suspenders: cada aserción agarra el
    // bug por su cuenta.
    expect(etiquetaAnidada).not.toContain("width='1080'");
    expect(etiquetaAnidada).not.toContain("height='1920'");
  });

  it('quita el preserveAspectRatio propio del root de la pieza antes de imponer el de la capa (exports "responsive" de Illustrator/Inkscape lo declaran; si no, mismo choque de atributo duplicado que width/height)', () => {
    const svgConPreserveAspectRatio =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="xMinYMin slice"><rect fill="#000"/></svg>';
    const { svg } = construirPlanchaSvg({
      ...base,
      capas: [imagen('fondo', 'a.svg')],
      piezas: piezas({
        'a.svg': {
          contenido: Buffer.from(svgConPreserveAspectRatio),
          extension: '.svg',
        },
      }),
      familias: new Map(),
    });
    const etiquetaAnidada = svg.slice(svg.indexOf('<svg', svg.indexOf('<g')));
    expect(
      (etiquetaAnidada.match(/\spreserveAspectRatio="/g) ?? []).length,
    ).toBe(1);
    expect(svg).toContain('preserveAspectRatio="xMidYMid meet"');
  });

  it('declara overflow="visible" en la pieza anidada (resvg 2.6.2 panica al recortar ciertos trazos que sangran fuera del viewBox de una pieza real; ver plancha-real-tmp.js)', () => {
    const { svg } = construirPlanchaSvg({
      ...base,
      capas: [imagen('fondo', 'a.svg')],
      piezas: piezas({
        'a.svg': { contenido: Buffer.from(SVG_PIEZA), extension: '.svg' },
      }),
      familias: new Map(),
    });
    const etiquetaAnidada = svg.slice(svg.indexOf('<svg', svg.indexOf('<g')));
    expect(etiquetaAnidada.startsWith('<svg x="0" y="0"')).toBe(true);
    expect(svg).toContain('overflow="visible"');
  });

  it('dos piezas con el mismo id interno no colisionan', () => {
    const { svg } = construirPlanchaSvg({
      ...base,
      capas: [imagen('fondo', 'a.svg'), imagen('logo', 'b.svg')],
      piezas: piezas({
        'a.svg': { contenido: Buffer.from(SVG_PIEZA), extension: '.svg' },
        'b.svg': { contenido: Buffer.from(SVG_PIEZA), extension: '.svg' },
      }),
      familias: new Map(),
    });
    expect(svg).toContain('id="fondo__a"');
    expect(svg).toContain('id="logo__a"');
  });

  it('embebe una pieza raster como data URI', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const { svg } = construirPlanchaSvg({
      ...base,
      capas: [imagen('foto', 'a.png')],
      piezas: piezas({ 'a.png': { contenido: png, extension: '.png' } }),
      familias: new Map(),
    });
    expect(svg).toContain(
      `href="data:image/png;base64,${png.toString('base64')}"`,
    );
  });

  it("'estirar' desactiva el preserveAspectRatio", () => {
    const capa = { ...imagen('logo', 'a.svg'), ajuste: 'estirar' as const };
    const { svg } = construirPlanchaSvg({
      ...base,
      capas: [capa],
      piezas: piezas({
        'a.svg': { contenido: Buffer.from(SVG_PIEZA), extension: '.svg' },
      }),
      familias: new Map(),
    });
    expect(svg).toContain('preserveAspectRatio="none"');
  });

  it('dibuja una forma sólida con radio', () => {
    const { svg } = construirPlanchaSvg({
      ...base,
      capas: [
        {
          id: 'f',
          nombre: 'Franja',
          visible: true,
          bloqueada: false,
          x: 0,
          y: 1500,
          w: 1080,
          h: 420,
          tipo: 'forma',
          relleno: { modo: 'solido', color: '#101010', alfa: 0.8 },
          radio: 24,
        },
      ],
      piezas: piezas({}),
      familias: new Map(),
    });
    expect(svg).toContain(
      '<rect x="0" y="1500" width="1080" height="420" rx="24"',
    );
    expect(svg).toContain('fill="#101010"');
    expect(svg).toContain('fill-opacity="0.8"');
  });

  it('dibuja un degradado lineal con su ángulo', () => {
    const { svg } = construirPlanchaSvg({
      ...base,
      capas: [
        {
          id: 'g',
          nombre: 'Degradado',
          visible: true,
          bloqueada: false,
          x: 0,
          y: 1500,
          w: 1080,
          h: 420,
          tipo: 'forma',
          relleno: {
            modo: 'degradado',
            angulo: 90,
            stops: [
              { offset: 0, color: '#000', alfa: 0 },
              { offset: 1, color: '#000', alfa: 1 },
            ],
          },
        },
      ],
      piezas: piezas({}),
      familias: new Map(),
    });
    expect(svg).toContain('<linearGradient id="g__grad"');
    expect(svg).toContain('gradientTransform="rotate(90 0.5 0.5)"');
    expect(svg).toContain('fill="url(#g__grad)"');
    expect(svg).toContain('stop-opacity="0"');
  });

  // El DTO (Task 8, Step 2) restringe `id` a [A-Za-z0-9_-]+ para lo que se
  // escriba de acá en más, pero esta función también rasteriza documentos ya
  // guardados en Mongo, sin pasar de nuevo por el DTO. Una comilla doble sin
  // escapar en `capa.id` rompería el atributo `id="…"` del <linearGradient>
  // a mitad de camino — no un elemento roto: resvg rechaza el DOCUMENTO
  // ENTERO. Se verifica el string exacto (no solo "no explota"), porque la
  // comilla sin escapar deja pasar igual un SVG bien formado en apariencia
  // hasta que resvg lo parsea.
  it('escapa capa.id al armar el id del degradado y su referencia url(#…)', () => {
    const { svg } = construirPlanchaSvg({
      ...base,
      capas: [
        {
          id: 'g"x',
          nombre: 'Degradado',
          visible: true,
          bloqueada: false,
          x: 0,
          y: 1500,
          w: 1080,
          h: 420,
          tipo: 'forma',
          relleno: {
            modo: 'degradado',
            angulo: 90,
            stops: [
              { offset: 0, color: '#000', alfa: 0 },
              { offset: 1, color: '#000', alfa: 1 },
            ],
          },
        },
      ],
      piezas: piezas({}),
      familias: new Map(),
    });
    expect(svg).toContain('<linearGradient id="g&quot;x__grad"');
    expect(svg).toContain('fill="url(#g&quot;x__grad)"');
    // Ningún atributo id= puede terminar con la comilla sin escapar: eso
    // sería el documento roto que este test existe para prevenir.
    expect(svg).not.toContain('id="g"x__grad"');
  });

  it('declara la fuente de una capa de texto fijo, emitiendo el NOMBRE DE FAMILIA (no la ruta) en font-family', () => {
    const rutaFuente = './assets/default/DejaVuSans-Bold.ttf';
    const { svg, fuentes } = construirPlanchaSvg({
      ...base,
      capas: [
        {
          id: 'cr',
          nombre: 'Crédito',
          visible: true,
          bloqueada: false,
          x: 60,
          y: 1860,
          w: 960,
          h: 40,
          tipo: 'texto_fijo',
          texto: 'PARTE DE LA RED · POLIMATIA',
          fuente: rutaFuente,
          tamano: 28,
          color: '#ffffff',
          align: 'izquierda',
        },
      ],
      piezas: piezas({}),
      familias: new Map([[rutaFuente, 'DejaVu Sans Bold']]),
    });
    // `fuentes` sigue llevando la RUTA: es lo que necesita el fontFiles de resvg.
    expect(fuentes).toEqual([rutaFuente]);
    expect(svg).toContain('PARTE DE LA RED · POLIMATIA');
    expect(svg).toContain('font-size="28"');
    // font-family tiene que ser el NOMBRE de familia, nunca la ruta del .ttf
    // — resvg matchea por nombre de familia (name table del propio archivo),
    // jamás por ruta.
    expect(svg).toContain('font-family="DejaVu Sans Bold"');
    expect(svg).not.toContain(`font-family="${rutaFuente}"`);
  });

  it('una capa de texto fijo cuya fuente no está en `familias` lanza, en vez de caer en silencio a una fuente por defecto', () => {
    const rutaFuente = './assets/default/DejaVuSans-Bold.ttf';
    expect(() =>
      construirPlanchaSvg({
        ...base,
        capas: [
          {
            id: 'cr',
            nombre: 'Crédito',
            visible: true,
            bloqueada: false,
            x: 60,
            y: 1860,
            w: 960,
            h: 40,
            tipo: 'texto_fijo',
            texto: 'PARTE DE LA RED · POLIMATIA',
            fuente: rutaFuente,
            tamano: 28,
            color: '#ffffff',
            align: 'izquierda',
          },
        ],
        piezas: piezas({}),
        familias: new Map(),
      }),
    ).toThrow(/Crédito/);
  });

  it('escapa el texto fijo para no romper el documento', () => {
    const rutaFuente = './f.ttf';
    const { svg } = construirPlanchaSvg({
      ...base,
      capas: [
        {
          id: 'cr',
          nombre: 'Crédito',
          visible: true,
          bloqueada: false,
          x: 0,
          y: 0,
          w: 100,
          h: 40,
          tipo: 'texto_fijo',
          texto: 'Tom & <Jerry>',
          fuente: rutaFuente,
          tamano: 20,
          color: '#fff',
          align: 'izquierda',
        },
      ],
      piezas: piezas({}),
      familias: new Map([[rutaFuente, 'Alguna Fuente']]),
    });
    expect(svg).toContain('Tom &amp; &lt;Jerry&gt;');
  });

  it('aplica opacidad, rotación y sombra a la capa', () => {
    const capa: CapaGrafica = {
      ...imagen('logo', 'a.svg'),
      x: 100,
      y: 200,
      w: 400,
      h: 400,
      opacidad: 0.5,
      rotacion: 15,
      efectos: {
        sombra: { dx: 4, dy: 4, desenfoque: 6, color: '#000000', alfa: 0.6 },
      },
    };
    const { svg } = construirPlanchaSvg({
      ...base,
      capas: [capa],
      piezas: piezas({
        'a.svg': { contenido: Buffer.from(SVG_PIEZA), extension: '.svg' },
      }),
      familias: new Map(),
    });
    expect(svg).toContain('opacity="0.5"');
    expect(svg).toContain('transform="rotate(15 300 400)"');
    expect(svg).toContain('<feDropShadow dx="4" dy="4" stdDeviation="6"');
    expect(svg).toContain('filter="url(#logo__fx)"');
  });

  // Mismo razonamiento que el test del degradado, para el <filter> — es el
  // otro sitio que el brief de Task 8 (Step 2) nombra explícitamente.
  it('escapa capa.id al armar el id del filtro de efectos y su referencia url(#…)', () => {
    const capa: CapaGrafica = {
      ...imagen('logo"raro', 'a.svg'),
      efectos: {
        sombra: { dx: 4, dy: 4, desenfoque: 6, color: '#000000', alfa: 0.6 },
      },
    };
    const { svg } = construirPlanchaSvg({
      ...base,
      capas: [capa],
      piezas: piezas({
        'a.svg': { contenido: Buffer.from(SVG_PIEZA), extension: '.svg' },
      }),
      familias: new Map(),
    });
    expect(svg).toContain('<filter id="logo&quot;raro__fx"');
    expect(svg).toContain('filter="url(#logo&quot;raro__fx)"');
    expect(svg).not.toContain('id="logo"raro__fx"');
  });
});
