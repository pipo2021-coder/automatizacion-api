import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { TemplateRegistry } from './template-registry';
import { construirHtml, ContextoPortada, NotaParaRender, limpiarMarcasDeMarkdown } from './html-builder';

const FECHA_ANCLA = new Date('2026-07-30T12:00:00Z'); // jueves, ver fecha.util.spec.ts

function indicadoresBase() {
  return { dolar: 'Bs 11,80', ufv: '2,68', clima: '19°/-3°' };
}

function logoDataUrisBase() {
  return {
    logo: 'data:image/svg+xml;base64,AAAA',
    logo_blanco: 'data:image/svg+xml;base64,BBBB',
  };
}

function contextoBase(notas: NotaParaRender[]): ContextoPortada {
  return {
    nombre_pagina: 'Radar Illimani',
    url: 'www.radarillimani.test',
    whatsapp: '+591 700 00000',
    fecha: FECHA_ANCLA,
    indicadores: indicadoresBase(),
    notas,
    logoDataUris: logoDataUrisBase(),
  };
}

// Los indicadores que suma el documento editorial ("Indicadores fijos"):
// fuente y fecha del dólar, paralelo opcional, UFV apagable y pronóstico
// semanal. Todos opcionales en el tipo — lo que se prueba acá es qué llega al
// template cuando el llamador NO los manda, que es el caso de todo código
// anterior a este cambio.
describe('construirHtml — indicadores del documento editorial', () => {
  let registry: TemplateRegistry;

  beforeAll(() => {
    registry = new TemplateRegistry();
  });

  function contextoConIndicadores(extra: Record<string, unknown>): ContextoPortada {
    return {
      nombre_pagina: 'Radar Illimani',
      url: 'www.radarillimani.test',
      whatsapp: '',
      fecha: FECHA_ANCLA,
      indicadores: { ...indicadoresBase(), ...extra },
      notas: [],
      logoDataUris: logoDataUrisBase(),
    };
  }

  // La UFV se apaga desde el singleton de indicadores ("se incorpora según la
  // coyuntura"), pero un contexto que no trae el campo tiene que seguir
  // pintándola: si no, apagarla sería el comportamiento por omisión.
  it('sin mostrar_ufv en el contexto, la UFV se sigue mostrando', () => {
    const template = registry.resolver('radar-illimani');
    const html = construirHtml(contextoConIndicadores({}), template);

    expect(html).toContain(indicadoresBase().ufv);
  });

  it('con mostrar_ufv en false el template puede esconderla', () => {
    const template = registry.resolver('radar-illimani');
    const html = construirHtml(contextoConIndicadores({ mostrar_ufv: false }), template);

    expect(html).not.toContain(`UFV</small><b>${indicadoresBase().ufv}`);
  });

  it('imprime la fuente y la fecha del dólar cuando vienen', () => {
    const template = registry.resolver('radar-illimani');
    const html = construirHtml(
      contextoConIndicadores({ dolar_fuente: 'BCB', dolar_actualizado: '6 ago' }),
      template,
    );

    expect(html).toContain('BCB');
    expect(html).toContain('6 ago');
  });

  it('imprime la tira del pronóstico semanal', () => {
    const template = registry.resolver('radar-illimani');
    const html = construirHtml(
      contextoConIndicadores({
        clima_semana: [
          { dia: 'JUE', max: 15, min: -1, estado: 'Sol' },
          { dia: 'VIE', max: 16, min: 0, estado: 'Lluvia' },
        ],
      }),
      template,
    );

    expect(html).toContain('JUE');
    expect(html).toContain('VIE');
    expect(html).toContain('Lluvia');
  });
});

describe('construirHtml', () => {
  let registry: TemplateRegistry;
  let imagenTmpPath: string;

  beforeAll(() => {
    // Fixture real de imagen en disco (1x1 PNG mínimo) para probar la
    // conversión a data URI sin depender de ningún asset del proyecto.
    imagenTmpPath = path.join(os.tmpdir(), `html-builder-spec-${Date.now()}.png`);
    const pngMinimo = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );
    fs.writeFileSync(imagenTmpPath, pngMinimo);
  });

  afterAll(() => {
    fs.rmSync(imagenTmpPath, { force: true });
  });

  beforeEach(() => {
    registry = new TemplateRegistry();
  });

  describe('radar-illimani (template real, 11 slots)', () => {
    it('arma el HTML completo con textos, fecha e imágenes, sin placeholders sin resolver', () => {
      const template = registry.resolver('radar-illimani');
      const notas: NotaParaRender[] = [
        {
          posicion: 1,
          textos: {
            titulo: 'Titular de la nota principal',
            resumen: 'Resumen de la nota principal',
            desglose: 'Desglose largo de la nota principal con varios datos.',
          },
        },
        {
          posicion: 2,
          textos: {
            titulo: 'Nota central con foto',
            resumen: 'Resumen de la nota central',
            desglose: 'Desglose de la nota central.',
          },
          imagenPath: '/ruta/que/no/existe.jpg',
          categoria: 'política',
        },
        {
          posicion: 9,
          textos: { titulo: 'Teaser con foto real' },
          imagenPath: imagenTmpPath,
          categoria: 'espectáculos',
        },
      ];

      const html = construirHtml(contextoBase(notas), template);

      expect(html).toContain('Titular de la nota principal');
      expect(html).toContain('Resumen de la nota principal');
      expect(html).toContain('Nota central con foto');
      expect(html).toContain('Teaser con foto real');
      expect(html).toContain('jueves 30 de julio de 2026');
      expect(html).toContain('Radar Illimani');
      expect(html).not.toContain('{{');
    });

    it('capitaliza la categoría de la nota', () => {
      const template = registry.resolver('radar-illimani');
      const notas: NotaParaRender[] = [
        { posicion: 9, textos: { titulo: 'Teaser' }, categoria: 'política' },
      ];

      const html = construirHtml(contextoBase(notas), template);

      expect(html).toContain('Política');
      expect(html).not.toContain('>política<');
    });

    it('una imagen inexistente no rompe el render (data URI queda ausente, sin excepción)', () => {
      const template = registry.resolver('radar-illimani');
      const notas: NotaParaRender[] = [
        {
          posicion: 9,
          textos: { titulo: 'Teaser sin imagen real' },
          imagenPath: '/ruta/inexistente/foto.jpg',
        },
      ];

      expect(() => construirHtml(contextoBase(notas), template)).not.toThrow();
      const html = construirHtml(contextoBase(notas), template);
      expect(html).not.toContain('data:image/jpeg');
    });

    it('escapa un título con <script> (protección default de Handlebars)', () => {
      const template = registry.resolver('radar-illimani');
      const notas: NotaParaRender[] = [
        {
          posicion: 1,
          textos: {
            titulo: '<script>alert(1)</script>',
            resumen: 'r',
            desglose: 'd',
          },
        },
      ];

      const html = construirHtml(contextoBase(notas), template);

      expect(html).not.toContain('<script>alert(1)</script>');
      expect(html).toContain('&lt;script&gt;');
    });

    it('un slot sin nota asignada queda con strings vacíos, sin dejar el hbs a medio resolver', () => {
      const template = registry.resolver('radar-illimani');

      const html = construirHtml(contextoBase([]), template);

      expect(html).not.toContain('{{');
      expect(html).not.toContain('undefined');
      expect(html).not.toContain('null');
    });
  });

  describe('de-la-ceja (template real, 6 slots, decks en array)', () => {
    it('renderiza las 3 bajadas del array decks del slot 1', () => {
      const template = registry.resolver('de-la-ceja');
      const notas: NotaParaRender[] = [
        {
          posicion: 1,
          textos: {
            titulo: 'Titular principal de De la Ceja',
            decks: ['Primera bajada', 'Segunda bajada', 'Tercera bajada'],
            kicker: 'ÚLTIMA HORA',
            tema: 'Tema del día sintético',
          },
        },
      ];

      const html = construirHtml(contextoBase(notas), template);

      expect(html).toContain('Titular principal de De la Ceja');
      expect(html).toContain('Primera bajada');
      expect(html).toContain('Segunda bajada');
      expect(html).toContain('Tercera bajada');
      expect(html).toContain('Tema del día sintético');
      expect(html).not.toContain('{{');
    });
  });

  describe('cocha-trending (template real, 8 slots, decks en array + teaser con foto)', () => {
    it('arma el HTML completo con las 4 tarjetas del sidebar, la foto grande y los decks del slot 1', () => {
      const template = registry.resolver('cocha-trending');
      const notas: NotaParaRender[] = [
        {
          posicion: 1,
          textos: {
            titulo: 'Titular principal de Cocha Trending',
            kicker: 'TENDENCIA',
            decks: ['Primera bajada cochabambina', 'Segunda bajada cochabambina'],
          },
        },
        {
          posicion: 2,
          textos: {
            titulo: 'Foto grande del día (sin uso directo, s2 usa titulo_banda)',
            titulo_banda: 'Foto grande del día',
            bajada: 'Bajada de la foto grande',
            caption: 'Pie de foto de la nota 2',
          },
          imagenPath: imagenTmpPath,
          categoria: 'comunidad',
        },
        {
          posicion: 3,
          textos: { chip: 'EL CRUCE DEL DÍA', titulo: 'Tarjeta violeta con foto', desc: 'Desc tarjeta 3' },
          imagenPath: imagenTmpPath,
        },
        {
          posicion: 4,
          textos: { chip: 'CHIP 4', titulo: 'Tarjeta 4', desc: 'Desc tarjeta 4' },
        },
        {
          posicion: 5,
          textos: { chip: 'CHIP 5', titulo: 'Tarjeta 5', desc: 'Desc tarjeta 5' },
        },
        {
          posicion: 6,
          textos: { chip: 'CHIP 6', titulo: 'Tarjeta 6', desc: 'Desc tarjeta 6' },
        },
        {
          posicion: 7,
          textos: { titulo: 'Teaser de cabecera' },
          imagenPath: imagenTmpPath,
          categoria: 'mundo',
        },
        {
          posicion: 8,
          textos: { chip: 'DATO DEL DÍA', titulo: 'Banner con cifra fuerte' },
        },
      ];

      const html = construirHtml(contextoBase(notas), template);

      expect(html).toContain('Titular principal de Cocha Trending');
      expect(html).toContain('Primera bajada cochabambina');
      expect(html).toContain('Segunda bajada cochabambina');
      expect(html).toContain('Foto grande del día');
      expect(html).toContain('Tarjeta violeta con foto');
      expect(html).toContain('Tarjeta 6');
      expect(html).toContain('Teaser de cabecera');
      expect(html).toContain('Banner con cifra fuerte');
      expect(html).toContain('jueves 30 de julio de 2026');
      expect(html).not.toContain('{{');
    });

    it('un slot sin nota asignada queda con strings vacíos, sin dejar el hbs a medio resolver', () => {
      const template = registry.resolver('cocha-trending');

      const html = construirHtml(contextoBase([]), template);

      expect(html).not.toContain('{{');
      expect(html).not.toContain('undefined');
      expect(html).not.toContain('null');
    });
  });

  describe('oriente-noticias (template real, 9 slots, bajada a 3 columnas + indicadores)', () => {
    it('arma el HTML completo con las 3 bajadas, la foto gigante y los indicadores', () => {
      const template = registry.resolver('oriente-noticias');
      const notas: NotaParaRender[] = [
        {
          posicion: 1,
          textos: {
            titulo: 'Titular principal de Oriente Noticias',
            kicker: 'CRISIS JUDICIAL.',
            subtitulo: 'SUBTÍTULO EN MAYÚSCULAS',
            bajada_lead: 'Bajada lead ancha de la nota principal',
            bajada_col2: 'Bajada columna 2',
            bajada_col3: 'Bajada columna 3',
          },
        },
        {
          posicion: 2,
          textos: {
            barra: 'BARRA DORADA',
            titulo: 'Titular de la foto gigante',
            parrafo: 'Párrafo de la caja blanca sobre la foto gigante',
          },
          imagenPath: imagenTmpPath,
        },
        {
          posicion: 3,
          textos: { chip: 'CHIP VERDE', titulo: 'Nota relacionada', linea: 'Línea de la caja verde' },
        },
        {
          posicion: 4,
          textos: { titulo: 'Teaser grande con foto', desc: 'Desc del teaser grande' },
          imagenPath: imagenTmpPath,
          categoria: 'deportes',
        },
        {
          posicion: 5,
          textos: { titulo: 'Teaser 2', desc: 'Desc teaser 2' },
          categoria: 'economía',
        },
        {
          posicion: 6,
          textos: { titulo: 'Teaser 3', desc: 'Desc teaser 3' },
          categoria: 'agro',
        },
      ];

      const html = construirHtml(contextoBase(notas), template);

      expect(html).toContain('Titular principal de Oriente Noticias');
      expect(html).toContain('Bajada lead ancha de la nota principal');
      expect(html).toContain('Bajada columna 2');
      expect(html).toContain('Bajada columna 3');
      expect(html).toContain('Titular de la foto gigante');
      expect(html).toContain('Nota relacionada');
      expect(html).toContain('Teaser grande con foto');
      expect(html).toContain(indicadoresBase().dolar);
      expect(html).toContain(indicadoresBase().ufv);
      // El clima del día ya no sale suelto: el recuadro del dólar que había en
      // la fila de teasers pasó a ser una noticia (este template necesitaba
      // llegar al mínimo de 9), y los indicadores fijos viven en la franja.
      expect(html).toContain('DÓLAR');
      expect(html).toContain('jueves 30 de julio de 2026');
      expect(html).not.toContain('{{');
    });

    it('un slot sin nota asignada queda con strings vacíos, sin dejar el hbs a medio resolver', () => {
      const template = registry.resolver('oriente-noticias');

      const html = construirHtml(contextoBase([]), template);

      expect(html).not.toContain('{{');
      expect(html).not.toContain('undefined');
      expect(html).not.toContain('null');
    });
  });

  describe('mineria-40-oruro (template real, 13 slots, arquetipo pizarra)', () => {
    it('arma el HTML con el dato de titular, la pizarra del slot 1 y los indicadores', () => {
      const template = registry.resolver('mineria-40-oruro');
      const notas: NotaParaRender[] = [
        {
          posicion: 1,
          textos: {
            dato: '$us 20.000 millones',
            titulo: 'Carangas abre una nueva era para la minería orureña',
            subtitulo: 'El yacimiento proyecta ese ingreso en 19 años de vida útil',
            desglose: 'Desglose a cuatro columnas de la nota pizarra.',
            oreja_izquierda: 'La casiterita del Posokoni presenta leyes de 40% a 50%.',
            pizarra_1_rotulo: 'ESTAÑO · LEY POSOKONI',
            pizarra_1_valor: '40–50%',
            pizarra_2_rotulo: 'CARANGAS · VIDA ÚTIL',
            pizarra_2_valor: '19 años',
          },
        },
        {
          posicion: 2,
          textos: {
            titulo: 'El juqueo se dispara en Huanuni',
            desglose: 'Desglose central a dos columnas.',
            caption: 'Interior de mina en Huanuni. FOTO: LA PATRIA',
          },
          imagenPath: imagenTmpPath,
        },
        { posicion: 3, textos: { kicker: 'Cumbre minera', titulo: 'Fedecomin exige un lugar', desc: 'Desc lateral 1' } },
        { posicion: 7, textos: { titulo: 'Litio: plan con Alemania', desc: 'Desc producción 1' } },
        { posicion: 10, textos: { titulo: 'El cuento del tío', desc: 'Desc ciudad 1' } },
      ];

      const html = construirHtml(contextoBase(notas), template);

      expect(html).toContain('$us 20.000 millones');
      expect(html).toContain('Carangas abre una nueva era');
      expect(html).toContain('ESTAÑO · LEY POSOKONI');
      expect(html).toContain('19 años');
      expect(html).toContain('La casiterita del Posokoni');
      expect(html).toContain('El juqueo se dispara en Huanuni');
      expect(html).toContain(indicadoresBase().dolar);
      expect(html).toContain(indicadoresBase().ufv);
      expect(html).toContain('jueves 30 de julio de 2026');
      expect(html).not.toContain('{{');
    });

    it('un slot sin nota asignada queda con strings vacíos, sin dejar el hbs a medio resolver', () => {
      const template = registry.resolver('mineria-40-oruro');

      const html = construirHtml(contextoBase([]), template);

      expect(html).not.toContain('{{');
      expect(html).not.toContain('undefined');
      expect(html).not.toContain('null');
    });
  });

  // Rehecho el 2026-08-05 sobre la estructura de La Prensa: 6 slots en vez de
  // 13, con la franja de servicio (dólar/UFV/clima) fuera de los espacios de
  // noticia. El test viejo cubría la "encajonada" de rótulos apareados, un
  // bloque que ya no existe.
  describe('soy-paceno (template real, 11 slots, brief editorial del usuario)', () => {
    it('arma la principal, los bloques temáticos y la franja de servicio', () => {
      const template = registry.resolver('soy-paceno');
      const notas: NotaParaRender[] = [
        { posicion: 1, textos: { titulo: 'TITULAR CENTRAL', bajada: 'Bajada de la principal.' }, imagenPath: imagenTmpPath },
        { posicion: 6, textos: { titulo: 'Breve de una linea' } },
        { posicion: 2, textos: { titulo: 'Segunda nota', texto: 'Texto de la secundaria.' }, imagenPath: imagenTmpPath },
      ];

      const html = construirHtml(contextoBase(notas), template);

      expect(html).toContain('Breve de una linea');
      expect(html).toContain('TITULAR CENTRAL');
      expect(html).toContain('Bajada de la principal.');
      expect(html).toContain('Texto de la secundaria.');
      // La franja de servicio no depende de ninguna nota.
      expect(html).toContain(indicadoresBase().dolar);
      // El clima del DÍA ya no se imprime suelto: el documento editorial pide
      // el pronóstico semanal, y este template lo saca de `clima_semana` (vacío
      // en este contexto de prueba). Lo que tiene que seguir estando es el
      // dólar, que el documento exige en las 20 portadas.
      expect(html).toContain('DÓLAR');
      expect(html).not.toContain('{{');
    });

    it('un slot sin nota asignada queda con strings vacíos, sin dejar el hbs a medio resolver', () => {
      const template = registry.resolver('soy-paceno');

      const html = construirHtml(contextoBase([]), template);

      expect(html).not.toContain('{{');
      expect(html).not.toContain('undefined');
      expect(html).not.toContain('null');
    });
  });

  describe('voces-de-moxos (template real, 9 slots, sinplaca con tramos <em> y recuadro inserto)', () => {
    it('respeta el <em> del titular (triple-stache) y muestra el inserto solo si la 2da nota tiene foto', () => {
      const template = registry.resolver('voces-de-moxos');
      const notas: NotaParaRender[] = [
        {
          posicion: 1,
          textos: {
            titulo: 'La Ichapekene Piesta <em>enciende Moxos</em>',
            deck: '— En el corazón de la Amazonía revive el <b>mito fundacional</b> mojeño.',
            inset_caption: 'La presentación del Plan de Salvaguardia.',
            cinta_etiqueta: 'PATRIMONIO VIVO',
            cinta_dato: 'Declarada Patrimonio Cultural Inmaterial de la Humanidad',
            cinta_lugar: 'San Ignacio de Moxos',
          },
          imagenPath: imagenTmpPath,
        },
        {
          posicion: 2,
          textos: { kicker: 'SALVAGUARDA', titulo: 'Bolivia estrena su primer plan', bajada: 'Bajada del bloque 2.' },
          imagenPath: imagenTmpPath,
        },
        // titulo lo exige el tipo TextosNota aunque este slot no lo pinte
        // (el hbs solo usa bajada_dia).
        { posicion: 9, textos: { titulo: '', bajada_dia: '<b>Hoy:</b> la fiesta vuelve a encender San Ignacio.' } },
      ];

      const html = construirHtml(contextoBase(notas), template);

      expect(html).toContain('<em>enciende Moxos</em>');
      expect(html).toContain('<b>mito fundacional</b>');
      expect(html).toContain('<b>Hoy:</b>');
      expect(html).toContain('La presentación del Plan de Salvaguardia.');
      expect(html).toContain('PATRIMONIO VIVO');
      expect(html).not.toContain('{{');
    });

    it('sin foto en la 2da nota el recuadro inserto no se pinta (guard #if)', () => {
      const template = registry.resolver('voces-de-moxos');
      const notas: NotaParaRender[] = [
        {
          posicion: 1,
          textos: {
            titulo: 'Titular principal',
            deck: 'Deck.',
            inset_caption: 'Caption que no debería verse',
            cinta_etiqueta: 'E',
            cinta_dato: 'D',
            cinta_lugar: 'L',
          },
          imagenPath: imagenTmpPath,
        },
      ];

      const html = construirHtml(contextoBase(notas), template);

      expect(html).not.toContain('Caption que no debería verse');
      expect(html).not.toContain('{{');
    });

    it('un slot sin nota asignada queda con strings vacíos, sin dejar el hbs a medio resolver', () => {
      const template = registry.resolver('voces-de-moxos');

      const html = construirHtml(contextoBase([]), template);

      expect(html).not.toContain('{{');
      expect(html).not.toContain('undefined');
      expect(html).not.toContain('null');
    });
  });

  describe('tarija-al-dia (template real: fila de casillas de calendario)', () => {
    // La fila de casillas es la firma del kit de Tarija al Día y NO sale del
    // redactor: la deriva el builder desde la fecha de la edición. Sin este
    // test, un template que itera `casillas` compila igual y renderiza la
    // fila VACÍA en producción — el compile-check de template-registry.spec
    // no lo detecta porque un {{#each}} sobre undefined no deja placeholder.
    it('pinta 6 casillas con exactamente una marcada como hoy', () => {
      const template = registry.resolver('tarija-al-dia');

      const html = construirHtml(contextoBase([]), template);

      const fila = /<span class="cal">([\s\S]*?)<\/span>\s*<\/div>/.exec(html);
      expect(fila).not.toBeNull();
      const casillas: string[] = fila![1].match(/<span class="[^"]*">\d+<\/span>/g) ?? [];
      expect(casillas).toHaveLength(6);
      expect(casillas.filter((c) => c.includes('hoy'))).toHaveLength(1);
      // FECHA_ANCLA es 2026-07-30 en America/La_Paz
      expect(fila![1]).toContain('class="hoy">30<');
    });
  });
});
// Salió impreso en 5 de las 20 portadas del 2026-08-12: la IA devuelve el
// texto con marcas de markdown y la portada las imprime tal cual.
describe('limpiarMarcasDeMarkdown', () => {
  it('saca las negritas que la IA deja en el texto', () => {
    expect(limpiarMarcasDeMarkdown('llevado a La Paz para su **custodia**')).toBe(
      'llevado a La Paz para su custodia',
    );
    expect(limpiarMarcasDeMarkdown('**más de 100 mil personas** marcharon')).toBe(
      'más de 100 mil personas marcharon',
    );
  });

  it('saca cursivas, guiones bajos y comillas de código', () => {
    expect(limpiarMarcasDeMarkdown('el *ministro* dijo')).toBe('el ministro dijo');
    expect(limpiarMarcasDeMarkdown('el __ministro__ dijo')).toBe('el ministro dijo');
    expect(limpiarMarcasDeMarkdown('el `ministro` dijo')).toBe('el ministro dijo');
  });

  it('respeta un asterisco que está ahí como signo, no como marca', () => {
    expect(limpiarMarcasDeMarkdown('Bs 30 * kilo')).toBe('Bs 30 * kilo');
  });

  it('limpia también los párrafos, que vienen como array', () => {
    expect(limpiarMarcasDeMarkdown(['uno **dos**', 'tres'])).toEqual(['uno dos', 'tres']);
  });

  it('deja pasar lo que no es texto', () => {
    expect(limpiarMarcasDeMarkdown(42)).toBe(42);
    expect(limpiarMarcasDeMarkdown(undefined)).toBeUndefined();
  });
});
