import mongoose from 'mongoose';
import { CapaContenido } from '../render/capas/capa.types';
import { OverlayFormat, Pagina, PaginaSchema } from './paginas.schema';
import {
  arrastrarPilaEditada,
  construirCapasDesdeFormato,
  sincronizarCapasDeFormatos,
} from './capas-desde-formato';

const formatoBase: OverlayFormat = {
  aspect_ratio: 'vertical',
  franja_svg_path: './assets/X/fondo-9x16.svg',
  logo_svg_path: './assets/X/logo-9x16.svg',
  canonical_width: 1080,
  canonical_height: 1920,
  text_x: 65,
  text_y: 1535,
  font_size: 52,
};

// Capa "vieja" plausible con la que sembrar un formato editado a mano —
// tipada de verdad (no un literal suelto), mismo criterio que
// linea-grafica.service.spec.ts.
function capaDePrueba(id: string): CapaContenido {
  return {
    id,
    nombre: id,
    visible: true,
    bloqueada: false,
    x: 0,
    y: 0,
    w: 1,
    h: 1,
    tipo: 'contenido',
    ajuste: 'contener',
  };
}

describe('construirCapasDesdeFormato', () => {
  it('arma la pila histórica: contenido, fondo, logo, título', () => {
    const capas = construirCapasDesdeFormato(formatoBase, './f.ttf', 'white');
    expect(capas.map((c) => c.tipo)).toEqual([
      'contenido',
      'imagen',
      'imagen',
      'titulo',
    ]);
  });

  it('el contenido ocupa el lienzo completo cuando no hay ventana', () => {
    const [contenido] = construirCapasDesdeFormato(
      formatoBase,
      './f.ttf',
      'white',
    );
    expect(contenido).toMatchObject({
      tipo: 'contenido',
      x: 0,
      y: 0,
      w: 1080,
      h: 1920,
      ajuste: 'contener',
    });
  });

  it('en un formato ventana el contenido toma el rect declarado', () => {
    const formato = {
      ...formatoBase,
      aspect_ratio: 'ventana_horizontal',
      ventana_x: 60,
      ventana_y: 500,
      ventana_w: 960,
      ventana_h: 540,
    } as OverlayFormat;
    const [contenido] = construirCapasDesdeFormato(formato, './f.ttf', 'white');
    expect(contenido).toMatchObject({
      x: 60,
      y: 500,
      w: 960,
      h: 540,
      ajuste: 'cubrir',
    });
  });

  it("con anchor 'abajo', y+h reproduce el text_y histórico", () => {
    const capas = construirCapasDesdeFormato(formatoBase, './f.ttf', 'white');
    const titulo = capas.find((c) => c.tipo === 'titulo')!;
    expect(titulo.y + titulo.h).toBe(1535);
    expect(titulo.x).toBe(65);
  });

  it("con anchor 'arriba', y reproduce el text_y histórico", () => {
    const formato = { ...formatoBase, title_anchor: 'arriba' } as OverlayFormat;
    const titulo = construirCapasDesdeFormato(formato, './f.ttf', 'white').find(
      (c) => c.tipo === 'titulo',
    )!;
    expect(titulo.y).toBe(1535);
  });

  it('sin title_w usa la derivación simétrica histórica', () => {
    const titulo = construirCapasDesdeFormato(
      formatoBase,
      './f.ttf',
      'white',
    ).find((c) => c.tipo === 'titulo')!;
    expect(titulo.w).toBe(1080 - 2 * 65);
  });

  it('con title_w usa el valor declarado', () => {
    const formato = { ...formatoBase, title_w: 800 } as OverlayFormat;
    const titulo = construirCapasDesdeFormato(formato, './f.ttf', 'white').find(
      (c) => c.tipo === 'titulo',
    )!;
    expect(titulo.w).toBe(800);
  });

  it('suma la capa de crédito solo cuando el formato la tiene', () => {
    const formato = {
      ...formatoBase,
      credito_svg_path: './assets/X/credito-9x16.svg',
    } as OverlayFormat;
    const capas = construirCapasDesdeFormato(formato, './f.ttf', 'white');
    expect(capas.filter((c) => c.tipo === 'imagen')).toHaveLength(3);
  });

  it('no crea bajada si el set de campos está incompleto', () => {
    const formato = { ...formatoBase, subtitle_y: 1700 } as OverlayFormat;
    const capas = construirCapasDesdeFormato(formato, './f.ttf', 'white');
    expect(capas.some((c) => c.tipo === 'bajada')).toBe(false);
  });

  it('crea bajada cuando los 3 campos están completos', () => {
    const formato = {
      ...formatoBase,
      subtitle_y: 1700,
      subtitle_font_size: 34,
      subtitle_font_color: '#ddd',
    } as OverlayFormat;
    const bajada = construirCapasDesdeFormato(formato, './f.ttf', 'white').find(
      (c) => c.tipo === 'bajada',
    );
    expect(bajada).toMatchObject({ y: 1700, tamano: 34, color: '#ddd' });
  });

  it('no crea chip si el set de campos está incompleto', () => {
    const formato = { ...formatoBase, chip_y: 200 } as OverlayFormat;
    expect(
      construirCapasDesdeFormato(formato, './f.ttf', 'white').some(
        (c) => c.tipo === 'chip',
      ),
    ).toBe(false);
  });

  it('el título hereda la fuente de la página cuando no tiene una propia', () => {
    const titulo = construirCapasDesdeFormato(
      formatoBase,
      './pagina.ttf',
      '#eee',
    ).find((c) => c.tipo === 'titulo')!;
    expect(titulo).toMatchObject({ fuente: './pagina.ttf', color: '#eee' });
  });

  // Nota de la Task 9: render.service.ts usa
  // `alturaPx: scaled.chipHPx ?? scaled.chipFontSizePx` — sin chip_h, la
  // altura del chip cae al tamaño de fuente. La migración tiene que
  // reproducir exactamente ese fallback en la capa (`h`), porque
  // construirPasos pasa `alturaPx: chip.h` directo, sin ningún fallback
  // propio del lado del render nuevo.
  it('sin chip_h, la altura del chip cae al font size del chip (fallback histórico)', () => {
    const formato = {
      ...formatoBase,
      chip_y: 200,
      chip_font_size: 28,
      chip_font_color: '#fff',
    } as OverlayFormat;
    const chip = construirCapasDesdeFormato(formato, './f.ttf', 'white').find(
      (c) => c.tipo === 'chip',
    )!;
    expect(chip.h).toBe(28);
  });

  // Task 8 (Step 4): el campo legacy del schema (`chip_relleno`) NO cambió
  // de nombre — solo el campo de la capa migrada, de `relleno` a
  // `relleno_color`. Si esta asignación quedara apuntando a la clave vieja
  // `relleno`, la capa migrada tendría AMBOS `relleno` (el color, huérfano —
  // `CapaChip` ya no declara ese campo) y ningún `relleno_color`, y
  // construir-pasos.ts leería `undefined` en silencio: el chip se
  // renderizaría sin píldora de fondo aunque la página tuviera un color
  // configurado.
  it('el color de relleno del chip migra de chip_relleno (legacy) a relleno_color (capa)', () => {
    const formato = {
      ...formatoBase,
      chip_y: 200,
      chip_font_size: 28,
      chip_font_color: '#fff',
      chip_relleno: '#101010',
    } as OverlayFormat;
    const chip = construirCapasDesdeFormato(formato, './f.ttf', 'white').find(
      (c) => c.tipo === 'chip',
    )!;
    expect(chip).toMatchObject({ relleno_color: '#101010' });
    expect(chip).not.toHaveProperty('relleno');
  });

  // Minor ruled INTO Task 9 (revisión): nada pinchaba que `interlineado` de
  // la capa de título cargara title_lh. resolverPlaca()
  // (render/capas/construir-pasos.ts) exige `capa.interlineado !==
  // undefined` para armar la placa — si este passthrough se rompiera, la
  // placa se desactivaría en silencio en TODO título con placa configurada,
  // y los 13 tests de arriba pasarían igual porque ninguno usa placa. Ver
  // también construir-pasos.spec.ts para la mitad "esto realmente arma una
  // placa" de esta garantía.
  it('interlineado de la capa de título lleva title_lh cuando el formato tiene placa configurada', () => {
    const formato = {
      ...formatoBase,
      title_lh: 60,
      title_placa_tipo: 'caja',
      title_placa_color: '#000000',
      title_placa_alfa: 200,
      title_placa_pad: 10,
      title_placa_alto: 70,
    } as OverlayFormat;
    const titulo = construirCapasDesdeFormato(formato, './f.ttf', 'white').find(
      (c) => c.tipo === 'titulo',
    )!;
    expect(titulo).toMatchObject({
      interlineado: 60,
      placa: 'caja',
      placa_color: '#000000',
      placa_alfa: 200,
      placa_pad: 10,
      placa_alto: 70,
    });
  });
});

describe('sincronizarCapasDeFormatos', () => {
  // Todas las rutas existen salvo las que el test nombre: así el "falla" es
  // siempre por el motivo que el test quiere, no por un asset de fixture.
  const todoExiste = { existeArchivo: () => true };

  function formatos(): OverlayFormat[] {
    return [
      { ...formatoBase, aspect_ratio: 'vertical' },
      {
        ...formatoBase,
        aspect_ratio: 'ventana_horizontal',
        // Assets propios: si los dos formatos compartieran ruta, "romper el
        // logo de uno" rompería los dos y el test no distinguiría el
        // todo-o-nada de un fallo global.
        franja_svg_path: './assets/X/fondo-ventana-16x9.svg',
        logo_svg_path: './assets/X/logo-ventana-16x9.svg',
        ventana_x: 0,
        ventana_y: 0,
        ventana_w: 960,
        ventana_h: 540,
      },
    ];
  }

  it('escribe la pila de cada formato', () => {
    const lista = formatos();
    const r = sincronizarCapasDeFormatos(lista, './f.ttf', 'white', todoExiste);

    expect(r.errores).toEqual([]);
    expect(r.escritos).toBe(2);
    expect(lista.every((f) => (f.capas?.length ?? 0) > 0)).toBe(true);
  });

  // La razón de ser del todo-o-nada: si un formato no valida, ninguno de sus
  // hermanos queda escrito. El test miraría bien igual con una escritura
  // parcial si solo comprobara `errores`, así que lo que se afirma es que
  // los OTROS formatos siguen sin capas.
  it('no escribe NADA si un solo formato no valida, y lo dice sobre el total', () => {
    const lista = formatos();
    const r = sincronizarCapasDeFormatos(lista, './f.ttf', 'white', {
      existeArchivo: (ruta) => ruta !== lista[1].logo_svg_path,
    });

    expect(r.errores).toHaveLength(1);
    expect(r.errores[0]).toContain('ventana_horizontal');
    expect(r.escritos).toBe(0);
    expect(r.candidatos).toBe(2);
    expect(lista[0].capas).toBeUndefined();
    expect(lista[1].capas).toBeUndefined();
  });

  it('omite los formatos que ya tienen pila (idempotencia de la migración)', () => {
    const lista = formatos();
    const yaMigrado = construirCapasDesdeFormato(lista[0], './f.ttf', 'white');
    lista[0].capas = yaMigrado;

    const r = sincronizarCapasDeFormatos(lista, './f.ttf', 'otro-color', {
      ...todoExiste,
      omitir: (f) => Boolean(f.capas && f.capas.length > 0),
    });

    expect(r.escritos).toBe(1);
    expect(r.candidatos).toBe(1);
    // El omitido conserva la pila que ya tenía, con su color viejo.
    expect(lista[0].capas).toBe(yaMigrado);
  });

  // La fuente y el color de la PÁGINA quedan copiados dentro de cada capa de
  // texto: si el helper no los propagara, un cambio a nivel página no se
  // vería en ningún render.
  it('propaga la fuente y el color de la página a las capas de texto', () => {
    const lista = formatos();
    sincronizarCapasDeFormatos(lista, './nueva.ttf', '#ff0000', todoExiste);

    for (const formato of lista) {
      const titulo = formato.capas!.find((c) => c.tipo === 'titulo') as {
        fuente: string;
        color: string;
      };
      expect(titulo.fuente).toBe('./nueva.ttf');
      expect(titulo.color).toBe('#ff0000');
    }
  });

  // Propiedad de seguridad de toda la fase 2 (Task 1): una pila que el
  // editor haya diseñado a mano no puede ser pisada por el rearmado
  // automático que dispara el .zip — ni siquiera cuando ese formato SÍ vino
  // tocado en la subida.
  it('saltea un formato con la pila editada a mano y no lo toca', () => {
    const editado = {
      ...formatoBase,
      capas: [{ id: 'a-mano' }],
      capas_editadas_en: new Date('2026-08-30T12:00:00Z'),
    } as OverlayFormat;
    const intacto = {
      ...formatoBase,
      aspect_ratio: 'horizontal',
    } as OverlayFormat;
    const lista = [editado, intacto];

    const resultado = sincronizarCapasDeFormatos(
      lista,
      './f.ttf',
      'white',
      todoExiste,
    );

    expect(resultado.errores).toEqual([]);
    expect(resultado.escritos).toBe(1);
    // El salteado no cuenta como candidato — mismo trato que `omitir`: no
    // es que se haya "intentado y fallado", es que nunca se tocó. Sin esta
    // aserción, la cuenta podría derivar (ej. contar el salteado como
    // candidato también) sin que ningún test se diera cuenta.
    expect(resultado.candidatos).toBe(1);
    expect(lista[0].capas).toEqual([{ id: 'a-mano' }]);
    expect(lista[1].capas).toBeDefined();
  });

  it('informa qué formatos salteó, para que el llamador pueda avisar', () => {
    const editado = {
      ...formatoBase,
      capas: [{ id: 'a-mano' }],
      capas_editadas_en: new Date('2026-08-30T12:00:00Z'),
    } as OverlayFormat;

    const resultado = sincronizarCapasDeFormatos(
      [editado],
      './f.ttf',
      'white',
      todoExiste,
    );

    expect(resultado.salteadosPorEdicion).toEqual(['vertical']);
  });
});

describe('arrastrarPilaEditada', () => {
  // I2 de la revisión de Task 1: `importar-arquetipos.ts` reconstruye
  // `overlay_formats` entero desde el paquete de diseño, con objetos planos
  // nuevos que no traen `capas` ni `capas_editadas_en`. Sin este arrastre,
  // la pila editada a mano se pierde ANTES de que el guard de
  // `sincronizarCapasDeFormatos` llegue a verla — el reemplazo del array
  // pasa antes de esa llamada.
  it('arrastra capas y capas_editadas_en del existente cuando está editado a mano', () => {
    const existente = {
      ...formatoBase,
      capas: [capaDePrueba('a-mano')],
      capas_editadas_en: new Date('2026-08-30T12:00:00Z'),
    } as OverlayFormat;
    // El objeto "nuevo" que arma el script a partir del paquete de diseño —
    // con un fondo distinto, para poder distinguir "se conservó la pila"
    // de "se conservó TODO el formato viejo, arrastre incluido".
    const nuevo = {
      ...formatoBase,
      franja_svg_path: './paquete-nuevo/fondo.svg',
    };

    const resultado = arrastrarPilaEditada(nuevo, existente);

    expect(resultado.capas).toEqual([capaDePrueba('a-mano')]);
    expect(resultado.capas_editadas_en).toEqual(existente.capas_editadas_en);
    // El resto sigue siendo el del paquete nuevo: arrastrar la pila no
    // significa ignorar el resto de la actualización (franja, logo, texto).
    expect(resultado.franja_svg_path).toBe('./paquete-nuevo/fondo.svg');
  });

  it('no toca nada cuando el existente no tiene la pila editada a mano', () => {
    const existente = {
      ...formatoBase,
      capas: [capaDePrueba('auto')],
    } as OverlayFormat;
    const nuevo = {
      ...formatoBase,
      franja_svg_path: './paquete-nuevo/fondo.svg',
    };

    // No-op de verdad: mismo objeto de vuelta, no una copia — así un
    // cambio futuro que empiece a clonar "por las dudas" también se nota.
    expect(arrastrarPilaEditada(nuevo, existente)).toBe(nuevo);
  });

  it('no toca nada cuando el bucket no existía antes (formato nuevo del paquete)', () => {
    const nuevo = { ...formatoBase };

    expect(arrastrarPilaEditada(nuevo, undefined)).toBe(nuevo);
  });

  // La trampa real que este helper existe para evitar: `importar-arquetipos.ts`
  // arrastra el valor a un objeto PLANO y recién DESPUÉS reasigna
  // `pagina.overlay_formats` entero — el momento en que Mongoose castea cada
  // plano a un subdocumento NUEVO. Un objeto plano como fixture no puede
  // distinguir "se copió el valor" de "se copió una referencia que la
  // reasignación va a descartar" (la identidad sobrevive siempre en JS
  // puro); hace falta un documento de Mongoose real para que la diferencia
  // se pueda expresar, mismo criterio que `paginaDeMongoose` en
  // linea-grafica.service.spec.ts.
  it('la pila arrastrada sobrevive la reasignación real de overlay_formats (misma trampa que el .zip)', () => {
    const Model =
      (mongoose.models.PaginaSpecArrastrarPila as mongoose.Model<Pagina>) ??
      mongoose.model<Pagina>('PaginaSpecArrastrarPila', PaginaSchema);
    const pilaEditada = [capaDePrueba('a-mano')];
    const pagina = new Model({
      nombre: 'Pagina Test',
      fb_page_id: '123',
      font_path: './f.ttf',
      font_color: 'white',
      overlay_formats: [
        {
          ...formatoBase,
          capas: pilaEditada,
          capas_editadas_en: new Date('2026-08-30T12:00:00Z'),
        },
      ],
    });

    // El existente se lee del documento ANTES de tocar nada — igual que
    // `importar-arquetipos.ts` lo lee de `pagina.overlay_formats` antes de
    // su reasignación.
    const existente = pagina.overlay_formats[0];
    const nuevo = {
      ...formatoBase,
      franja_svg_path: './paquete-nuevo/fondo.svg',
    };
    const overlayFormatsNuevo = [arrastrarPilaEditada(nuevo, existente)];

    // Acá está el momento exacto de la trampa: se reemplaza el array
    // ENTERO por objetos planos. Con el bug puesto (arrastrarPilaEditada
    // sin implementar, o implementada mal) esto deja la pila editada a
    // mano completamente perdida — no hay ningún subdocumento viejo del
    // que rescatarla después de esta línea.
    pagina.overlay_formats = overlayFormatsNuevo;

    expect(pagina.overlay_formats[0].capas).toEqual(pilaEditada);
    expect(pagina.overlay_formats[0].capas_editadas_en).toEqual(
      new Date('2026-08-30T12:00:00Z'),
    );
    expect(pagina.overlay_formats[0].franja_svg_path).toBe(
      './paquete-nuevo/fondo.svg',
    );
  });
});
