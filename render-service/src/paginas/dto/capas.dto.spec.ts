import { plainToInstance } from 'class-transformer';
import { ValidationError, validateSync } from 'class-validator';
import { DocumentoCapasDto } from './capas.dto';

// Recorre el árbol de ValidationError ENTERO, sin tope de profundidad. La
// versión original (tres niveles fijos: capas -> item -> propiedad) dejaba
// afuera cualquier error más anidado — como el de un stop sin color dentro
// de `relleno.stops[i]`, o el de un validador atado a `relleno.modo` — y un
// DTO podía pasar por "protegido" cuando en realidad el test solo estaba
// ciego a un nivel más de anidamiento. Revisado en la revisión de código de
// esta tarea: usar el helper real, no reinventar uno más profundo pero
// igual de arbitrario.
function recolectarConstraints(errores: ValidationError[]): string[] {
  return errores.flatMap((e) => [
    ...Object.values(e.constraints ?? {}),
    ...recolectarConstraints(e.children ?? []),
  ]);
}

function validar(payload: unknown): string[] {
  const dto = plainToInstance(DocumentoCapasDto, payload);
  return recolectarConstraints(
    validateSync(dto, { whitelist: true, forbidNonWhitelisted: true }),
  );
}

const contenido = {
  id: 'c1', nombre: 'Video', visible: true, bloqueada: false,
  x: 0, y: 0, w: 1080, h: 1920, tipo: 'contenido', ajuste: 'contener',
};

const titulo = {
  id: 't1', nombre: 'Título', visible: true, bloqueada: false,
  x: 60, y: 1400, w: 960, h: 130, tipo: 'titulo',
  fuente: './f.ttf', tamano: 52, color: 'white',
  anchor: 'abajo', align: 'izquierda',
};

describe('DocumentoCapasDto', () => {
  it('acepta una pila mínima válida', () => {
    expect(validar({ capas: [contenido, titulo] })).toEqual([]);
  });

  // BUG REAL, encontrado el 2026-09-02 y medido contra producción: el render
  // usa `placa_alfa` como 0..255 (`plate-svg.ts`: fillOpacity = alfa/255) y
  // este DTO lo validaba `@Max(1)`. En la base hay 70 capas con
  // `placa_alfa: 255` — o sea que abrir uno de esos formatos en el editor y
  // guardarlo devolvía 400, sin haber tocado ese campo. El `alfa` de las
  // capas GRÁFICAS (relleno, stops, efectos) sí es 0..1: va derecho a
  // `fill-opacity` del SVG. Son dos escalas distintas y hay que respetarlas.
  it('acepta placa_alfa 255, que es el valor real de las 70 capas con placa en producción', () => {
    expect(
      validar({
        capas: [
          contenido,
          { ...titulo, placa: 'caja', placa_color: '#000', placa_alfa: 255, placa_pad: 10, placa_alto: 60 },
        ],
      }),
    ).toEqual([]);
  });

  it('rechaza un placa_alfa fuera de 0..255', () => {
    const errores = validar({ capas: [contenido, { ...titulo, placa_alfa: 256 }] });
    expect(errores.length).toBeGreaterThan(0);
  });

  it('rechaza un tipo de capa desconocido', () => {
    const errores = validar({ capas: [contenido, { ...titulo, tipo: 'humo' }] });
    expect(errores.length).toBeGreaterThan(0);
  });

  // Este caso (a diferencia del anterior) SÍ protege puntualmente el campo
  // espejo `tipo` de `CapaBaseDto`: usa la misma config del `ValidationPipe`
  // real de `main.ts` (`{ transform: true, whitelist: true }`, SIN
  // `forbidNonWhitelisted`), y un payload sin ningún campo "de más" que
  // pueda disparar whitelist por otro motivo. Sin el campo espejo, esto pasa
  // con 0 errores y `tipo` desaparece del objeto en silencio — el bug real
  // que el discriminador de class-transformer puede esconder.
  it('rechaza un tipo de capa desconocido incluso sin forbidNonWhitelisted (config real del pipe)', () => {
    const minimal = {
      id: 'm1', nombre: 'Misterio', visible: true, bloqueada: false,
      x: 0, y: 0, w: 10, h: 10, tipo: 'humo',
    };
    const dto = plainToInstance(DocumentoCapasDto, { capas: [contenido, minimal] });
    const errores = recolectarConstraints(validateSync(dto, { whitelist: true }));
    expect(errores.length).toBeGreaterThan(0);
  });

  it('rechaza una coordenada que no es número', () => {
    const errores = validar({ capas: [{ ...contenido, x: 'cero' }, titulo] });
    expect(errores.some((e) => /x/.test(e))).toBe(true);
  });

  it('rechaza un campo que no está en el contrato', () => {
    const errores = validar({ capas: [{ ...contenido, colorFavorito: 'rojo' }, titulo] });
    expect(errores.some((e) => /colorFavorito/.test(e))).toBe(true);
  });

  it('rechaza una opacidad fuera de 0..1', () => {
    const errores = validar({ capas: [{ ...contenido, opacidad: 5 }, titulo] });
    expect(errores.some((e) => /opacidad/.test(e))).toBe(true);
  });

  it('rechaza capas vacío', () => {
    expect(validar({ capas: [] }).length).toBeGreaterThan(0);
  });

  it('acepta una capa de imagen con su archivo', () => {
    const imagen = {
      id: 'i1', nombre: 'Logo', visible: true, bloqueada: false,
      x: 0, y: 0, w: 1080, h: 1920, tipo: 'imagen',
      archivo: './assets/x/logo.svg', ajuste: 'contener',
    };
    expect(validar({ capas: [contenido, titulo, imagen] })).toEqual([]);
  });

  it('acepta una forma con degradado y rechaza un stop sin color', () => {
    const base = {
      id: 'f1', nombre: 'Franja', visible: true, bloqueada: false,
      x: 0, y: 1500, w: 1080, h: 420, tipo: 'forma',
    };
    const ok = {
      ...base,
      relleno: { modo: 'degradado', angulo: 90, stops: [
        { offset: 0, color: '#000' }, { offset: 1, color: '#fff' },
      ] },
    };
    expect(validar({ capas: [contenido, titulo, ok] })).toEqual([]);

    const malo = {
      ...base,
      relleno: { modo: 'degradado', angulo: 90, stops: [{ offset: 0 }] },
    };
    expect(validar({ capas: [contenido, titulo, malo] }).length).toBeGreaterThan(0);
  });

  // `Relleno` es una unión discriminada real (capa.types.ts): cada rama
  // exige sus propios campos y prohíbe los de la otra. Antes de esta
  // revisión los cuatro campos de `RellenoDto` eran opcionales sin
  // condición, así que estos tres casos validaban con 0 errores y
  // `validarCapas` reventaba con un TypeError sobre `stops` indefinido en
  // vez de devolver un 400 — ver el hallazgo I1 de la revisión de esta
  // tarea.
  it('rechaza un relleno solido sin color', () => {
    const forma = {
      id: 'f2', nombre: 'Franja', visible: true, bloqueada: false,
      x: 0, y: 1500, w: 1080, h: 420, tipo: 'forma',
      relleno: { modo: 'solido' },
    };
    expect(validar({ capas: [contenido, titulo, forma] }).length).toBeGreaterThan(0);
  });

  it('rechaza un relleno degradado sin stops ni angulo', () => {
    const forma = {
      id: 'f3', nombre: 'Franja', visible: true, bloqueada: false,
      x: 0, y: 1500, w: 1080, h: 420, tipo: 'forma',
      relleno: { modo: 'degradado' },
    };
    expect(validar({ capas: [contenido, titulo, forma] }).length).toBeGreaterThan(0);
  });

  it('rechaza un relleno solido con campos de la rama degradado mezclados', () => {
    const forma = {
      id: 'f4', nombre: 'Franja', visible: true, bloqueada: false,
      x: 0, y: 1500, w: 1080, h: 420, tipo: 'forma',
      relleno: {
        modo: 'solido', color: '#fff',
        stops: [{ offset: 0, color: '#000' }, { offset: 1, color: '#fff' }],
      },
    };
    expect(validar({ capas: [contenido, titulo, forma] }).length).toBeGreaterThan(0);
  });

  // Complemento de los tres rechazos de arriba: sin un caso de aceptación
  // para 'solido', nada en la suite atraparía un endurecimiento futuro que
  // empiece a rechazar de más (p.ej. `alfa` en la rama solido). Sobre-
  // rechazar bloquea trabajo real, y ningún test lo veía venir.
  it('acepta un relleno solido válido, con y sin alfa', () => {
    const base = {
      id: 'f5', nombre: 'Franja', visible: true, bloqueada: false,
      x: 0, y: 1500, w: 1080, h: 420, tipo: 'forma',
    };
    const sinAlfa = { ...base, relleno: { modo: 'solido', color: '#fff' } };
    expect(validar({ capas: [contenido, titulo, sinAlfa] })).toEqual([]);

    const conAlfa = { ...base, id: 'f6', relleno: { modo: 'solido', color: '#fff', alfa: 0.5 } };
    expect(validar({ capas: [contenido, titulo, conAlfa] })).toEqual([]);
  });

  // `@ValidateNested()` sola no reacciona a una clave ausente (corta antes
  // de entrar a validar el objeto anidado si `value === undefined`) — una
  // capa `forma` sin ninguna clave `relleno` validaba con 0 errores y
  // después reventaba `validarCapas`/`plancha-svg.ts` con un TypeError
  // sobre `.modo` de `undefined`. `@IsDefined()` cierra ese hueco.
  it('rechaza una capa forma sin ninguna clave relleno', () => {
    const forma = {
      id: 'f7', nombre: 'Franja', visible: true, bloqueada: false,
      x: 0, y: 1500, w: 1080, h: 420, tipo: 'forma',
    };
    expect(validar({ capas: [contenido, titulo, forma] }).length).toBeGreaterThan(0);
  });

  it('acepta una capa gráfica con efectos (sombra) válidos y rechaza una sombra sin color', () => {
    const conSombra = {
      id: 'tf1', nombre: 'Etiqueta', visible: true, bloqueada: false,
      x: 0, y: 0, w: 200, h: 60, tipo: 'texto_fijo',
      texto: 'BREAKING', fuente: './f.ttf', tamano: 40, color: 'white', align: 'centro',
      efectos: { sombra: { dx: 2, dy: 2, desenfoque: 4, color: '#000', alfa: 0.5 } },
    };
    expect(validar({ capas: [contenido, titulo, conSombra] })).toEqual([]);

    const sombraSinColor = {
      ...conSombra,
      id: 'tf2',
      efectos: { sombra: { dx: 2, dy: 2, desenfoque: 4, alfa: 0.5 } },
    };
    expect(validar({ capas: [contenido, titulo, sombraSinColor] }).length).toBeGreaterThan(0);
  });

  // `capa.id` termina interpolado sin parser dentro de atributos `id=` y
  // `url(#…)` de la plancha SVG (plancha-svg.ts) — un id con `"` rompe el
  // documento entero, no solo esa capa. `plancha-svg.ts` ya escapa esos
  // puntos, pero esta es la segunda defensa: restringir el juego de
  // caracteres a lo que un id de SVG puede ser sin ambigüedad, para que un
  // id "raro" no pueda ni siquiera guardarse desde acá en más.
  it('rechaza un id con caracteres fuera de [A-Za-z0-9_-]', () => {
    const conComilla = { ...contenido, id: 'c1"raro' };
    expect(validar({ capas: [conComilla, titulo] }).length).toBeGreaterThan(0);
  });

  it('acepta un id con guion y guion bajo', () => {
    const idValido = { ...contenido, id: 'c1-video_final' };
    expect(validar({ capas: [idValido, titulo] })).toEqual([]);
  });

  // Task 8 (Step 4): CapaChipDto.relleno se renombró a relleno_color — un
  // color (string), sin relación con RellenoDto de CapaFormaDto (un objeto
  // sólido/degradado). Se comprueba el nombre nuevo Y que el viejo ya no es
  // un campo válido: con forbidNonWhitelisted, mandar `relleno` en un chip
  // hoy tiene que rechazarse como "campo de más", no aceptarse en silencio
  // por compatibilidad con un contrato que ya no existe.
  it('acepta relleno_color en un chip y rechaza el nombre viejo (relleno) como campo de más', () => {
    const chipBase = {
      id: 'c1', nombre: 'Chip', visible: true, bloqueada: false,
      x: 900, y: 1200, w: 300, h: 60, tipo: 'chip',
      fuente: './f.ttf', tamano: 24, color: '#fff',
      anchor: 'arriba', align: 'izquierda',
    };
    const conRellenoColor = { ...chipBase, relleno_color: '#101010' };
    expect(validar({ capas: [contenido, titulo, conRellenoColor] })).toEqual([]);

    const conNombreViejo = { ...chipBase, relleno: '#101010' };
    const errores = validar({ capas: [contenido, titulo, conNombreViejo] });
    expect(errores.length).toBeGreaterThan(0);
  });

  describe('animación', () => {
    const conAnim = (animacion: unknown) => ({ ...titulo, animacion });

    // El DTO valida la FORMA; la coherencia tipo/desde la decide validarCapas.
    it('acepta una animación bien formada', () => {
      expect(
        validar({
          capas: [
            contenido,
            conAnim({
              entrada: { tipo: 'deslizar', desde: 'izquierda', retardo_ms: 0, duracion_ms: 500 },
              salida: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 300 },
            }),
          ],
        }),
      ).toEqual([]);
    });

    it('rechaza un tipo de transición desconocido', () => {
      const errores = validar({
        capas: [contenido, conAnim({ entrada: { tipo: 'explotar', retardo_ms: 0, duracion_ms: 500 } })],
      });

      expect(errores.join(' ')).toMatch(/tipo/i);
    });

    it('rechaza una duración no numérica', () => {
      const errores = validar({
        capas: [contenido, conAnim({ entrada: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 'rapido' } })],
      });

      expect(errores.join(' ')).toMatch(/duracion_ms/i);
    });

    it('rechaza una clave desconocida dentro de la animación', () => {
      const errores = validar({
        capas: [
          contenido,
          conAnim({ entrada: { tipo: 'aparecer', retardo_ms: 0, duracion_ms: 300, rebote: true } }),
        ],
      });

      expect(errores.join(' ')).toMatch(/rebote/i);
    });
  });
});
