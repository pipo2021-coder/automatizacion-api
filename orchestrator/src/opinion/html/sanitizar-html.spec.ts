import { htmlATextoPlano, sanitizarCuerpoColumna } from './sanitizar-html';

describe('sanitizarCuerpoColumna', () => {
  it('conserva las etiquetas de la allowlist', () => {
    const html =
      '<p>Uno <strong>dos</strong> <em>tres</em></p><h2>Sub</h2><h3>Sub sub</h3>' +
      '<ul><li>a</li></ul><ol><li>b</li></ol><blockquote>cita</blockquote><br />';
    expect(sanitizarCuerpoColumna(html)).toBe(html);
  });

  it('conserva un enlace https con su href', () => {
    expect(sanitizarCuerpoColumna('<p><a href="https://x.bo">ir</a></p>')).toBe(
      '<p><a href="https://x.bo">ir</a></p>',
    );
  });

  it('elimina script entero, con su contenido', () => {
    expect(sanitizarCuerpoColumna('<p>hola</p><script>alert(1)</script>')).toBe('<p>hola</p>');
  });

  it('elimina iframe y style', () => {
    expect(sanitizarCuerpoColumna('<iframe src="x"></iframe><style>p{}</style><p>a</p>')).toBe(
      '<p>a</p>',
    );
  });

  it('elimina atributos on* pero conserva la etiqueta', () => {
    expect(sanitizarCuerpoColumna('<p onclick="robar()">texto</p>')).toBe('<p>texto</p>');
  });

  it('elimina el href javascript: y deja el texto del enlace', () => {
    expect(sanitizarCuerpoColumna('<p><a href="javascript:alert(1)">click</a></p>')).toBe(
      '<p><a>click</a></p>',
    );
  });

  it('descarta table: ninguno de los 22 temas la estila', () => {
    expect(sanitizarCuerpoColumna('<table><tr><td>x</td></tr></table><p>a</p>')).toBe(
      'x<p>a</p>',
    );
  });

  // Cobertura de restricción global: solo http y https, allowlist no blacklist
  it('rechaza esquema data: en href', () => {
    expect(
      sanitizarCuerpoColumna('<p><a href="data:text/html,<script>alert(1)</script>">x</a></p>'),
    ).toBe('<p><a>x</a></p>');
  });

  it('rechaza esquema vbscript: en href', () => {
    expect(sanitizarCuerpoColumna('<p><a href="vbscript:robar()">x</a></p>')).toBe(
      '<p><a>x</a></p>',
    );
  });

  it('rechaza esquema arbitrario (file:) — allowlist, no blacklist', () => {
    expect(sanitizarCuerpoColumna('<p><a href="file:///etc/passwd">x</a></p>')).toBe(
      '<p><a>x</a></p>',
    );
  });

  it('conserva esquema http (además de https ya probado)', () => {
    expect(sanitizarCuerpoColumna('<p><a href="http://x.bo">ir</a></p>')).toBe(
      '<p><a href="http://x.bo">ir</a></p>',
    );
  });

  it('elimina atributos on* específicamente en <a>, conservando href válido', () => {
    expect(
      sanitizarCuerpoColumna('<a href="https://x.bo" onmouseover="robar()">ir</a>'),
    ).toBe('<a href="https://x.bo">ir</a>');
  });
});

describe('htmlATextoPlano', () => {
  it('separa los bloques con una línea en blanco', () => {
    expect(htmlATextoPlano('<p>Uno</p><p>Dos</p>')).toBe('Uno\n\nDos');
  });

  it('convierte br en salto simple', () => {
    expect(htmlATextoPlano('<p>Uno<br />Dos</p>')).toBe('Uno\nDos');
  });

  it('decodifica las entidades que deja el sanitizador', () => {
    expect(htmlATextoPlano('<p>Pan &amp; circo &lt;ojo&gt;</p>')).toBe('Pan & circo <ojo>');
  });

  it('saca el marcado inline sin pegar las palabras', () => {
    expect(htmlATextoPlano('<p>Uno <strong>dos</strong> tres</p>')).toBe('Uno dos tres');
  });
});
