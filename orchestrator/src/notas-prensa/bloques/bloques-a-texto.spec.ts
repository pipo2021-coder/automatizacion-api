import { Bloque } from './bloques.types';
import { bloquesATexto, quitarMarcasInline } from './bloques-a-texto';

function bloque(parcial: Partial<Bloque> & { tipo: Bloque['tipo'] }): Bloque {
  return { texto: '', items: [], ordenada: false, encabezados: [], filas: [], ...parcial };
}

describe('quitarMarcasInline', () => {
  it('saca las marcas y deja el texto', () => {
    expect(quitarMarcasInline('**fuerte** y _suave_')).toBe('fuerte y suave');
  });

  it('deja intacto el texto sin marcas', () => {
    expect(quitarMarcasInline('sin nada raro')).toBe('sin nada raro');
  });

  it('borra asteriscos desbalanceados sin cerrar', () => {
    expect(quitarMarcasInline('Texto con ** asterisco suelto sin cerrar.')).toBe(
      'Texto con  asterisco suelto sin cerrar.',
    );
  });

  it('borra asteriscos desbalanceados en el último par', () => {
    expect(quitarMarcasInline('Tres pares: **a** **b** **c')).toBe('Tres pares: a b c');
  });

  it('borra asteriscos cuando hay marcas anidadas desbalanceadas', () => {
    expect(quitarMarcasInline('**negrita *cursiva* negrita**')).toBe(
      'negrita cursiva negrita',
    );
  });

  it('preserva guiones bajos legítimos en palabras sin énfasis', () => {
    expect(quitarMarcasInline('guion_bajo_variable sin enfasis')).toBe(
      'guion_bajo_variable sin enfasis',
    );
  });
});

describe('bloquesATexto', () => {
  it('separa los bloques con doble salto de línea', () => {
    expect(
      bloquesATexto([
        bloque({ tipo: 'parrafo', texto: 'Uno.' }),
        bloque({ tipo: 'parrafo', texto: 'Dos.' }),
      ]),
    ).toBe('Uno.\n\nDos.');
  });

  it('el subtítulo y la cita entran como texto suelto', () => {
    expect(
      bloquesATexto([
        bloque({ tipo: 'subtitulo', texto: 'La sección' }),
        bloque({ tipo: 'cita', texto: 'Lo dijo así.' }),
      ]),
    ).toBe('La sección\n\nLo dijo así.');
  });

  it('la lista se aplana en oraciones terminadas en punto', () => {
    expect(bloquesATexto([bloque({ tipo: 'lista', items: ['Uno', 'Dos.'] })])).toBe(
      'Uno. Dos.',
    );
  });

  it('la tabla se aplana sin la barra vertical', () => {
    const salida = bloquesATexto([
      bloque({
        tipo: 'tabla',
        encabezados: ['Medio', 'Notas'],
        filas: [['Radar', '12'], ['Sucre', '9']],
      }),
    ]);
    expect(salida).toBe('Medio — Notas. Radar — 12. Sucre — 9.');
    expect(salida).not.toContain('|');
  });

  // El bug real del 2026-08-12: la IA dejó marcas de markdown y las portadas
  // las imprimieron. Este texto es exactamente lo que consumen las portadas.
  it('la salida nunca lleva marcas de formato', () => {
    const salida = bloquesATexto([
      bloque({ tipo: 'parrafo', texto: '**La custodia** de _todo_ el material.' }),
      bloque({ tipo: 'lista', items: ['**Uno**', '_Dos_'] }),
      bloque({ tipo: 'tabla', encabezados: ['**A**'], filas: [['_b_', 'c']] }),
    ]);
    expect(salida).not.toMatch(/\*\*/);
    expect(salida).not.toMatch(/_/);
    expect(salida).not.toContain('|');
    expect(salida).toContain('La custodia de todo el material.');
  });

  it('sin bloques devuelve cadena vacía', () => {
    expect(bloquesATexto([])).toBe('');
  });
});
