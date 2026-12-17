import { departamentosHermanos, GRUPOS_REGION, MACRO_REGIONES, REGIONES_NOTICIA, regionesDelGrupo } from './regiones';

describe('REGIONES_NOTICIA', () => {
  it('son los 9 departamentos + El Alto como región propia + nacional', () => {
    expect(REGIONES_NOTICIA).toEqual([
      'La Paz', 'El Alto', 'Santa Cruz', 'Cochabamba', 'Oruro', 'Potosí',
      'Chuquisaca', 'Tarija', 'Beni', 'Pando', 'nacional',
    ]);
  });
});

describe('MACRO_REGIONES', () => {
  it('agrupa las 10 regiones en occidente/valles/oriente sin repetir', () => {
    expect(MACRO_REGIONES.occidente).toEqual(['La Paz', 'El Alto', 'Oruro', 'Potosí']);
    expect(MACRO_REGIONES.valles).toEqual(['Cochabamba', 'Tarija', 'Chuquisaca']);
    expect(MACRO_REGIONES.oriente).toEqual(['Santa Cruz', 'Pando', 'Beni']);
    const todos = Object.values(MACRO_REGIONES).flat();
    expect(todos.sort()).toEqual(
      REGIONES_NOTICIA.filter((r) => r !== 'nacional').slice().sort(),
    );
  });
});

describe('departamentosHermanos', () => {
  it('devuelve las otras regiones de la misma macro-región', () => {
    expect(departamentosHermanos('Oruro')).toEqual(['La Paz', 'El Alto', 'Potosí']);
    expect(departamentosHermanos('El Alto')).toEqual(['La Paz', 'Oruro', 'Potosí']);
    expect(departamentosHermanos('Pando')).toEqual(['Santa Cruz', 'Beni']);
    expect(departamentosHermanos('Tarija')).toEqual(['Cochabamba', 'Chuquisaca']);
  });

  it('nunca cruza de macro-región (Oruro no es hermano de Pando)', () => {
    expect(departamentosHermanos('Oruro')).not.toContain('Pando');
    expect(departamentosHermanos('Pando')).not.toContain('Oruro');
  });

  it('valor sin macro ("nacional" o desconocido) → sin hermanos', () => {
    expect(departamentosHermanos('nacional')).toEqual([]);
    expect(departamentosHermanos('Buenos Aires')).toEqual([]);
  });
});

describe('regionesDelGrupo', () => {
  it('La Paz y El Alto son el único grupo, en ambas direcciones', () => {
    expect(GRUPOS_REGION).toEqual([['La Paz', 'El Alto']]);
    expect(regionesDelGrupo('La Paz')).toEqual(['La Paz', 'El Alto']);
    expect(regionesDelGrupo('El Alto')).toEqual(['La Paz', 'El Alto']);
  });

  it('una región sin grupo es su propio tier', () => {
    expect(regionesDelGrupo('Oruro')).toEqual(['Oruro']);
    expect(regionesDelGrupo('nacional')).toEqual(['nacional']);
  });

  it('todo grupo vive dentro de una sola macro-región (el desborde no cruza)', () => {
    for (const grupo of GRUPOS_REGION) {
      const macros = grupo.map((region) =>
        Object.entries(MACRO_REGIONES).find(([, deptos]) => deptos.includes(region))?.[0],
      );
      expect(new Set(macros).size).toBe(1);
    }
  });
});
