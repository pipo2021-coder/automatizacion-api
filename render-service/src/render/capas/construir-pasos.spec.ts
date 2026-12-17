import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Capa } from './capa.types';
import { construirPasos } from './construir-pasos';
import { PasoRender } from '../ffmpeg-command';
import * as planchaCacheModule from './plancha-cache';

function esPasoDeTexto(
  paso: PasoRender,
): paso is Extract<PasoRender, { tipo: 'texto' }> {
  return paso.tipo === 'texto';
}

jest.mock('./plancha-cache', () => ({
  obtenerPlanchaPng: jest.fn(() => Promise.resolve('/cache/plancha.png')),
}));

// Fuente real del repo (no un placeholder '/f.ttf' inexistente): buildZonaTexto
// pasa de largo hasta opentype.js (wrapTextToFit/text-wrap.ts), que abre el
// archivo de verdad — no está mockeado acá, mismo criterio que
// plancha-cache.spec.ts para su propio caso de texto_fijo.
const FUENTE_REAL = join(
  __dirname,
  '..',
  '..',
  '..',
  'assets',
  'default',
  'DejaVuSans-Bold.ttf',
);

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
  y: 1270,
  w: 960,
  h: 130,
  tipo: 'titulo',
  fuente: FUENTE_REAL,
  tamano: 52,
  color: 'white',
  anchor: 'abajo',
  align: 'izquierda',
};

const fondo: Capa = {
  id: 'fondo',
  nombre: 'Fondo',
  visible: true,
  bloqueada: false,
  x: 0,
  y: 0,
  w: 1080,
  h: 1920,
  tipo: 'imagen',
  archivo: '/a/fondo.svg',
  ajuste: 'contener',
};

describe('construirPasos', () => {
  // outputDir real (mkdtemp): buildZonaTexto escribe el .txt del titular de
  // verdad ahí — mismo motivo que la fuente real de arriba, no está mockeado.
  let outputDir: string;
  let base: {
    capas: Capa[];
    canonicalWidth: number;
    canonicalHeight: number;
    canvasWidth: number;
    canvasHeight: number;
    cacheDir: string;
    outputDir: string;
    runId: string;
    texto: string;
    esImagen: boolean;
  };

  beforeAll(async () => {
    outputDir = await mkdtemp(join(tmpdir(), 'construir-pasos-'));
    base = {
      esImagen: false,
      capas: [contenido, fondo, titulo],
      canonicalWidth: 1080,
      canonicalHeight: 1920,
      canvasWidth: 1080,
      canvasHeight: 1920,
      cacheDir: '/cache',
      outputDir,
      runId: 'r1',
      texto: 'Un titular de prueba',
    };
  });

  // Sin esto, cada corrida de la suite deja un árbol en /tmp con los .txt de
  // titular que buildZonaTexto escribió adentro. Nadie los mira nunca.
  afterAll(async () => {
    await rm(outputDir, { recursive: true, force: true });
  });

  // B1-B4 del pedido del front (2026-09-02). Se prueban acá, contra la
  // fuente REAL y escribiendo el .txt de verdad, porque el punto de las
  // mayúsculas es que cambian la MEDICIÓN: un test con la fuente mockeada no
  // podría ver la diferencia.
  describe('campos nuevos de la capa de texto', () => {
    async function zonaDe(extra: Partial<Record<string, unknown>>) {
      const { pasos } = await construirPasos({
        ...base,
        capas: [contenido, { ...titulo, ...extra } as Capa],
      });
      const paso = pasos.find(esPasoDeTexto);
      if (!paso) throw new Error('no hay paso de texto');
      return paso.zona;
    }

    it('pasa la sombra ya compuesta con su alfa en el color', async () => {
      const zona = await zonaDe({
        sombra: true,
        sombra_dx: 3,
        sombra_dy: 4,
        sombra_color: '#000000',
        sombra_alfa: 153,
      });

      expect(zona.sombra).toEqual({ dxPx: 3, dyPx: 4, color: '#000000@0.600' });
    });

    // Todo-o-nada, igual que el halo: media sombra no se dibuja con valores
    // inventados.
    it('ignora una sombra sin color o sin desplazamiento', async () => {
      expect((await zonaDe({ sombra: true, sombra_dx: 3 })).sombra).toBeUndefined();
      expect(
        (await zonaDe({ sombra: true, sombra_color: '#000' })).sombra,
      ).toBeUndefined();
      expect(
        (await zonaDe({ sombra_dx: 3, sombra_dy: 3, sombra_color: '#000' })).sombra,
      ).toBeUndefined();
    });

    it('propaga la opacidad de la capa a la zona', async () => {
      expect((await zonaDe({ opacidad: 0.4 })).opacidad).toBe(0.4);
    });

    // El anclaje de 'derecha' es la CAJA (x+w), no `x` a secas como el de
    // 'centro'. Si alguien "unifica" los dos, este test se cae.
    it('ancla el texto alineado a la derecha al borde derecho de la caja', async () => {
      expect((await zonaDe({ align: 'derecha' })).xPx).toBe(60 + 960);
    });

    it("'centro' sigue anclando a x a secas (convención heredada de text_x)", async () => {
      expect((await zonaDe({ align: 'centro' })).xPx).toBe(60);
    });

    // Lo que se escribe al .txt es lo que drawtext estampa. Se lee el archivo
    // real en vez de mirar un campo, porque el punto de esta feature es que
    // el texto YA está transformado cuando se mide.
    it('escribe el texto en mayúsculas al archivo que lee drawtext', async () => {
      const { pasos, tempFilePaths } = await construirPasos({
        ...base,
        texto: 'Un titular de prueba',
        capas: [contenido, { ...titulo, mayusculas: true } as Capa],
      });
      const paso = pasos.find(esPasoDeTexto);

      expect(await readFile(paso!.zona.textFilePath!, 'utf-8')).toBe(
        'UN TITULAR DE PRUEBA',
      );
      expect(tempFilePaths).toContain(paso!.zona.textFilePath);
    });

    // LA razón por la que se aplica antes de medir y no al dibujar: en
    // mayúsculas el mismo titular es más ancho, así que corta en otro lado o
    // achica la fuente. Aplicarlo al final dejaría a `/medir` (y al lienzo
    // del editor) mostrando un corte que el render no produce.
    it('las mayúsculas cambian la medición, no solo el dibujo', async () => {
      const largo = 'Titular largo que obliga a envolver en varias lineas seguro';
      const normal = await construirPasos({
        ...base, texto: largo, capas: [contenido, titulo],
      });
      const mayus = await construirPasos({
        ...base, texto: largo,
        capas: [contenido, { ...titulo, mayusculas: true } as Capa],
      });

      const lineasDe = async (r: Awaited<ReturnType<typeof construirPasos>>) =>
        (await readFile(r.pasos.find(esPasoDeTexto)!.zona.textFilePath!, 'utf-8'))
          .split('\n');

      const enNormal = await lineasDe(normal);
      const enMayus = await lineasDe(mayus);
      // Mismo texto, más ancho: o corta en más líneas, o entra con una
      // fuente más chica. Lo que NO puede pasar es que el corte sea idéntico
      // y la fuente también — eso significaría que se midió sin transformar.
      const cortaIgual =
        enNormal.length === enMayus.length &&
        enNormal.every((l, i) => l.toLocaleUpperCase('es') === enMayus[i]);
      const mismaFuente =
        normal.pasos.find(esPasoDeTexto)!.zona.fontSizePx ===
        mayus.pasos.find(esPasoDeTexto)!.zona.fontSizePx;

      expect(cortaIgual && mismaFuente).toBe(false);
    });
  });

  it('devuelve los pasos en el orden de la pila', async () => {
    const { pasos } = await construirPasos(base);
    expect(pasos.map((p) => p.tipo)).toEqual(['contenido', 'plancha', 'texto']);
  });

  it('el contenido a lienzo completo no lleva ventana', async () => {
    const { pasos } = await construirPasos(base);
    expect(pasos[0]).toEqual({ tipo: 'contenido', ajuste: 'contener' });
  });

  it('un contenido más chico que el lienzo produce la ventana escalada', async () => {
    const chico: Capa = {
      ...contenido,
      x: 60,
      y: 400,
      w: 960,
      h: 540,
      ajuste: 'cubrir',
    };
    const { pasos } = await construirPasos({
      ...base,
      capas: [chico, fondo, titulo],
      canvasWidth: 2160,
      canvasHeight: 3840,
    });
    expect(pasos[0]).toEqual({
      tipo: 'contenido',
      ventana: { x: 120, y: 800, w: 1920, h: 1080 },
      ajuste: 'cubrir',
    });
  });

  // CRÍTICO (revisión de la Task 7+8): geometry.ts::resolveRenderCanvas
  // redondea canvasWidth y canvasHeight CADA UNO POR SEPARADO a partir de
  // la altura real del archivo de entrada — no se derivan de
  // `canonicalWidth * scale` / `canonicalHeight * scale`. Comparar el rect
  // YA ESCALADO (y redondeado) contra canvasWidth/canvasHeight en píxeles
  // es por lo tanto una comparación entre dos redondeos independientes que
  // NO coincide para la mayoría de las alturas de entrada reales — medido:
  // ~69% de las alturas 400-2200 en el bucket vertical. Este caso replica
  // exactamente un par real de geometry.ts (frameH=1080 → canvas 608×1080,
  // pero 1920*scale redondea a 1081, no 1080) para probar que la detección
  // de "lienzo completo" sigue siendo correcta ahí — este test falla contra
  // la comparación vieja en píxeles (rect.h=1081 !== canvasHeight=1080) y
  // pasa contra la nueva en espacio canónico.
  it('detecta lienzo completo aun cuando canvasWidth/canvasHeight no son exactamente canonical*scale (par real de geometry.ts)', async () => {
    const { pasos } = await construirPasos({
      ...base,
      canvasWidth: 608,
      canvasHeight: 1080,
    });
    expect(pasos[0]).toEqual({ tipo: 'contenido', ajuste: 'contener' });
  });

  it('un contenido a lienzo completo con ajuste cubrir no lleva ventana (cover, no crop dentro de un rect)', async () => {
    const cubreLienzo: Capa = { ...contenido, ajuste: 'cubrir' };
    const { pasos } = await construirPasos({
      ...base,
      capas: [cubreLienzo, fondo, titulo],
    });
    expect(pasos[0]).toEqual({ tipo: 'contenido', ajuste: 'cubrir' });
  });

  it('una ventana con ajuste contener lleva el rect Y conserva contener (no lo pisa la presencia de ventana)', async () => {
    const chico: Capa = {
      ...contenido,
      x: 60,
      y: 400,
      w: 960,
      h: 540,
      ajuste: 'contener',
    };
    const { pasos } = await construirPasos({
      ...base,
      capas: [chico, fondo, titulo],
      canvasWidth: 2160,
      canvasHeight: 3840,
    });
    expect(pasos[0]).toEqual({
      tipo: 'contenido',
      ventana: { x: 120, y: 800, w: 1920, h: 1080 },
      ajuste: 'contener',
    });
  });

  it('omite la bajada cuando no viene texto de bajada', async () => {
    const bajada: Capa = { ...titulo, id: 'bajada', tipo: 'bajada' };
    const { pasos } = await construirPasos({
      ...base,
      capas: [contenido, titulo, bajada],
    });
    expect(pasos).toHaveLength(2);
  });

  it('incluye la bajada cuando viene su texto', async () => {
    const bajada: Capa = {
      ...titulo,
      id: 'bajada',
      tipo: 'bajada',
      anchor: 'arriba',
    };
    const { pasos } = await construirPasos({
      ...base,
      capas: [contenido, titulo, bajada],
      subtitulo: 'Una bajada',
    });
    expect(pasos).toHaveLength(3);
  });

  it('omite el chip cuando no viene categoría', async () => {
    const chip: Capa = { ...titulo, id: 'chip', tipo: 'chip' };
    const { pasos } = await construirPasos({
      ...base,
      capas: [contenido, titulo, chip],
    });
    expect(pasos.some((p) => p.tipo === 'chip')).toBe(false);
  });

  // Task 8 (Step 4): `chip.relleno_color` (antes `relleno`) es lo único que
  // decide si buildZonaChip arma una placa rasterizada de verdad
  // (`placaPngPath` definido) o solo texto plano. Un rename que dejara la
  // lectura apuntando al campo viejo leería `undefined` en silencio y esta
  // sería la única prueba de todo el árbol que lo notaría — nada más
  // ejercita `relleno_color` de punta a punta.
  it('el chip con relleno_color arma una placa rasterizada; sin él, chip de solo texto', async () => {
    const chipConPlaca: Capa = {
      ...titulo,
      id: 'chip',
      tipo: 'chip',
      relleno_color: '#101010',
      radio: 8,
    };
    const { pasos: conPlaca } = await construirPasos({
      ...base,
      capas: [contenido, titulo, chipConPlaca],
      categoria: 'DEPORTES',
    });
    const pasoConPlaca = conPlaca.find((p) => p.tipo === 'chip');
    expect(pasoConPlaca).toBeDefined();
    expect(
      (pasoConPlaca as Extract<PasoRender, { tipo: 'chip' }>).chip.placaPngPath,
    ).toBeDefined();

    const chipSinPlaca: Capa = { ...titulo, id: 'chip', tipo: 'chip' };
    const { pasos: sinPlaca } = await construirPasos({
      ...base,
      capas: [contenido, titulo, chipSinPlaca],
      categoria: 'DEPORTES',
    });
    const pasoSinPlaca = sinPlaca.find((p) => p.tipo === 'chip');
    expect(pasoSinPlaca).toBeDefined();
    expect(
      (pasoSinPlaca as Extract<PasoRender, { tipo: 'chip' }>).chip.placaPngPath,
    ).toBeUndefined();
  });

  // Load-bearing (revisión de la Task 7+8, filed as Minor pero atado a
  // CRITICAL 1): sin esto nada pinchaba que cacheDir/canonicalWidth/
  // canonicalHeight/canvasWidth lleguen tal cual a obtenerPlanchaPng — un
  // swap de canonical<->canvas hubiera pasado los 7 tests de arriba igual,
  // que es exactamente la clase de confusión que causó el bug de
  // CRITICAL 1 del lado del contenido.
  it('pide la plancha al caché con canonicalWidth/canonicalHeight/canvasWidth/cacheDir tal cual, sin cruzarlos', async () => {
    (planchaCacheModule.obtenerPlanchaPng as jest.Mock).mockClear();
    await construirPasos(base);
    expect(planchaCacheModule.obtenerPlanchaPng).toHaveBeenCalledWith({
      capas: [fondo],
      canonicalWidth: base.canonicalWidth,
      canonicalHeight: base.canonicalHeight,
      canvasWidth: base.canvasWidth,
      cacheDir: base.cacheDir,
    });
  });

  it('devuelve los temporales para que el llamador los borre', async () => {
    const { tempFilePaths } = await construirPasos(base);
    expect(tempFilePaths.length).toBeGreaterThan(0);
    // El PNG de la plancha NO es temporal: vive en el caché.
    expect(tempFilePaths).not.toContain('/cache/plancha.png');
  });

  // CRITICAL 1 (revisión de Task 9): escalarCapaTexto redondea x/y/w/h cada
  // uno por separado (Math.round independiente). Sumar y+h YA ESCALADOS
  // (como hacía este archivo antes del fix) no es lo mismo, en general,
  // que escalar la suma canónica una sola vez — round(a)+round(b) puede
  // diferir de round(a+b). Estos números son el par real medido en la
  // revisión: Radar Illimani vertical (canonicalWidth 1080, text_x 65,
  // text_y 1535, font_size 52 → altoDeCaja(2,52)=124 → y=1411,h=124) a
  // canvasWidth=720 (scale=2/3, un 720×1280 de entrada perfectamente
  // ordinario, no un edge case):
  //   roto:    round(1411·⅔) + round(124·⅔) = 941 + 83  = 1024
  //   correcto: round((1411+124)·⅔) = round(1535·⅔)     = 1023  (= scaled.textYPx histórico)
  // Este test falla contra el código de antes del fix (yPx=1024) y pasa
  // contra zonaYExacta (yPx=1023).
  it('zonaYPx del título coincide con el histórico a una escala ≠ 1 donde redondear y/h por separado divergía', async () => {
    const tituloEscala: Capa = {
      ...titulo,
      x: 65,
      y: 1411,
      w: 950,
      h: 124,
      anchor: 'abajo',
    };
    const { pasos } = await construirPasos({
      ...base,
      capas: [contenido, fondo, tituloEscala],
      canvasWidth: 720,
      canvasHeight: 1280,
    });
    const paso = pasos.find(esPasoDeTexto);
    expect(paso).toBeDefined();
    expect(paso!.zona.yPx).toBe(1023);
  });

  // Mismo mecanismo, anchor 'arriba' (bajada con subtitle_anchor ausente,
  // o título con title_anchor:'arriba'): acá el fix no cambia nada frente
  // al código viejo (no hay suma, solo round(y·scale) de un lado y del
  // otro), pero lo dejamos explícito para no asumir "arriba" a ciegas.
  it('zonaYPx con anchor arriba es round(y·scale) a la misma escala ≠ 1', async () => {
    const tituloArriba: Capa = {
      ...titulo,
      x: 65,
      y: 1411,
      w: 950,
      h: 124,
      anchor: 'arriba',
    };
    const { pasos } = await construirPasos({
      ...base,
      capas: [contenido, fondo, tituloArriba],
      canvasWidth: 720,
      canvasHeight: 1280,
    });
    const paso = pasos.find(esPasoDeTexto);
    expect(paso!.zona.yPx).toBe(Math.round(1411 * (2 / 3)));
  });

  // Minor ruled INTO Task 9: la mitad "esto realmente arma una placa" de la
  // garantía de interlineado. Sin `interlineado` (title_lh), resolverPlaca
  // devuelve undefined y el título cae al modo simple (un solo drawtext) en
  // silencio — acá se prueba con los 5 campos de placa completos MÁS
  // interlineado, y se confirma que el resultado usa el modo placa
  // (`placaLineas`, no `textFilePath`/`xPx`/`yPx` de nivel superior).
  it('con placa e interlineado completos, arma el título en modo placa (placaLineas)', async () => {
    const tituloConPlaca: Capa = {
      ...titulo,
      placa: 'caja',
      placa_color: '#000000',
      placa_alfa: 200,
      placa_pad: 10,
      placa_alto: 70,
      interlineado: 60,
    };
    const { pasos } = await construirPasos({
      ...base,
      capas: [contenido, fondo, tituloConPlaca],
    });
    const paso = pasos.find(esPasoDeTexto);
    expect(paso!.zona.placaLineas).toBeDefined();
    expect(paso!.zona.placaLineas!.length).toBeGreaterThan(0);
    expect(paso!.zona.textFilePath).toBeUndefined();
  });

  // Regresión: `lineasBudget: capa.lineas` (crudo) dejaba que un
  // `lineas: null` persistido (Task 5) llegara tal cual a wrapTextToFit —
  // un default de parámetro de JS solo sustituye `undefined`, nunca
  // `null`, así que `heightBudgetPx = null * fontSizePx` se evaluaba a 0 y
  // el presupuesto de 2 líneas quedaba inalcanzable: la fuente se achicaba
  // hasta el piso absoluto (34px) en vez de 47px, el resultado real con el
  // presupuesto por default. `lineas: undefined` (ausente del todo) SÍ
  // pasaba por el mismo camino que hoy (ambos casos deberían dar 47px) —
  // este test falla contra el código de antes del fix (34 vs 47) y pasa
  // contra `capa.lineas ?? undefined`.
  it('lineas:null en el título da el mismo fontSizePx que lineas ausente, no el piso de null*fontSizePx=0', async () => {
    const tituloConNull: Capa = { ...titulo, lineas: null as unknown as undefined };
    const textoQueFuerzaAchique = 'Palabra '.repeat(8);

    const conNull = await construirPasos({
      ...base,
      capas: [contenido, fondo, tituloConNull],
      texto: textoQueFuerzaAchique,
    });
    const conAusente = await construirPasos({
      ...base,
      capas: [contenido, fondo, titulo],
      texto: textoQueFuerzaAchique,
    });

    const pasoNull = conNull.pasos.find(esPasoDeTexto);
    const pasoAusente = conAusente.pasos.find(esPasoDeTexto);
    expect(pasoNull!.zona.fontSizePx).toBe(pasoAusente!.zona.fontSizePx);
    expect(pasoNull!.zona.fontSizePx).toBe(47);
    expect(pasoNull!.zona.fontSizePx).not.toBe(34); // el piso de la falla, explícito
  });

  describe('capas animadas', () => {
    const logoAnimado = (animacion: unknown): Capa =>
      ({ ...fondo, id: 'logo-anim', animacion }) as Capa;

    it('emite un paso animado con el fade sobre el alfa', async () => {
      const { pasos } = await construirPasos({
        ...base,
        capas: [contenido, logoAnimado({ entrada: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 500 } }), titulo],
        duracionClipS: 4,
      });

      const animado = pasos.find((p) => p.tipo === 'plancha_animada');
      expect(animado).toBeDefined();
      expect((animado as { filtros: string[] }).filtros).toContain(
        'fade=t=in:st=0:d=0.5:alpha=1',
      );
    });

    // DISCRIMINANTE de que el recorte esta CONECTADO: si se emitiera la
    // duracion pedida en vez de la recortada, este seria d=9 y no d=4.
    it('usa la duración recortada contra el clip, no la pedida', async () => {
      const { pasos } = await construirPasos({
        ...base,
        capas: [contenido, logoAnimado({ entrada: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 9000 } }), titulo],
        duracionClipS: 4,
      });

      const animado = pasos.find((p) => p.tipo === 'plancha_animada');
      expect((animado as { filtros: string[] }).filtros).toContain(
        'fade=t=in:st=0:d=4:alpha=1',
      );
    });

    it('sin duración de clip la capa se superpone quieta', async () => {
      const { pasos } = await construirPasos({
        ...base,
        capas: [contenido, logoAnimado({ entrada: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 500 } }), titulo],
        duracionClipS: undefined,
      });

      expect(pasos.some((p) => p.tipo === 'plancha_animada')).toBe(false);
      expect(pasos.some((p) => p.tipo === 'plancha')).toBe(true);
    });

    it('en un render de foto no emite ningún paso animado', async () => {
      const { pasos } = await construirPasos({
        ...base,
        esImagen: true,
        capas: [contenido, logoAnimado({ entrada: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 500 } }), titulo],
        duracionClipS: 4,
      });

      expect(pasos.some((p) => p.tipo === 'plancha_animada')).toBe(false);
    });
  });

  describe('animación de texto dinámico', () => {
    const tituloAnimado = (animacion: unknown): Capa =>
      ({ ...titulo, animacion }) as Capa;

    it('emite la expresión de alfa en la zona', async () => {
      const { pasos } = await construirPasos({
        ...base,
        capas: [contenido, fondo, tituloAnimado({ entrada: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 500 } })],
        duracionClipS: 4,
      });

      const texto = pasos.find((p) => p.tipo === 'texto') as { zona: { animacion?: { alpha?: string } } };
      expect(texto.zona.animacion?.alpha).toBeDefined();
    });

    // EL test que protege la trampa central del diseño: la animación desplaza
    // la posición YA RESUELTA. Si alguien recalculara la geometría dentro del
    // camino animado, la x/y del titular dejaría de coincidir con la del mismo
    // titular sin animar.
    it('no altera la geometría resuelta del titular', async () => {
      const sinAnimar = await construirPasos({
        ...base,
        capas: [contenido, fondo, titulo],
        duracionClipS: 4,
      });
      const animado = await construirPasos({
        ...base,
        capas: [contenido, fondo, tituloAnimado({ entrada: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 500 } })],
        duracionClipS: 4,
      });

      const zonaDe = (r: typeof sinAnimar) => {
        const paso = r.pasos.find((p) => p.tipo === 'texto') as unknown as {
          zona: Record<string, unknown>;
        };
        const { animacion: _ignorada, ...resto } = paso.zona;
        return resto;
      };

      expect(zonaDe(animado)).toEqual(zonaDe(sinAnimar));
    });

    it('en un render de foto la zona sale sin animación', async () => {
      const { pasos } = await construirPasos({
        ...base,
        esImagen: true,
        capas: [contenido, fondo, tituloAnimado({ entrada: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 500 } })],
        duracionClipS: 4,
      });

      const texto = pasos.find((p) => p.tipo === 'texto') as { zona: { animacion?: unknown } };
      expect(texto.zona.animacion).toBeUndefined();
    });
  });
});
