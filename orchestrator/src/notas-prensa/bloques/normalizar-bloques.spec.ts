import { Bloque } from './bloques.types';
import { normalizarBloques } from './normalizar-bloques';

function parrafo(texto: string): Bloque {
  return { tipo: 'parrafo', texto, items: [], ordenada: false, encabezados: [], filas: [] };
}

function subtitulo(texto: string): Bloque {
  return { tipo: 'subtitulo', texto, items: [], ordenada: false, encabezados: [], filas: [] };
}

function lista(items: string[]): Bloque {
  return { tipo: 'lista', texto: '', items, ordenada: false, encabezados: [], filas: [] };
}

function tabla(encabezados: string[], filas: string[][]): Bloque {
  return { tipo: 'tabla', texto: '', items: [], ordenada: false, encabezados, filas };
}

// Nota de 5 párrafos: el piso que habilita subtítulos.
function cincoParrafos(): Bloque[] {
  return [1, 2, 3, 4, 5].map((n) => parrafo(`Párrafo ${n}.`));
}

describe('normalizarBloques', () => {
  it('deja pasar una nota bien formada sin tocarla', () => {
    const entrada = [...cincoParrafos(), subtitulo('Un subtítulo')];
    expect(normalizarBloques(entrada)).toHaveLength(6);
  });

  it('descarta bloques vacíos o en blanco', () => {
    const salida = normalizarBloques([parrafo('Real.'), parrafo('   '), parrafo('')]);
    expect(salida).toHaveLength(1);
    expect(salida[0].texto).toBe('Real.');
  });

  it('descarta bloques con un tipo que no existe', () => {
    const salida = normalizarBloques([{ tipo: 'video', texto: 'x' }, parrafo('Real.')]);
    expect(salida).toHaveLength(1);
    expect(salida[0].tipo).toBe('parrafo');
  });

  it('tolera entrada que no es un array', () => {
    expect(normalizarBloques(undefined)).toEqual([]);
    expect(normalizarBloques('texto')).toEqual([]);
    expect(normalizarBloques(null)).toEqual([]);
  });

  it('degrada a párrafo los subtítulos que pasan de MAX_SUBTITULOS', () => {
    const salida = normalizarBloques([
      ...cincoParrafos(),
      subtitulo('Uno'),
      subtitulo('Dos'),
      subtitulo('Tres'),
    ]);
    expect(salida.filter((b) => b.tipo === 'subtitulo')).toHaveLength(2);
    expect(salida.find((b) => b.texto === 'Tres')!.tipo).toBe('parrafo');
  });

  it('descarta un subtítulo que quedó de primer bloque', () => {
    const salida = normalizarBloques([subtitulo('Arranque'), ...cincoParrafos()]);
    expect(salida[0].tipo).toBe('parrafo');
    expect(salida.some((b) => b.texto === 'Arranque')).toBe(false);
  });

  it('degrada todos los subtítulos si la nota tiene menos de 5 párrafos', () => {
    const salida = normalizarBloques([parrafo('Uno.'), subtitulo('Sub'), parrafo('Dos.')]);
    expect(salida.some((b) => b.tipo === 'subtitulo')).toBe(false);
    expect(salida).toHaveLength(3);
  });

  it('degrada a párrafo una lista de un solo ítem', () => {
    const salida = normalizarBloques([lista(['Único ítem'])]);
    expect(salida[0].tipo).toBe('parrafo');
    expect(salida[0].texto).toBe('Único ítem');
  });

  it('descarta los ítems vacíos de una lista', () => {
    const salida = normalizarBloques([lista(['Uno', '  ', 'Dos', ''])]);
    expect(salida[0].tipo).toBe('lista');
    expect(salida[0].items).toEqual(['Uno', 'Dos']);
  });

  it('recorta la tabla a MAX_COLUMNAS_TABLA columnas', () => {
    const salida = normalizarBloques([
      tabla(
        ['A', 'B', 'C', 'D', 'E'],
        [
          ['1', '2', '3', '4', '5'],
          ['6', '7', '8', '9', '10'],
        ],
      ),
    ]);
    expect(salida[0].encabezados).toEqual(['A', 'B', 'C', 'D']);
    expect(salida[0].filas).toEqual([
      ['1', '2', '3', '4'],
      ['6', '7', '8', '9'],
    ]);
  });

  it('degrada a lista una tabla de una sola columna', () => {
    const salida = normalizarBloques([tabla(['A'], [['1'], ['2']])]);
    expect(salida[0].tipo).toBe('lista');
    expect(salida[0].items).toEqual(['1', '2']);
  });

  it('degrada a lista una tabla con menos de 2 filas, y de ahí a párrafo', () => {
    const salida = normalizarBloques([tabla(['A', 'B'], [['1', '2']])]);
    expect(salida[0].tipo).toBe('parrafo');
    expect(salida[0].texto).toBe('1 — 2');
  });

  it('quita las negritas que pasan de MAX_NEGRITAS, de atrás para adelante', () => {
    const salida = normalizarBloques([
      parrafo('**Una** y **dos**.'),
      parrafo('**Tres** y **cuatro** y **cinco**.'),
    ]);
    const junto = salida.map((b) => b.texto).join(' ');
    expect(junto.match(/\*\*/g)).toHaveLength(6); // 3 pares sobreviven
    expect(salida[0].texto).toBe('**Una** y **dos**.');
    expect(salida[1].texto).toBe('**Tres** y cuatro y cinco.');
  });

  it('devuelve [] cuando no sobrevive ningún bloque', () => {
    expect(normalizarBloques([parrafo('   '), lista([])])).toEqual([]);
  });

  // El bug: la primera celda vacía es la columna de etiquetas de fila, el caso
  // más común. Filtrarla corría los rótulos y se publicaba la tabla con los
  // datos bien y los títulos mal.
  it('el encabezado con la primera celda vacía conserva su posición', () => {
    const salida = normalizarBloques([
      tabla(['', 'Ene', 'Feb'], [['Ventas', '10', '12'], ['Costos', '4', '5']]),
    ]);
    expect(salida[0].tipo).toBe('tabla');
    expect(salida[0].encabezados).toEqual(['', 'Ene', 'Feb']);
  });

  it('rellena las filas más cortas hasta el ancho de la tabla', () => {
    const salida = normalizarBloques([
      tabla(['A', 'B', 'C'], [['1'], ['2', '3', '4']]),
    ]);
    expect(salida[0].filas).toEqual([
      ['1', '', ''],
      ['2', '3', '4'],
    ]);
  });

  // El ancho lo definen los datos: si lo definieran los encabezados, un
  // ['', 'A'] sobre filas de una celda inventaría una segunda columna vacía en
  // vez de degradar.
  it('un encabezado más ancho que los datos no inventa columnas', () => {
    const salida = normalizarBloques([tabla(['', 'A'], [['1'], ['2']])]);
    expect(salida[0].tipo).toBe('lista');
    expect(salida[0].items).toEqual(['1', '2']);
  });

  it('una tabla sin ningún encabezado con texto queda sin encabezados', () => {
    const salida = normalizarBloques([tabla(['', ''], [['1', '2'], ['3', '4']])]);
    expect(salida[0].tipo).toBe('tabla');
    expect(salida[0].encabezados).toEqual([]);
  });

  // El umbral cuenta bloques de contenido, no párrafos: esta nota tiene 4
  // párrafos pero 7 bloques de contenido, y antes perdía su subtítulo.
  it('el subtítulo sobrevive en una nota rica aunque tenga menos de 5 párrafos', () => {
    const salida = normalizarBloques([
      parrafo('Uno.'),
      parrafo('Dos.'),
      subtitulo('La sección'),
      tabla(['A', 'B'], [['1', '2'], ['3', '4']]),
      lista(['Ítem uno', 'Ítem dos']),
      { tipo: 'cita', texto: 'Lo dijo así.', items: [], ordenada: false, encabezados: [], filas: [] },
      parrafo('Tres.'),
      parrafo('Cuatro.'),
    ]);
    expect(salida.filter((b) => b.tipo === 'subtitulo')).toHaveLength(1);
    expect(salida.find((b) => b.tipo === 'subtitulo')!.texto).toBe('La sección');
  });

  it('una nota corta sigue sin sostener subtítulos', () => {
    const salida = normalizarBloques([parrafo('Uno.'), subtitulo('Sub'), parrafo('Dos.')]);
    expect(salida.some((b) => b.tipo === 'subtitulo')).toBe(false);
  });
});
