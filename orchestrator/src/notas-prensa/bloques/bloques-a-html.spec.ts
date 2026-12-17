import { Bloque } from './bloques.types';
import { bloquesAHtml, escaparHtml, textoInlineAHtml } from './bloques-a-html';

function bloque(parcial: Partial<Bloque> & { tipo: Bloque['tipo'] }): Bloque {
  return {
    texto: '',
    items: [],
    ordenada: false,
    encabezados: [],
    filas: [],
    ...parcial,
  };
}

describe('textoInlineAHtml', () => {
  it('escapa los caracteres peligrosos antes que nada', () => {
    expect(textoInlineAHtml('a < b & c > d')).toBe('a &lt; b &amp; c &gt; d');
  });

  it('convierte negrita y cursiva', () => {
    expect(textoInlineAHtml('**fuerte** y _suave_')).toBe(
      '<strong>fuerte</strong> y <em>suave</em>',
    );
  });

  it('el énfasis se aplica sobre el texto YA escapado: no hay forma de inyectar', () => {
    expect(textoInlineAHtml('**<script>alert(1)</script>**')).toBe(
      '<strong>&lt;script&gt;alert(1)&lt;/script&gt;</strong>',
    );
  });

  it('una comilla no puede cerrar un atributo', () => {
    expect(textoInlineAHtml(`dijo "hola" y 'chau'`)).toBe(
      'dijo &quot;hola&quot; y &#39;chau&#39;',
    );
  });

  it('borra asteriscos desbalanceados sin cerrar', () => {
    expect(textoInlineAHtml('Texto con ** asterisco suelto sin cerrar.')).toBe(
      'Texto con  asterisco suelto sin cerrar.',
    );
  });

  it('borra asteriscos desbalanceados en el último par', () => {
    expect(textoInlineAHtml('Tres pares: **a** **b** **c')).toBe('Tres pares: <strong>a</strong> <strong>b</strong> c');
  });

  it('no genera strong ni deja asteriscos en marcas anidadas desbalanceadas', () => {
    const salida = textoInlineAHtml('**negrita *cursiva* negrita**');
    expect(salida).not.toContain('<strong>');
    expect(salida).not.toContain('*');
    expect(salida).toBe('negrita cursiva negrita');
  });

  it('preserva guiones bajos legítimos en palabras sin énfasis', () => {
    expect(textoInlineAHtml('guion_bajo_variable sin enfasis')).toBe(
      'guion_bajo_variable sin enfasis',
    );
  });
});

// Es la única contención del sistema: los 20 sitios corren con unfiltered_html
// y no filtran nada. Este test existe para que un refactor no la ablande en
// silencio, no por cobertura.
describe('escaparHtml', () => {
  it('escapa los cinco caracteres peligrosos', () => {
    expect(escaparHtml(`& < > " '`)).toBe('&amp; &lt; &gt; &quot; &#39;');
  });

  it('el & va primero, así que no se re-escapan las entidades que genera', () => {
    expect(escaparHtml('<a>')).toBe('&lt;a&gt;');
    expect(escaparHtml('&lt;')).toBe('&amp;lt;');
  });

  it('deja intacto el texto sin caracteres peligrosos', () => {
    expect(escaparHtml('Un titular común, con acentos y ñ')).toBe(
      'Un titular común, con acentos y ñ',
    );
  });
});

describe('bloquesAHtml', () => {
  it('párrafo', () => {
    expect(bloquesAHtml([bloque({ tipo: 'parrafo', texto: 'Un texto.' })])).toBe(
      '<p>Un texto.</p>',
    );
  });

  it('subtítulo sale como h2', () => {
    expect(bloquesAHtml([bloque({ tipo: 'subtitulo', texto: 'La sección' })])).toBe(
      '<h2>La sección</h2>',
    );
  });

  it('lista con viñetas y lista numerada', () => {
    expect(bloquesAHtml([bloque({ tipo: 'lista', items: ['Uno', 'Dos'] })])).toBe(
      '<ul><li>Uno</li><li>Dos</li></ul>',
    );
    expect(
      bloquesAHtml([bloque({ tipo: 'lista', items: ['Uno', 'Dos'], ordenada: true })]),
    ).toBe('<ol><li>Uno</li><li>Dos</li></ol>');
  });

  it('cita', () => {
    expect(bloquesAHtml([bloque({ tipo: 'cita', texto: 'Lo dijo así.' })])).toBe(
      '<blockquote><p>Lo dijo así.</p></blockquote>',
    );
  });

  it('tabla con encabezados', () => {
    expect(
      bloquesAHtml([
        bloque({
          tipo: 'tabla',
          encabezados: ['Medio', 'Notas'],
          filas: [
            ['Radar', '12'],
            ['Sucre', '9'],
          ],
        }),
      ]),
    ).toBe(
      '<table><thead><tr><th>Medio</th><th>Notas</th></tr></thead>' +
        '<tbody><tr><td>Radar</td><td>12</td></tr><tr><td>Sucre</td><td>9</td></tr></tbody></table>',
    );
  });

  it('tabla sin encabezados omite el thead', () => {
    const html = bloquesAHtml([
      bloque({ tipo: 'tabla', filas: [['a', 'b'], ['c', 'd']] }),
    ]);
    expect(html).not.toContain('<thead>');
    expect(html).toContain('<tbody><tr><td>a</td><td>b</td></tr>');
  });

  it('concatena los bloques sin separadores', () => {
    expect(
      bloquesAHtml([
        bloque({ tipo: 'parrafo', texto: 'Uno.' }),
        bloque({ tipo: 'parrafo', texto: 'Dos.' }),
      ]),
    ).toBe('<p>Uno.</p><p>Dos.</p>');
  });

  it('sin bloques devuelve cadena vacía', () => {
    expect(bloquesAHtml([])).toBe('');
  });

  it('el énfasis también funciona dentro de ítems y celdas', () => {
    expect(bloquesAHtml([bloque({ tipo: 'lista', items: ['**Uno**', 'Dos'] })])).toBe(
      '<ul><li><strong>Uno</strong></li><li>Dos</li></ul>',
    );
    expect(
      bloquesAHtml([bloque({ tipo: 'tabla', encabezados: [], filas: [['**a**', 'b'], ['c', 'd']] })]),
    ).toContain('<td><strong>a</strong></td>');
  });
});
