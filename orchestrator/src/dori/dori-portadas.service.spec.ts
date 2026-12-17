import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { NotaPrensa } from '../notas-prensa/nota-prensa.schema';
import { Pagina } from '../paginas/pagina.schema';
import { Portada } from '../portadas/portada.schema';
import { DoriPortadasService } from './dori-portadas.service';

// "Hoy" en La Paz es 2026-09-23 aunque en UTC ya sea el 24 (22:00 La Paz).
const AHORA = new Date('2026-09-24T02:00:00Z');
const HOY = '2026-09-23';

type Doc = Record<string, unknown>;

// Mongo falso: filtra de verdad (igualdad, $in, $lt, ObjectId por valor) para
// que el test ejercite las consultas y no solo el post-proceso. Solo expone
// lectura; cualquier otro método queda registrado en `escrituras`.
function coincide(valor: unknown, condicion: unknown): boolean {
  if (condicion && typeof condicion === 'object' && !(condicion instanceof Types.ObjectId)) {
    const c = condicion as Record<string, unknown>;
    if ('$in' in c) return (c.$in as unknown[]).some((v) => String(v) === String(valor));
    if ('$lt' in c) return String(valor) < String(c.$lt);
  }
  return String(valor) === String(condicion);
}

// aggregate entra porque un $out/$merge escribe.
const METODOS_QUE_ESCRIBEN = new Set([
  'create', 'insertMany', 'save', 'updateOne', 'updateMany', 'replaceOne', 'bulkWrite',
  'findOneAndUpdate', 'findByIdAndUpdate', 'findOneAndReplace', 'deleteOne', 'deleteMany',
  'findOneAndDelete', 'findByIdAndDelete', 'aggregate',
]);

function modeloFalso(docs: Doc[], escrituras: string[]) {
  const consulta = (filtro: Doc, uno: boolean) => {
    let resultado = docs.filter((d) => Object.entries(filtro).every(([k, c]) => coincide(d[k], c)));
    const q = {
      sort: (orden: Record<string, 1 | -1>) => {
        const [campo, dir] = Object.entries(orden)[0];
        resultado = [...resultado].sort((a, b) => (String(a[campo]) < String(b[campo]) ? -dir : dir));
        return q;
      },
      select: () => q,
      lean: () => q,
      exec: async () => (uno ? (resultado[0] ?? null) : resultado),
    };
    return q;
  };
  const lectura = {
    find: (filtro: Doc = {}) => consulta(filtro, false),
    findOne: (filtro: Doc = {}) => consulta(filtro, true),
  };
  return new Proxy(lectura, {
    get: (objetivo, prop: string) => {
      if (prop in objetivo) return objetivo[prop as keyof typeof objetivo];
      if (!METODOS_QUE_ESCRIBEN.has(prop)) return undefined; // p. ej. hooks que Nest consulta
      escrituras.push(prop);
      return () => {
        throw new Error(`escritura no permitida: ${prop}`);
      };
    },
  });
}

const oid = () => new Types.ObjectId();

function portada(paginaId: Types.ObjectId, notas: Array<[Types.ObjectId, number]>, extra: Doc = {}): Doc {
  return {
    _id: oid(),
    pagina_id: paginaId,
    fecha: HOY,
    estado: 'enviada',
    numero_edicion: 1,
    notas: notas.map(([id, posicion]) => ({ nota_prensa_id: id, posicion, origen: 'auto' })),
    ...extra,
  };
}

describe('DoriPortadasService', () => {
  let escrituras: string[];

  async function servicio(portadas: Doc[], notas: Doc[], paginas: Doc[]) {
    escrituras = [];
    const ref = await Test.createTestingModule({
      providers: [
        DoriPortadasService,
        { provide: getModelToken(Portada.name), useValue: modeloFalso(portadas, escrituras) },
        { provide: getModelToken(NotaPrensa.name), useValue: modeloFalso(notas, escrituras) },
        { provide: getModelToken(Pagina.name), useValue: modeloFalso(paginas, escrituras) },
      ],
    }).compile();
    return ref.get(DoriPortadasService);
  }

  const nota = (id: Types.ObjectId, titulo: string, extra: Doc = {}): Doc => ({
    _id: id,
    titulo,
    extracto: `Extracto de ${titulo}`,
    cuerpo: `Cuerpo de ${titulo}`,
    ...extra,
  });

  it('agrupa por nota y ordena por portadas desc y, a igualdad, por mejor posición asc', async () => {
    const [a, b, c] = [oid(), oid(), oid()];
    const [n1, n2, n3, n4] = [oid(), oid(), oid(), oid()];
    const svc = await servicio(
      [
        portada(a, [[n1, 3], [n2, 1], [n4, 2]]),
        portada(b, [[n1, 2], [n2, 1]]),
        portada(c, [[n1, 5], [n3, 1]]),
      ],
      [nota(n1, 'Uno'), nota(n2, 'Dos'), nota(n3, 'Tres'), nota(n4, 'Cuatro')],
      [
        { _id: a, nombre: 'Radar Illimani' },
        { _id: b, nombre: 'Alteño Alerta' },
        { _id: c, nombre: 'Cocha Trending' },
      ],
    );

    const r = await svc.portadasHoy(AHORA);

    expect(r.fecha).toBe(HOY);
    expect(r.medios).toBe(3);
    expect(r.notas.map((n) => n.titulo)).toEqual(['Uno', 'Dos', 'Tres', 'Cuatro']);
    expect(r.notas[0]).toEqual({
      titulo: 'Uno',
      extracto: 'Extracto de Uno',
      en_portadas: 3,
      medios: ['Alteño Alerta', 'Cocha Trending', 'Radar Illimani'],
    });
    expect(r.notas[1].en_portadas).toBe(2);
    expect(r.notas[2].medios).toEqual(['Cocha Trending']);
  });

  it('por medio usa solo la edición más alta del día', async () => {
    const a = oid();
    const [vieja, nueva] = [oid(), oid()];
    const svc = await servicio(
      [
        portada(a, [[vieja, 1]], { numero_edicion: 5 }),
        portada(a, [[nueva, 1]], { numero_edicion: 6 }),
      ],
      [nota(vieja, 'Vieja'), nota(nueva, 'Nueva')],
      [{ _id: a, nombre: 'Radar Illimani' }],
    );

    const r = await svc.portadasHoy(AHORA);

    expect(r.medios).toBe(1);
    expect(r.notas.map((n) => n.titulo)).toEqual(['Nueva']);
  });

  it('solo cuenta portadas generada|enviada', async () => {
    const [a, b] = [oid(), oid()];
    const [n1, n2] = [oid(), oid()];
    const svc = await servicio(
      [portada(a, [[n1, 1]]), portada(b, [[n2, 1]], { estado: 'error' })],
      [nota(n1, 'Buena'), nota(n2, 'De la fallida')],
      [{ _id: a, nombre: 'A' }, { _id: b, nombre: 'B' }],
    );

    const r = await svc.portadasHoy(AHORA);

    expect(r.medios).toBe(1);
    expect(r.notas.map((n) => n.titulo)).toEqual(['Buena']);
  });

  it('sin portadas de hoy usa la fecha más reciente ANTERIOR, nunca la edición de mañana ya armada', async () => {
    const a = oid();
    const [deAnteayer, deAyer, deManana] = [oid(), oid(), oid()];
    const svc = await servicio(
      [
        portada(a, [[deAnteayer, 1]], { fecha: '2026-09-21' }),
        portada(a, [[deAyer, 1]], { fecha: '2026-09-22' }),
        portada(a, [[deManana, 1]], { fecha: '2026-09-24', estado: 'generada' }),
      ],
      [nota(deAnteayer, 'Anteayer'), nota(deAyer, 'Ayer'), nota(deManana, 'Mañana')],
      [{ _id: a, nombre: 'A' }],
    );

    const r = await svc.portadasHoy(AHORA);

    expect(r.fecha).toBe('2026-09-22');
    expect(r.notas.map((n) => n.titulo)).toEqual(['Ayer']);
  });

  it('sin portadas en ninguna fecha devuelve notas vacías', async () => {
    const svc = await servicio([], [], []);

    await expect(svc.portadasHoy(AHORA)).resolves.toEqual({ fecha: HOY, medios: 0, notas: [], regiones: [] });
  });

  it('respeta los límites: 10 notas, título ≤ 200, extracto ≤ 300, medios por nota ≤ 20', async () => {
    const paginas = Array.from({ length: 25 }, (_, i) => ({ _id: oid(), nombre: `Medio ${String(i).padStart(2, '0')}` }));
    const larga = oid();
    const otras = Array.from({ length: 12 }, () => oid());
    const tituloLargo = 'palabra '.repeat(40); // 320 caracteres
    const extractoLargo = 'texto '.repeat(80); // 480 caracteres
    const svc = await servicio(
      paginas.map((p, i) =>
        portada(p._id, [[larga, 1], ...(i === 0 ? otras.map((id, j) => [id, j + 2] as [Types.ObjectId, number]) : [])]),
      ),
      [nota(larga, tituloLargo, { extracto: extractoLargo }), ...otras.map((id, j) => nota(id, `Otra ${j}`))],
      paginas,
    );

    const r = await svc.portadasHoy(AHORA);

    expect(r.medios).toBe(25);
    expect(r.notas).toHaveLength(10);
    const [primera] = r.notas;
    expect(primera.en_portadas).toBe(25);
    expect(primera.medios).toHaveLength(20);
    expect(primera.titulo.length).toBeLessThanOrEqual(200);
    expect(primera.titulo.endsWith('…')).toBe(true);
    expect(primera.extracto.length).toBeLessThanOrEqual(300);
    expect(primera.extracto.endsWith('…')).toBe(true);
  });

  it('sin extracto usa el cuerpo, y saltea notas que ya no existen', async () => {
    const a = oid();
    const [sinExtracto, borrada] = [oid(), oid()];
    const svc = await servicio(
      [portada(a, [[borrada, 1], [sinExtracto, 2]])],
      [nota(sinExtracto, 'Sin extracto', { extracto: undefined, cuerpo: '  Primer   párrafo\n\nsegundo.  ' })],
      [{ _id: a, nombre: 'A' }],
    );

    const r = await svc.portadasHoy(AHORA);

    expect(r.notas).toEqual([
      { titulo: 'Sin extracto', extracto: 'Primer párrafo segundo.', en_portadas: 1, medios: ['A'] },
    ]);
  });

  describe('regiones', () => {
    it('agrupa por región, ordena regiones por medios desc y deja intactos los campos existentes', async () => {
      const [scz1, scz2, lpz, sinRegion] = [oid(), oid(), oid(), oid()];
      const [n1, n2, n3] = [oid(), oid(), oid()];
      const svc = await servicio(
        [
          portada(scz1, [[n1, 1], [n2, 2]]),
          portada(scz2, [[n1, 3], [n3, 1]]),
          portada(lpz, [[n2, 1]]),
          portada(sinRegion, [[n1, 1]]),
        ],
        [nota(n1, 'Uno'), nota(n2, 'Dos'), nota(n3, 'Tres')],
        [
          { _id: scz1, nombre: 'Oriente Noticias', region: 'Santa Cruz' },
          { _id: scz2, nombre: 'Voces del Oriente', region: 'Santa Cruz' },
          { _id: lpz, nombre: 'Radar Illimani', region: 'La Paz' },
          { _id: sinRegion, nombre: 'Sin Región' },
        ],
      );

      const r = await svc.portadasHoy(AHORA);

      // Contrato previo, exacto: los medios sin región siguen contando acá.
      expect(r.fecha).toBe(HOY);
      expect(r.medios).toBe(4);
      expect(r.notas).toEqual([
        {
          titulo: 'Uno',
          extracto: 'Extracto de Uno',
          en_portadas: 3,
          medios: ['Oriente Noticias', 'Sin Región', 'Voces del Oriente'],
        },
        { titulo: 'Dos', extracto: 'Extracto de Dos', en_portadas: 2, medios: ['Oriente Noticias', 'Radar Illimani'] },
        { titulo: 'Tres', extracto: 'Extracto de Tres', en_portadas: 1, medios: ['Voces del Oriente'] },
      ]);

      // Desglose: sin la página sin región; Santa Cruz (2 medios) antes que La Paz (1).
      expect(r.regiones).toEqual([
        {
          region: 'Santa Cruz',
          medios: 2,
          notas: [
            // n1: mejor posición 1, en 2 portadas; n3: posición 1, en 1 → gana n1 a igualdad de posición.
            { titulo: 'Uno', en_portadas: 2 },
            { titulo: 'Tres', en_portadas: 1 },
            { titulo: 'Dos', en_portadas: 1 },
          ],
        },
        { region: 'La Paz', medios: 1, notas: [{ titulo: 'Dos', en_portadas: 1 }] },
      ]);
    });

    it('ordena por mejor posición antes que por cantidad de portadas', async () => {
      const [a, b] = [oid(), oid()];
      const [enDos, primeraEnUna] = [oid(), oid()];
      const svc = await servicio(
        [portada(a, [[enDos, 4], [primeraEnUna, 1]]), portada(b, [[enDos, 5]])],
        [nota(enDos, 'En dos'), nota(primeraEnUna, 'Primera en una')],
        [
          { _id: a, nombre: 'A', region: 'Oruro' },
          { _id: b, nombre: 'B', region: 'Oruro' },
        ],
      );

      const r = await svc.portadasHoy(AHORA);

      expect(r.regiones[0].notas).toEqual([
        { titulo: 'Primera en una', en_portadas: 1 },
        { titulo: 'En dos', en_portadas: 2 },
      ]);
    });

    it('como mucho 5 notas por región, con título ≤ 200', async () => {
      const a = oid();
      const ids = Array.from({ length: 8 }, () => oid());
      const svc = await servicio(
        [portada(a, ids.map((id, i) => [id, i + 1] as [Types.ObjectId, number]))],
        ids.map((id, i) => nota(id, i === 0 ? 'titular '.repeat(40) : `Nota ${i}`)),
        [{ _id: a, nombre: 'A', region: 'Potosí' }],
      );

      const r = await svc.portadasHoy(AHORA);

      expect(r.regiones[0].notas).toHaveLength(5);
      expect(r.regiones[0].notas[0].titulo.length).toBeLessThanOrEqual(200);
      expect(r.regiones[0].notas.map((n) => n.titulo).slice(1)).toEqual(['Nota 1', 'Nota 2', 'Nota 3', 'Nota 4']);
    });

    it('usa la misma edición más alta por medio que el resumen', async () => {
      const a = oid();
      const [vieja, nueva] = [oid(), oid()];
      const svc = await servicio(
        [portada(a, [[vieja, 1]], { numero_edicion: 1 }), portada(a, [[nueva, 1]], { numero_edicion: 2 })],
        [nota(vieja, 'Vieja'), nota(nueva, 'Nueva')],
        [{ _id: a, nombre: 'A', region: 'Beni' }],
      );

      const r = await svc.portadasHoy(AHORA);

      expect(r.regiones).toEqual([{ region: 'Beni', medios: 1, notas: [{ titulo: 'Nueva', en_portadas: 1 }] }]);
    });

    it('sin medios con región, regiones queda vacío pero el resumen no cambia', async () => {
      const a = oid();
      const n = oid();
      const svc = await servicio([portada(a, [[n, 1]])], [nota(n, 'X')], [{ _id: a, nombre: 'A' }]);

      const r = await svc.portadasHoy(AHORA);

      expect(r.regiones).toEqual([]);
      expect(r.medios).toBe(1);
      expect(r.notas).toHaveLength(1);
    });
  });

  it('no escribe nada en Mongo', async () => {
    const a = oid();
    const n = oid();
    const svc = await servicio([portada(a, [[n, 1]])], [nota(n, 'X')], [{ _id: a, nombre: 'A' }]);

    await svc.portadasHoy(AHORA);
    expect(escrituras).toEqual([]);

    // También el camino de "no hay nada de hoy" (busca la fecha anterior).
    const vacio = await servicio([], [], []);
    await vacio.portadasHoy(AHORA);
    expect(escrituras).toEqual([]);
  });
});
