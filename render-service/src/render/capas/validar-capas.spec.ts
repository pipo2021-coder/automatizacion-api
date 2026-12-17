import { Capa, CapaContenido, CapaTitulo } from './capa.types';
import { validarCapas } from './validar-capas';

const ctx = { existeArchivo: () => true };

const contenido: CapaContenido = {
  id: 'c1',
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

const imagen: Capa = {
  id: 'i0',
  nombre: 'Logo',
  visible: true,
  bloqueada: false,
  x: 0,
  y: 0,
  w: 1080,
  h: 1920,
  tipo: 'imagen',
  archivo: './assets/logo.svg',
  ajuste: 'contener',
};

const titulo: CapaTitulo = {
  id: 't1',
  nombre: 'Título',
  visible: true,
  bloqueada: false,
  x: 60,
  y: 1400,
  w: 960,
  h: 130,
  tipo: 'titulo',
  fuente: './assets/default/DejaVuSans-Bold.ttf',
  tamano: 52,
  color: 'white',
  anchor: 'abajo',
  align: 'izquierda',
};

describe('validarCapas', () => {
  it('acepta la pila mínima: contenido + título', () => {
    expect(validarCapas([contenido, titulo], ctx)).toEqual([]);
  });

  it('rechaza una pila sin capa de contenido', () => {
    const errores = validarCapas([titulo], ctx);
    expect(errores).toContainEqual(
      expect.stringContaining('exactamente una capa de contenido'),
    );
  });

  it('rechaza dos capas de contenido', () => {
    const otro: CapaContenido = { ...contenido, id: 'c2' };
    const errores = validarCapas([contenido, otro, titulo], ctx);
    expect(errores).toContainEqual(
      expect.stringContaining('exactamente una capa de contenido'),
    );
  });

  // Un diseño sin zona de titular es válido: el render recorre las capas que
  // existen y sin `titulo` no emite ese paso. La regla vieja lo rechazaba y
  // volvía imborrable esa capa en el editor, sin motivo técnico.
  it('acepta una pila sin título', () => {
    expect(validarCapas([contenido], ctx)).toEqual([]);
  });

  it('rechaza ids duplicados', () => {
    const errores = validarCapas([contenido, { ...titulo, id: 'c1' }], ctx);
    expect(errores).toContainEqual(expect.stringContaining('id duplicado'));
  });

  it('rechaza una imagen cuyo archivo no existe', () => {
    const capas: Capa[] = [
      contenido,
      titulo,
      {
        id: 'i1',
        nombre: 'Logo',
        visible: true,
        bloqueada: false,
        x: 0,
        y: 0,
        w: 1080,
        h: 1920,
        tipo: 'imagen',
        archivo: './assets/no-existe.svg',
        ajuste: 'contener',
      },
    ];
    const errores = validarCapas(capas, { existeArchivo: () => false });
    expect(errores).toContainEqual(
      expect.stringContaining('./assets/no-existe.svg'),
    );
  });

  it('rechaza un degradado con menos de dos stops', () => {
    const capas: Capa[] = [
      contenido,
      titulo,
      {
        id: 'f1',
        nombre: 'Franja',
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
          stops: [{ offset: 0, color: '#000' }],
        },
      },
    ];
    expect(validarCapas(capas, ctx)).toContainEqual(
      expect.stringContaining('entre 2 y 8 paradas'),
    );
  });

  function formaCon(stops: { offset: number; color: string }[]): Capa {
    return {
      id: 'f2', nombre: 'Franja', visible: true, bloqueada: false,
      x: 0, y: 1500, w: 1080, h: 420, tipo: 'forma',
      relleno: { modo: 'degradado', angulo: 90, stops },
    } as Capa;
  }

  it('rechaza un degradado con más de ocho stops', () => {
    const stops = Array.from({ length: 9 }, (_, i) => ({ offset: i / 8, color: '#000' }));
    expect(validarCapas([contenido, titulo, formaCon(stops)], ctx)).toContainEqual(
      expect.stringContaining('entre 2 y 8 paradas'),
    );
  });

  // Un SVG dibuja las paradas en el orden del documento: desordenadas producen
  // un degradado raro SIN ningún error. Se valida en vez de ordenar en silencio.
  it('rechaza stops con offset descendente', () => {
    const stops = [{ offset: 0.8, color: '#000' }, { offset: 0.2, color: '#fff' }];
    expect(validarCapas([contenido, titulo, formaCon(stops)], ctx)).toContainEqual(
      expect.stringContaining('ascendente'),
    );
  });

  it('rechaza un offset fuera del rango 0..1', () => {
    const stops = [{ offset: 0, color: '#000' }, { offset: 1.4, color: '#fff' }];
    expect(validarCapas([contenido, titulo, formaCon(stops)], ctx)).toContainEqual(
      expect.stringContaining('entre 0 y 1'),
    );
  });

  it('acepta ocho stops en orden ascendente', () => {
    const stops = Array.from({ length: 8 }, (_, i) => ({ offset: i / 7, color: '#000' }));
    expect(validarCapas([contenido, titulo, formaCon(stops)], ctx)).toEqual([]);
  });

  describe('animación', () => {
    const animar = (capa: Capa, animacion: unknown) =>
      ({ ...capa, animacion }) as unknown as Capa;

    it('acepta una animación válida en una capa gráfica', () => {
      const logo = animar(imagen, {
        entrada: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 500 },
      });
      expect(validarCapas([contenido, logo], ctx)).toEqual([]);
    });

    // La asimetría: en una capa de texto dinámico la animación SÍ va, los
    // efectos NO. Son dos campos parecidos con reglas opuestas.
    it('acepta animación en una capa de texto dinámico', () => {
      const t = animar(titulo, {
        entrada: { tipo: 'deslizar', desde: 'abajo', retardo_ms: 100, duracion_ms: 400 },
      });
      expect(validarCapas([contenido, t], ctx)).toEqual([]);
    });

    it('exige `desde` cuando la transición es deslizar', () => {
      const logo = animar(imagen, {
        entrada: { tipo: 'deslizar', retardo_ms: 0, duracion_ms: 500 },
      });
      expect(validarCapas([contenido, logo], ctx)).toContainEqual(
        expect.stringContaining('desde'),
      );
    });

    it('prohíbe `desde` cuando la transición es aparecer', () => {
      const logo = animar(imagen, {
        entrada: { tipo: 'aparecer', desde: 'abajo', retardo_ms: 0, duracion_ms: 500 },
      });
      expect(validarCapas([contenido, logo], ctx)).toContainEqual(
        expect.stringContaining('desde'),
      );
    });

    it('rechaza duración cero', () => {
      const logo = animar(imagen, {
        entrada: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 0 },
      });
      expect(validarCapas([contenido, logo], ctx)).toContainEqual(
        expect.stringContaining('duración'),
      );
    });

    it('rechaza un retardo negativo', () => {
      const logo = animar(imagen, {
        salida: { tipo: 'aparecer', retardo_ms: -1, duracion_ms: 300 },
      });
      expect(validarCapas([contenido, logo], ctx)).toContainEqual(
        expect.stringContaining('retardo'),
      );
    });

    it('la capa de contenido no se puede animar: es el video del usuario', () => {
      const c = animar(contenido, {
        entrada: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 300 },
      });
      expect(validarCapas([c], ctx)).toContainEqual(
        expect.stringContaining('contenido'),
      );
    });

    it('valida la salida además de la entrada', () => {
      const logo = animar(imagen, {
        entrada: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 300 },
        salida: { tipo: 'deslizar', retardo_ms: 0, duracion_ms: 300 },
      });
      expect(validarCapas([contenido, logo], ctx)).toContainEqual(
        expect.stringContaining('desde'),
      );
    });
  });

  it('rechaza una capa de contenido oculta', () => {
    const errores = validarCapas(
      [{ ...contenido, visible: false }, titulo],
      ctx,
    );
    expect(errores).toContainEqual(
      expect.stringContaining('no se puede ocultar'),
    );
  });

  it('rechaza una capa de texto con efectos: solo capas gráficas los renderizan', () => {
    const conEfectos = {
      ...titulo,
      efectos: {
        sombra: { dx: 2, dy: 2, desenfoque: 4, color: '#000', alfa: 0.5 },
      },
    } as unknown as Capa;
    expect(validarCapas([contenido, conEfectos], ctx)).toContainEqual(
      expect.stringContaining('capas gráficas'),
    );
  });

  // `opacidad` y `rotacion` están en CapaBase, o sea que el tipo las acepta
  // en cualquier capa — pero el render no las aplica en todas. Sin estas
  // reglas el documento se guarda y el render las ignora en silencio.
  //
  // La opacidad de TEXTO sí se aplica desde que `drawtext` la recibe por
  // `:alpha` (el mismo parámetro que ya usaba la animación), así que dejó de
  // ser un error. La de `contenido` sigue sin tener quién la dibuje.
  it('acepta opacidad en una capa de texto: drawtext la aplica por :alpha', () => {
    const conOpacidad: Capa = { ...titulo, opacidad: 0.5 };
    expect(validarCapas([contenido, conOpacidad], ctx)).toEqual([]);
  });

  it('rechaza opacidad en la capa de contenido: nadie la dibuja', () => {
    const conOpacidad: Capa = { ...contenido, opacidad: 0.5 };
    expect(validarCapas([conOpacidad, titulo], ctx)).toContainEqual(
      expect.stringContaining('opacidad'),
    );
  });

  it('rechaza rotación en la capa de contenido: solo las gráficas la aplican', () => {
    const rotado: Capa = { ...contenido, rotacion: 15 };
    expect(validarCapas([rotado, titulo], ctx)).toContainEqual(
      expect.stringContaining('rotación'),
    );
  });

  it('acepta opacidad y rotación en una capa gráfica', () => {
    const imagen: Capa = {
      id: 'i1',
      nombre: 'Logo',
      visible: true,
      bloqueada: false,
      x: 0,
      y: 0,
      w: 1080,
      h: 1920,
      tipo: 'imagen',
      archivo: './assets/logo.svg',
      ajuste: 'contener',
      opacidad: 0.5,
      rotacion: 15,
    };
    expect(validarCapas([contenido, titulo, imagen], ctx)).toEqual([]);
  });

  // Regla sin cobertura hasta ahora, y de las que más pesan: es la única
  // que impide guardar una pila cuya fuente no está en disco. El render la
  // pasa tal cual a `drawtext`, que falla con un error de FFmpeg crudo en
  // el render de otro, mucho después de la subida que lo causó.
  it('rechaza una capa de texto cuya fuente no existe en disco', () => {
    const errores = validarCapas([contenido, titulo], {
      existeArchivo: (ruta) => ruta !== titulo.fuente,
    });
    expect(errores).toContainEqual(
      expect.stringContaining('una fuente que no existe'),
    );
    expect(errores).toContainEqual(expect.stringContaining(titulo.fuente));
  });

  it('rechaza una capa texto_fijo cuya fuente no existe en disco', () => {
    const textoFijo: Capa = {
      id: 'tf1',
      nombre: 'Sello',
      visible: true,
      bloqueada: false,
      x: 10,
      y: 10,
      w: 200,
      h: 40,
      tipo: 'texto_fijo',
      texto: 'EN VIVO',
      fuente: './assets/no-existe.ttf',
      tamano: 24,
      color: 'white',
      align: 'izquierda',
    };
    expect(
      validarCapas([contenido, titulo, textoFijo], {
        existeArchivo: (ruta) => ruta !== './assets/no-existe.ttf',
      }),
    ).toContainEqual(expect.stringContaining('./assets/no-existe.ttf'));
  });
});
