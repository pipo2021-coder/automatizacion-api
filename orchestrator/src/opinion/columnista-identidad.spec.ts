import { hashColumnista, slugColumnista } from './columnista-identidad';

describe('slugColumnista', () => {
  it('pasa a minúsculas y une con guiones', () => {
    expect(slugColumnista('Marisol Quisbert')).toBe('marisol-quisbert');
  });

  it('saca acentos y la eñe', () => {
    expect(slugColumnista('José Ñuflo Peña')).toBe('jose-nuflo-pena');
  });

  it('colapsa signos y espacios repetidos, sin guiones colgando', () => {
    expect(slugColumnista('  Ana   M.  Rojas!! ')).toBe('ana-m-rojas');
  });
});

describe('hashColumnista', () => {
  const base = { nombre: 'Ana', cargo: 'Analista', bio: 'Bio', foto_path: '/a.png' };

  it('es estable para los mismos datos', () => {
    expect(hashColumnista(base)).toBe(hashColumnista({ ...base }));
  });

  it('cambia si cambia el cargo', () => {
    expect(hashColumnista({ ...base, cargo: 'Otro' })).not.toBe(hashColumnista(base));
  });

  it('cambia si cambia la foto', () => {
    expect(hashColumnista({ ...base, foto_path: '/b.png' })).not.toBe(hashColumnista(base));
  });

  // Con un separador que puede aparecer dentro de un campo (un espacio, p.ej.)
  // estos dos columnistas distintos dan el mismo hash, y una edición nunca
  // dispararía la re-sincronización.
  it('no colisiona cuando el corte entre campos es ambiguo', () => {
    expect(hashColumnista({ nombre: 'A', cargo: 'B C' })).not.toBe(
      hashColumnista({ nombre: 'A B', cargo: 'C' }),
    );
  });
});
