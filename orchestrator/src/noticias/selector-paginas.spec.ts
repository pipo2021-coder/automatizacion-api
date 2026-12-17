import { ALCANCE_MAXIMO_INTERNACIONAL, ALCANCE_MINIMO, alcancePorCobertura, elegiblesConMacro, esCoberturaTotal, umbralCoberturaTotal, seleccionarPaginas, regionDePagina, CUPO_REGIONAL, CUPO_NACIONAL } from './selector-paginas';

const paginas = [
  { nombre: 'LP1', region: 'La Paz' },
  { nombre: 'LP2', region: 'La Paz' },
  { nombre: 'LP3', region: 'La Paz' },
  { nombre: 'LP4', region: 'La Paz' },
  { nombre: 'EA1', region: 'El Alto' },
  { nombre: 'SC1', region: 'Santa Cruz' },
  { nombre: 'SC2', region: 'Santa Cruz' },
  { nombre: 'TJ1', region: 'Tarija' },
  { nombre: 'SR', region: undefined },
];

describe('regionDePagina', () => {
  it('El Alto es región propia desde 2026-07-30 (ya no normaliza a La Paz)', () => {
    expect(regionDePagina('El Alto')).toBe('El Alto');
    expect(regionDePagina('Santa Cruz')).toBe('Santa Cruz');
    expect(regionDePagina(undefined)).toBeUndefined();
  });
});

describe('seleccionarPaginas', () => {
  it('regional: hasta 3 páginas de esa región (las primarias cubren el cupo)', () => {
    const elegidas = seleccionarPaginas('La Paz', paginas);
    expect(elegidas).toHaveLength(CUPO_REGIONAL);
    for (const p of elegidas) {
      // La Paz y El Alto comparten plaza (GRUPOS_REGION): las primarias de una
      // noticia paceña incluyen las páginas alteñas.
      expect(['La Paz', 'El Alto']).toContain(regionDePagina(p.region));
    }
  });

  it('región con menos elegibles que el cupo: devuelve las que hay, no bloquea', () => {
    // Tarija tiene 1 página propia y sus hermanas de macro (Cochabamba,
    // Chuquisaca) no existen en este fixture → sigue dando 1.
    expect(seleccionarPaginas('Tarija', paginas)).toHaveLength(1);
    // Beni no tiene páginas propias pero su macro (oriente) tiene las 2 de
    // Santa Cruz → antes daba 0 (se perdía la noticia al pool nacional),
    // ahora caen las hermanas. Cambio intencional (macro-regiones 2026-07-30).
    expect(seleccionarPaginas('Beni', paginas)).toHaveLength(2);
  });

  it('nacional: hasta 10 de toda la red, sin filtrar por región', () => {
    expect(CUPO_NACIONAL).toBe(10);
    // 9 elegibles < cupo → van todas
    expect(seleccionarPaginas('nacional', paginas)).toHaveLength(paginas.length);
    // con más elegibles que el cupo, corta en 10
    const muchas = Array.from({ length: 14 }, (_, i) => ({ nombre: `P${i}`, region: 'La Paz' }));
    expect(seleccionarPaginas('nacional', muchas)).toHaveLength(CUPO_NACIONAL);
  });

  it('la selección es aleatoria (rng inyectable la hace determinista)', () => {
    let semilla = 0;
    const rng = () => {
      // rng determinista simple para el test
      semilla = (semilla * 9301 + 49297) % 233280;
      return semilla / 233280;
    };
    const a = seleccionarPaginas('La Paz', paginas, { rng }).map((p) => p.nombre);
    const b = seleccionarPaginas('La Paz', paginas, { rng }).map((p) => p.nombre);
    expect(a).not.toEqual(b); // dos corridas del mismo rng avanzado dan orden distinto
  });

  it('no muta el array de entrada', () => {
    const copia = [...paginas];
    seleccionarPaginas('nacional', paginas);
    expect(paginas).toEqual(copia);
  });

  it('elige primero las páginas que menos publicaron hace poco', () => {
    const conId = [
      { _id: 'a', nombre: 'A', region: 'La Paz' },
      { _id: 'b', nombre: 'B', region: 'La Paz' },
      { _id: 'c', nombre: 'C', region: 'La Paz' },
    ];
    const recientes = new Map([['a', 7], ['b', 0], ['c', 3]]);
    const elegidas = seleccionarPaginas('nacional', conId, {
      cupo: 2,
      publicacionesRecientes: recientes,
    });
    expect(elegidas.map((p) => p.nombre)).toEqual(['B', 'C']);
  });

  it('excluye las páginas donde el hecho ya salió (ampliación)', () => {
    const conId = [
      { _id: 'a', nombre: 'A' },
      { _id: 'b', nombre: 'B' },
    ];
    const elegidas = seleccionarPaginas('nacional', conId, { excluir: new Set(['a']) });
    expect(elegidas.map((p) => p.nombre)).toEqual(['B']);
  });
});

describe('elegiblesConMacro', () => {
  it('separa primarias (departamento) de hermanas (resto de su macro-región)', () => {
    const { primarias, hermanas } = elegiblesConMacro('Oruro', [
      { nombre: 'OR1', region: 'Oruro' },
      { nombre: 'LP1', region: 'La Paz' },
      { nombre: 'EA1', region: 'El Alto' },
      { nombre: 'PT1', region: 'Potosí' },
      { nombre: 'PD1', region: 'Pando' },
      { nombre: 'SR', region: undefined },
    ]);
    expect(primarias.map((p) => p.nombre)).toEqual(['OR1']);
    // La Paz, El Alto y Potosí son hermanas de Oruro (occidente); Pando es
    // otra macro y una página sin región no entra en ningún tier regional.
    expect(hermanas.map((p) => p.nombre).sort()).toEqual(['EA1', 'LP1', 'PT1']);
  });

  it('La Paz y El Alto comparten tier primario en ambas direcciones (GRUPOS_REGION)', () => {
    const red = [
      { nombre: 'LP1', region: 'La Paz' },
      { nombre: 'EA1', region: 'El Alto' },
      { nombre: 'OR1', region: 'Oruro' },
      { nombre: 'SC1', region: 'Santa Cruz' },
    ];
    const deLaPaz = elegiblesConMacro('La Paz', red);
    expect(deLaPaz.primarias.map((p) => p.nombre).sort()).toEqual(['EA1', 'LP1']);
    expect(deLaPaz.hermanas.map((p) => p.nombre)).toEqual(['OR1']);
    const deElAlto = elegiblesConMacro('El Alto', red);
    expect(deElAlto.primarias.map((p) => p.nombre).sort()).toEqual(['EA1', 'LP1']);
    expect(deElAlto.hermanas.map((p) => p.nombre)).toEqual(['OR1']);
  });

  it('nacional: todas primarias, sin hermanas', () => {
    const { primarias, hermanas } = elegiblesConMacro('nacional', [
      { nombre: 'A', region: 'Oruro' },
      { nombre: 'B', region: undefined },
    ]);
    expect(primarias).toHaveLength(2);
    expect(hermanas).toHaveLength(0);
  });
});

describe('seleccionarPaginas con macro-región', () => {
  const red = [
    { _id: 'or1', nombre: 'OR1', region: 'Oruro' },
    { _id: 'or2', nombre: 'OR2', region: 'Oruro' },
    { _id: 'lp1', nombre: 'LP1', region: 'La Paz' },
    { _id: 'ea1', nombre: 'EA1', region: 'El Alto' },
    { _id: 'pt1', nombre: 'PT1', region: 'Potosí' },
    { _id: 'pd1', nombre: 'PD1', region: 'Pando' },
    { _id: 'sc1', nombre: 'SC1', region: 'Santa Cruz' },
  ];

  it('las páginas del departamento van SIEMPRE antes que las de la macro', () => {
    const elegidas = seleccionarPaginas('Oruro', red, { cupo: 3, rng: () => 0.5 });
    expect(elegidas).toHaveLength(3);
    expect(elegidas.slice(0, 2).map((p) => p.nombre).sort()).toEqual(['OR1', 'OR2']);
    expect(['LP1', 'EA1', 'PT1']).toContain(elegidas[2].nombre);
  });

  it('jamás cruza de macro-región: Oruro nunca cae en Pando ni Santa Cruz', () => {
    const elegidas = seleccionarPaginas('Oruro', red, { cupo: 10 });
    const nombres = elegidas.map((p) => p.nombre);
    expect(nombres).not.toContain('PD1');
    expect(nombres).not.toContain('SC1');
    expect(elegidas).toHaveLength(5); // 2 Oruro + 3 hermanas de occidente
  });

  it('si el departamento cubre el cupo solo, no entra ninguna hermana', () => {
    const conTres = [{ _id: 'or3', nombre: 'OR3', region: 'Oruro' }, ...red];
    const elegidas = seleccionarPaginas('Oruro', conTres); // CUPO_REGIONAL = 3
    for (const p of elegidas) {
      expect(regionDePagina(p.region)).toBe('Oruro');
    }
  });

  it('el balance por carga reciente ordena dentro de cada tier, sin romper la prioridad', () => {
    const recientes = new Map([
      ['or1', 9], // la más cargada de todas
      ['or2', 1],
      ['lp1', 0], // menos cargada que cualquier Oruro
      ['ea1', 5],
      ['pt1', 5],
    ]);
    const elegidas = seleccionarPaginas('Oruro', red, {
      cupo: 3,
      publicacionesRecientes: recientes,
      rng: () => 0.5,
    });
    // Dentro del tier Oruro gana OR2 (menos carga), pero OR1 sigue antes que
    // cualquier hermana aunque LP1 tenga carga 0.
    expect(elegidas.map((p) => p.nombre)).toEqual(['OR2', 'OR1', 'LP1']);
  });

  it('la exclusión (ampliación) aplica también al tier de hermanas', () => {
    const elegidas = seleccionarPaginas('Oruro', red, {
      cupo: 5,
      excluir: new Set(['or1', 'lp1']),
    });
    const nombres = elegidas.map((p) => p.nombre);
    expect(nombres).not.toContain('OR1');
    expect(nombres).not.toContain('LP1');
    expect(nombres).toContain('OR2');
    expect(elegidas).toHaveLength(3); // OR2 + EA1 + PT1
  });

  it('cobertura plena rompe el tope macro: entra toda la red, con la región y su macro primero', () => {
    const elegidas = seleccionarPaginas('Oruro', red, {
      cupo: 10,
      coberturaTotal: true,
      rng: () => 0.5,
    });
    const nombres = elegidas.map((p) => p.nombre);
    expect(elegidas).toHaveLength(red.length); // las 7, incluidas PD1 y SC1
    expect(nombres.slice(0, 2).sort()).toEqual(['OR1', 'OR2']); // región primero
    expect(nombres.slice(5).sort()).toEqual(['PD1', 'SC1']); // el resto al final
  });

  it('esCoberturaTotal usa el mismo umbral que la curva de alcance', () => {
    // 14 fuentes activas → umbral = ceil(14 * 0.55) = 8.
    expect(esCoberturaTotal(8, 14)).toBe(true);
    expect(esCoberturaTotal(7, 14)).toBe(false);
    expect(esCoberturaTotal(1, 14)).toBe(false);
    // Invariante: exactamente donde esCoberturaTotal se enciende, la curva de
    // alcance llega a TODAS las elegibles — si las dos fórmulas divergen
    // (fueron literales duplicados alguna vez), este test lo atrapa.
    for (const fuentes of [3, 8, 14, 20]) {
      const umbral = umbralCoberturaTotal(fuentes);
      expect(esCoberturaTotal(umbral, fuentes)).toBe(true);
      expect(esCoberturaTotal(umbral - 1, fuentes)).toBe(false);
      expect(alcancePorCobertura(umbral, fuentes, 13)).toBe(13);
    }
  });
});

describe('alcancePorCobertura', () => {
  // 14 fuentes activas y 13 páginas: los números reales de producción al
  // 2026-07-29. Umbral de cobertura total = ceil(14 * 0.55) = 8.
  const alcance = (cobertura: number) => alcancePorCobertura(cobertura, 14, 13);

  it('un solo medio cae en el piso y no en el cupo fijo', () => {
    expect(alcance(1)).toBe(ALCANCE_MINIMO);
  });

  it('crece con la cobertura hasta cubrir toda la red', () => {
    const curva = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(alcance);
    expect(curva).toEqual([3, 4, 6, 7, 9, 10, 12, 13, 13, 13]);
    // 6 medios = 10 páginas: el cupo fijo que había antes, ahora como punto
    // medio de la curva en vez de regla plana.
    expect(alcance(6)).toBe(CUPO_NACIONAL);
    // monótona: más medios nunca puede significar menos páginas
    for (let i = 1; i < curva.length; i++) expect(curva[i]).toBeGreaterThanOrEqual(curva[i - 1]);
  });

  it('nunca devuelve más páginas de las elegibles', () => {
    expect(alcancePorCobertura(50, 14, 4)).toBe(4);
    expect(alcancePorCobertura(1, 14, 2)).toBe(2); // menos elegibles que el piso
  });

  it('el umbral se adapta a la cantidad de fuentes activas', () => {
    // con solo 3 fuentes, 2 medios ya es cobertura casi total
    expect(alcancePorCobertura(2, 3, 13)).toBe(13);
  });

  it('una noticia internacional llega a pocas páginas por más cobertura que tenga', () => {
    const conCobertura = (c: number) =>
      alcancePorCobertura(c, 9, 13, { esInternacional: true });
    expect(conCobertura(1)).toBe(3);
    expect(conCobertura(9)).toBe(ALCANCE_MAXIMO_INTERNACIONAL);
  });

  it('una noticia nacional con cobertura plena llega a TODA la red (techo desactivado)', () => {
    // TECHO_NACIONAL_RATIO = 1 por decisión de producto: lo que se repite en
    // muchos medios va a todas las páginas, sin recorte.
    const maxima = alcancePorCobertura(20, 9, 13, { esNacional: true });
    expect(maxima).toBe(13);
  });

  it('el techo nacional no aplica a una región chica (ya está limitada por sus páginas)', () => {
    // 2 páginas elegibles en el departamento: salen las 2, sin techo que recortar
    expect(alcancePorCobertura(1, 9, 2, { esNacional: false })).toBe(2);
  });
});
