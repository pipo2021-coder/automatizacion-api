import {
  armarSlots, ordenarCandidatos, CandidatoPortada, MINIMO_NOTAS_PORTADA,
} from './candidatos';

function candidato(sobra: Partial<CandidatoPortada> & { notaPrensaId: string }): CandidatoPortada {
  return {
    titulo: `Nota ${sobra.notaPrensaId}`,
    cobertura: 1,
    fecha: new Date('2026-07-30T10:00:00Z'),
    origenPool: 'propia',
    imagenPath: '/img/x.jpg',
    ...sobra,
  };
}

describe('ordenarCandidatos', () => {
  it('propias antes que relleno, luego cobertura desc, luego fecha desc', () => {
    const orden = ordenarCandidatos([
      candidato({ notaPrensaId: 'relleno-alta', origenPool: 'relleno', cobertura: 9 }),
      candidato({ notaPrensaId: 'propia-baja', cobertura: 2 }),
      candidato({ notaPrensaId: 'propia-alta', cobertura: 5 }),
      candidato({ notaPrensaId: 'propia-alta-vieja', cobertura: 5, fecha: new Date('2026-07-30T08:00:00Z') }),
    ]);
    expect(orden.map((c) => c.notaPrensaId)).toEqual([
      'propia-alta', 'propia-alta-vieja', 'propia-baja', 'relleno-alta',
    ]);
  });
});

describe('armarSlots', () => {
  it('llena auto por ranking y marca suficientes con 3+', () => {
    const { slots, suficientes } = armarSlots({
      candidatos: [
        candidato({ notaPrensaId: 'a', cobertura: 5 }),
        candidato({ notaPrensaId: 'b', cobertura: 3 }),
        candidato({ notaPrensaId: 'c', cobertura: 1 }),
      ],
      fijados: [], flags: [], totalSlots: 6,
    });
    expect(suficientes).toBe(true);
    expect(slots[0]).toMatchObject({ posicion: 1, origen: 'auto' });
    expect(slots[0].candidato!.notaPrensaId).toBe('a');
    expect(slots[3].candidato).toBeNull();
    expect(slots).toHaveLength(6);
  });

  it('el principal auto exige imagen: el mejor sin imagen baja a secundaria', () => {
    const { slots } = armarSlots({
      candidatos: [
        candidato({ notaPrensaId: 'mejor-sin-imagen', cobertura: 9, imagenPath: undefined }),
        candidato({ notaPrensaId: 'con-imagen', cobertura: 5 }),
        candidato({ notaPrensaId: 'otra', cobertura: 1 }),
      ],
      fijados: [], flags: [], totalSlots: 6,
    });
    expect(slots[0].candidato!.notaPrensaId).toBe('con-imagen');
    expect(slots[1].candidato!.notaPrensaId).toBe('mejor-sin-imagen');
  });

  it('menos de 3 notas → suficientes false', () => {
    const { suficientes } = armarSlots({
      candidatos: [candidato({ notaPrensaId: 'a' }), candidato({ notaPrensaId: 'b' })],
      fijados: [], flags: [], totalSlots: 6,
    });
    expect(suficientes).toBe(false);
    expect(MINIMO_NOTAS_PORTADA).toBe(3);
  });

  it('fijado manual pisa el ranking y la nota no se duplica en otro slot', () => {
    const { slots } = armarSlots({
      candidatos: [
        candidato({ notaPrensaId: 'a', cobertura: 9 }),
        candidato({ notaPrensaId: 'b', cobertura: 5 }),
        candidato({ notaPrensaId: 'c', cobertura: 1 }),
      ],
      fijados: [{ posicion: 1, notaPrensaId: 'c', origen: 'manual' }],
      flags: [], totalSlots: 6,
    });
    expect(slots[0]).toMatchObject({ origen: 'fijada_manual' });
    expect(slots[0].candidato!.notaPrensaId).toBe('c');
    const ids = slots.filter((s) => s.candidato).map((s) => s.candidato!.notaPrensaId);
    expect(ids.filter((id) => id === 'c')).toHaveLength(1);
  });

  it('flag va a su posicion preferida como fijada_flag', () => {
    const { slots } = armarSlots({
      candidatos: [
        candidato({ notaPrensaId: 'a', cobertura: 9 }),
        candidato({ notaPrensaId: 'flag-x', cobertura: 1 }),
        candidato({ notaPrensaId: 'b', cobertura: 5 }),
      ],
      fijados: [],
      flags: [{ notaPrensaId: 'flag-x', posicionPreferida: 2, fecha: new Date() }],
      totalSlots: 6,
    });
    expect(slots[1]).toMatchObject({ origen: 'fijada_flag' });
    expect(slots[1].candidato!.notaPrensaId).toBe('flag-x');
  });

  it('dos flags a la misma posicion: gana la más reciente, la otra se corre al siguiente libre', () => {
    const { slots } = armarSlots({
      candidatos: [
        candidato({ notaPrensaId: 'flag-vieja' }),
        candidato({ notaPrensaId: 'flag-nueva' }),
        candidato({ notaPrensaId: 'x' }),
      ],
      fijados: [],
      flags: [
        { notaPrensaId: 'flag-vieja', posicionPreferida: 1, fecha: new Date('2026-07-30T08:00:00Z') },
        { notaPrensaId: 'flag-nueva', posicionPreferida: 1, fecha: new Date('2026-07-30T09:00:00Z') },
      ],
      totalSlots: 6,
    });
    expect(slots[0].candidato!.notaPrensaId).toBe('flag-nueva');
    expect(slots[1].candidato!.notaPrensaId).toBe('flag-vieja');
    expect(slots[1].origen).toBe('fijada_flag');
  });

  it('flag con posicionPreferida negativa no crashea y cae al siguiente slot libre', () => {
    const { slots } = armarSlots({
      candidatos: [
        candidato({ notaPrensaId: 'a', cobertura: 9 }),
        candidato({ notaPrensaId: 'flag-negativa', cobertura: 1 }),
        candidato({ notaPrensaId: 'b', cobertura: 5 }),
      ],
      fijados: [],
      flags: [{ notaPrensaId: 'flag-negativa', posicionPreferida: -2, fecha: new Date() }],
      totalSlots: 6,
    });
    expect(slots[0]).toMatchObject({ origen: 'fijada_flag' });
    expect(slots[0].candidato!.notaPrensaId).toBe('flag-negativa');
  });

  it('fijado de una nota que ya no está entre los candidatos se ignora (slot vuelve a auto)', () => {
    const { slots } = armarSlots({
      candidatos: [candidato({ notaPrensaId: 'a' }), candidato({ notaPrensaId: 'b' }), candidato({ notaPrensaId: 'c' })],
      fijados: [{ posicion: 1, notaPrensaId: 'despublicada', origen: 'manual' }],
      flags: [], totalSlots: 6,
    });
    expect(slots[0].origen).toBe('auto');
    expect(slots[0].candidato!.notaPrensaId).toBe('a');
  });

  it('slotsConFoto generaliza la regla de imagen a otras posiciones (no solo la 1)', () => {
    const { slots } = armarSlots({
      candidatos: [
        candidato({ notaPrensaId: 'sin-imagen-alta', cobertura: 9, imagenPath: undefined }),
        candidato({ notaPrensaId: 'con-imagen-media', cobertura: 5 }),
        candidato({ notaPrensaId: 'otra', cobertura: 1 }),
      ],
      fijados: [], flags: [], totalSlots: 6,
      slotsConFoto: [2],
    });
    // slot 1 ya no exige imagen (no está en slotsConFoto): va el de mayor cobertura aunque no tenga.
    expect(slots[0].candidato!.notaPrensaId).toBe('sin-imagen-alta');
    // slot 2 exige imagen: el sin-imagen no puede ir ahí aunque tuviera más cobertura.
    expect(slots[1].candidato!.notaPrensaId).toBe('con-imagen-media');
  });

  it('sin slotsConFoto, el default sigue siendo [1] (compatibilidad con templates viejos)', () => {
    const { slots } = armarSlots({
      candidatos: [
        candidato({ notaPrensaId: 'mejor-sin-imagen', cobertura: 9, imagenPath: undefined }),
        candidato({ notaPrensaId: 'con-imagen', cobertura: 5 }),
      ],
      fijados: [], flags: [], totalSlots: 6,
    });
    expect(slots[0].candidato!.notaPrensaId).toBe('con-imagen');
    expect(slots[1].candidato!.notaPrensaId).toBe('mejor-sin-imagen');
  });

  it('relleno nunca desplaza a una propia aunque tenga más cobertura', () => {
    const { slots } = armarSlots({
      candidatos: [
        candidato({ notaPrensaId: 'relleno', origenPool: 'relleno', cobertura: 99 }),
        candidato({ notaPrensaId: 'propia1', cobertura: 1 }),
        candidato({ notaPrensaId: 'propia2', cobertura: 1 }),
      ],
      fijados: [], flags: [], totalSlots: 3,
    });
    const ids = slots.map((s) => s.candidato?.notaPrensaId);
    expect(ids.indexOf('propia1')).toBeLessThan(ids.indexOf('relleno'));
    expect(ids.indexOf('propia2')).toBeLessThan(ids.indexOf('relleno'));
  });

  describe('asignacionIa (Task 23, Capa 1)', () => {
    it('pisa el ranking determinista en las posiciones asignadas, con origen auto', () => {
      const { slots } = armarSlots({
        candidatos: [
          candidato({ notaPrensaId: 'a', cobertura: 9 }),
          candidato({ notaPrensaId: 'b', cobertura: 1 }),
        ],
        fijados: [], flags: [], totalSlots: 3,
        asignacionIa: new Map([
          [1, 'b'],
          [2, 'a'],
        ]),
      });
      expect(slots[0].candidato!.notaPrensaId).toBe('b');
      expect(slots[0].origen).toBe('auto');
      expect(slots[1].candidato!.notaPrensaId).toBe('a');
    });

    it('nunca pisa un fijado: esa entrada de la IA se ignora y el resto se aplica', () => {
      const { slots } = armarSlots({
        candidatos: [
          candidato({ notaPrensaId: 'fijada', cobertura: 1 }),
          candidato({ notaPrensaId: 'b', cobertura: 2 }),
          candidato({ notaPrensaId: 'c', cobertura: 3 }),
        ],
        fijados: [{ posicion: 2, notaPrensaId: 'fijada', origen: 'manual' }],
        flags: [], totalSlots: 3,
        asignacionIa: new Map([
          [2, 'b'], // posición ya ocupada por la fijada — se ignora
          [3, 'b'],
        ]),
      });
      expect(slots[1].candidato!.notaPrensaId).toBe('fijada');
      expect(slots[1].origen).toBe('fijada_manual');
      expect(slots[2].candidato!.notaPrensaId).toBe('b');
    });

    it('slot con foto asignado a una nota sin imagen cae al ranking sin invalidar el resto', () => {
      const { slots } = armarSlots({
        candidatos: [
          candidato({ notaPrensaId: 'sin-imagen', cobertura: 9, imagenPath: undefined }),
          candidato({ notaPrensaId: 'con-imagen', cobertura: 5 }),
          candidato({ notaPrensaId: 'otra', cobertura: 1 }),
        ],
        fijados: [], flags: [], totalSlots: 3,
        asignacionIa: new Map([
          [1, 'sin-imagen'], // posición 1 exige foto — esta entrada se descarta
          [2, 'otra'],
        ]),
      });
      expect(slots[0].candidato!.notaPrensaId).toBe('con-imagen'); // ranking, no IA
      expect(slots[1].candidato!.notaPrensaId).toBe('otra'); // el resto de la IA sigue vivo
    });

    it('sin asignacionIa el resultado es idéntico al de antes de la task (ranking puro)', () => {
      const entrada = {
        candidatos: [
          candidato({ notaPrensaId: 'a', cobertura: 5 }),
          candidato({ notaPrensaId: 'b', cobertura: 3 }),
        ],
        fijados: [], flags: [], totalSlots: 3,
      };
      expect(armarSlots(entrada)).toEqual(armarSlots({ ...entrada, asignacionIa: undefined }));
      expect(armarSlots(entrada).slots[0].candidato!.notaPrensaId).toBe('a');
    });
  });
});
