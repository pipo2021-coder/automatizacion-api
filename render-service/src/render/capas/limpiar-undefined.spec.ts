import { limpiarUndefinedProfundo } from './limpiar-undefined';

describe('limpiarUndefinedProfundo', () => {
  it('borra las keys en undefined de un objeto plano', () => {
    const entrada = { a: 1, b: undefined, c: 'x' };
    const salida = limpiarUndefinedProfundo(entrada);
    expect(salida).toEqual({ a: 1, c: 'x' });
    expect(Object.keys(salida)).not.toContain('b');
  });

  it('recorre arrays de objetos', () => {
    const entrada = [{ a: 1, b: undefined }, { a: 2, b: 3 }];
    const salida = limpiarUndefinedProfundo(entrada);
    expect(salida).toEqual([{ a: 1 }, { a: 2, b: 3 }]);
    expect(Object.keys(salida[0])).toEqual(['a']);
  });

  it('recorre objetos anidados dentro de objetos (efectos.sombra)', () => {
    const entrada = {
      efectos: { sombra: { dx: 1, dy: undefined, color: 'red' }, desenfoque: undefined },
    };
    const salida = limpiarUndefinedProfundo(entrada);
    expect(salida).toEqual({ efectos: { sombra: { dx: 1, color: 'red' } } });
    expect(Object.keys(salida.efectos)).toEqual(['sombra']);
    expect(Object.keys(salida.efectos.sombra)).toEqual(['dx', 'color']);
  });

  it('recorre arrays anidados dentro de objetos (relleno.stops)', () => {
    const entrada = {
      modo: 'degradado',
      angulo: 45,
      stops: [
        { offset: 0, color: '#000', alfa: undefined },
        { offset: 1, color: '#fff', alfa: 0.5 },
      ],
    };
    const salida = limpiarUndefinedProfundo(entrada);
    expect(salida.stops[0]).toEqual({ offset: 0, color: '#000' });
    expect(Object.keys(salida.stops[0])).toEqual(['offset', 'color']);
    expect(salida.stops[1]).toEqual({ offset: 1, color: '#fff', alfa: 0.5 });
  });

  it('conserva null (no lo confunde con undefined)', () => {
    const entrada = { a: null, b: undefined };
    const salida = limpiarUndefinedProfundo(entrada);
    expect(salida).toEqual({ a: null });
    expect('a' in salida).toBe(true);
    expect('b' in salida).toBe(false);
  });

  it('no toca instancias de Date', () => {
    const fecha = new Date('2026-08-30T00:00:00Z');
    const entrada = { creado: fecha };
    const salida = limpiarUndefinedProfundo(entrada);
    expect(salida.creado).toBe(fecha);
    expect(salida.creado).toBeInstanceOf(Date);
  });

  it('deja pasar valores primitivos y arrays de primitivos intactos', () => {
    expect(limpiarUndefinedProfundo(5)).toBe(5);
    expect(limpiarUndefinedProfundo('x')).toBe('x');
    expect(limpiarUndefinedProfundo([1, 2, 3])).toEqual([1, 2, 3]);
  });
});
