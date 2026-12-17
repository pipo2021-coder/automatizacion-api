import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { CandidatosService } from './candidatos.service';
import { NotaPrensa } from '../notas-prensa/nota-prensa.schema';
import { DestinoWordpress } from '../notas-prensa/destino-wordpress.schema';
import { Noticia } from '../noticias/noticia.schema';

describe('CandidatosService', () => {
  let service: CandidatosService;
  const destinoFind = jest.fn();
  const notaFind = jest.fn();
  const notaFindById = jest.fn();
  const noticiaFind = jest.fn();

  const paginaId = new Types.ObjectId();
  const pagina = { _id: paginaId, nombre: 'Radar', region: 'La Paz' } as any;

  // Fixtures reconfigurables por test. Los mocks de los modelos ruteán por
  // la FORMA del filtro (no por orden de llamada) — poolPropio y flagsDelDia
  // llaman a notaModel.find/destinoModel.find con filtros distinguibles, y
  // poolPropio a veces ni siquiera llama a notaModel.find (si no hay
  // destinos), así que mockear "por orden de llamada" es frágil.
  let destinosPropios: any[];
  let destinosDespublicados: any[];
  let notasPool: any[];
  let notasFlag: any[];
  let noticiaCobertura: any;
  let noticiasRelleno: any[];
  let notasPorId: Record<string, any>;
  let notasRescatadas: any[];

  beforeEach(async () => {
    jest.clearAllMocks();
    destinosPropios = [];
    destinosDespublicados = [];
    notasPool = [];
    notasFlag = [];
    noticiaCobertura = null;
    noticiasRelleno = [];
    notasPorId = {};
    notasRescatadas = [];

    destinoFind.mockImplementation((filtro: any) => ({
      exec: jest.fn().mockResolvedValue(
        filtro?.estado === 'despublicado' ? destinosDespublicados : destinosPropios,
      ),
    }));
    notaFind.mockImplementation((filtro: any) => ({
      exec: jest.fn().mockImplementation(async () => {
        if (filtro?.destacar_portada) return notasFlag;
        // poolPropio y el rescate de bloqueadas piden ambos por _id: se
        // responde desde el universo de notas, filtrando por los ids pedidos
        // (rutear por "forma del filtro" no alcanza acá, son idénticos).
        if (filtro?._id?.$in) {
          const ids = filtro._id.$in.map(String);
          return [...notasPool, ...notasRescatadas].filter((n: any) => ids.includes(String(n._id)));
        }
        return notasPool;
      }),
    }));
    notaFindById.mockImplementation((id: any) => ({
      exec: jest.fn().mockResolvedValue(notasPorId[String(id)] ?? null),
    }));
    // La cobertura pasó de una consulta POR NOTA (`findOne`) a una sola para
    // todo el lote, así que se rutea por la forma del filtro como el resto de
    // los mocks de acá: `notas_prensa_ids` = cobertura, cualquier otra cosa =
    // el pool de relleno.
    noticiaFind.mockImplementation((filtro: any) => ({
      exec: jest
        .fn()
        .mockResolvedValue(filtro?.notas_prensa_ids ? (noticiaCobertura ? [noticiaCobertura] : []) : noticiasRelleno),
    }));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CandidatosService,
        { provide: getModelToken(DestinoWordpress.name), useValue: { find: destinoFind } },
        { provide: getModelToken(NotaPrensa.name), useValue: { find: notaFind, findById: notaFindById } },
        { provide: getModelToken(Noticia.name), useValue: { find: noticiaFind } },
      ],
    }).compile();
    service = module.get(CandidatosService);
  });

  // El pool es una ventana móvil de 24h: una nota bloqueada a las 10:00 podía
  // quedar fuera para cuando corre la generación de las 21:00, y el bloqueo se
  // ignoraba en silencio (colocarFijadosYFlags la busca en el pool). Un
  // bloqueo tiene que aguantar hasta que la edición se arme.
  it('rescata una nota bloqueada que ya salió de la ventana de 24h', async () => {
    const vieja = new Types.ObjectId();
    notasRescatadas = [
      { _id: vieja, titulo: 'Nota de anteayer', extracto: 'x', paginas_ids: [paginaId], imagenes_paths: ['/img/v.jpg'], createdAt: new Date('2026-08-09T10:00:00Z') },
    ];

    const { candidatos } = await service.obtenerCandidatos(pagina, 6, [String(vieja)]);

    expect(candidatos.map((c) => c.notaPrensaId)).toContain(String(vieja));
  });

  it('no duplica una bloqueada que ya está en el pool', async () => {
    const notaId = new Types.ObjectId();
    destinosPropios = [{ nota_id: notaId, pagina_id: paginaId, estado: 'publicado' }];
    notasPool = [
      { _id: notaId, titulo: 'En el pool', paginas_ids: [paginaId], createdAt: new Date() },
    ];
    notasRescatadas = notasPool;

    const { candidatos } = await service.obtenerCandidatos(pagina, 6, [String(notaId)]);

    expect(candidatos.filter((c) => c.notaPrensaId === String(notaId))).toHaveLength(1);
  });

  it('una bloqueada que ya no existe simplemente no se rescata', async () => {
    const borrada = new Types.ObjectId();

    const { candidatos } = await service.obtenerCandidatos(pagina, 6, [String(borrada)]);

    expect(candidatos.map((c) => c.notaPrensaId)).not.toContain(String(borrada));
  });

  it('arma candidatos propios desde destinos publicados con el contenido por página', async () => {
    const notaId = new Types.ObjectId();
    destinosPropios = [
      { nota_id: notaId, pagina_id: paginaId, estado: 'publicado', titulo_ia: 'Título IA', extracto_ia: 'Bajada IA', imagen_path: '/img/d.jpg' },
    ];
    notasPool = [
      { _id: notaId, titulo: 'Base', extracto: 'Base', paginas_ids: [paginaId], imagenes_paths: ['/img/n.jpg'], destacar_portada: false, createdAt: new Date() },
    ];
    noticiaCobertura = {
      notas_prensa_ids: [notaId],
      paginas_publicadas: [paginaId, new Types.ObjectId(), new Types.ObjectId()],
    };

    const { candidatos } = await service.obtenerCandidatos(pagina, 6);
    expect(candidatos).toHaveLength(1);
    expect(candidatos[0]).toMatchObject({
      titulo: 'Título IA',
      extracto: 'Bajada IA',
      imagenPath: '/img/d.jpg',
      cobertura: 3,
      origenPool: 'propia',
    });
  });

  // El tablero rearma este pool en CADA acción del editor, y antes resolvía la
  // cobertura con una consulta por nota: medido contra producción el
  // 2026-08-12, 1025 ms para 60 notas contra 20 ms en una sola consulta.
  it('resuelve la cobertura de todas las notas en una sola consulta, no una por nota', async () => {
    const ids = Array.from({ length: 12 }, () => new Types.ObjectId());
    destinosPropios = ids.map((id) => ({ nota_id: id, pagina_id: paginaId, estado: 'publicado' }));
    notasPool = ids.map((id) => ({
      _id: id,
      titulo: 'Nota',
      extracto: 'x',
      paginas_ids: [paginaId],
      createdAt: new Date(),
    }));
    noticiaCobertura = { notas_prensa_ids: ids, paginas_publicadas: [paginaId, new Types.ObjectId()] };

    const { candidatos } = await service.obtenerCandidatos(pagina, 20);

    expect(candidatos).toHaveLength(12);
    expect(candidatos.every((c) => c.cobertura === 2)).toBe(true);
    const consultasDeCobertura = noticiaFind.mock.calls.filter(
      ([filtro]) => (filtro as any)?.notas_prensa_ids,
    );
    expect(consultasDeCobertura).toHaveLength(1);
    expect((consultasDeCobertura[0][0] as any).notas_prensa_ids.$in).toHaveLength(12);
  });

  it('calcula cobertura desde la noticia (paginas_publicadas.length) y cae a paginas_ids.length si la nota no viene de una noticia (origen usuario)', async () => {
    const notaId = new Types.ObjectId();
    destinosPropios = [{ nota_id: notaId, pagina_id: paginaId, estado: 'publicado' }];
    notasPool = [
      {
        _id: notaId,
        titulo: 'Nota de usuario',
        extracto: 'Extracto',
        paginas_ids: [paginaId, new Types.ObjectId()],
        imagen_path: '/img/legacy.jpg',
        destacar_portada: false,
        createdAt: new Date(),
      },
    ];
    noticiaCobertura = null; // sin noticia asociada → fallback a paginas_ids.length

    const { candidatos } = await service.obtenerCandidatos(pagina, 6);
    expect(candidatos).toHaveLength(1);
    expect(candidatos[0]).toMatchObject({
      cobertura: 2,
      origenPool: 'propia',
      imagenPath: '/img/legacy.jpg',
    });
  });

  it('rellena con noticias de la red que no incluyen la página, priorizando región del grupo, luego hermanas, luego el resto', async () => {
    const notaGrupoId = new Types.ObjectId();
    const notaHermanaId = new Types.ObjectId();
    const notaRestoId = new Types.ObjectId();

    // Página de La Paz: grupo = [La Paz, El Alto]; hermanas de macro occidente = [El Alto, Oruro, Potosí].
    noticiasRelleno = [
      {
        _id: new Types.ObjectId(),
        region: 'Santa Cruz', // resto
        notas_prensa_ids: [notaRestoId],
        paginas_publicadas: [new Types.ObjectId()],
        cobertura_medios: 5,
      },
      {
        _id: new Types.ObjectId(),
        region: 'Oruro', // hermana (macro occidente)
        notas_prensa_ids: [notaHermanaId],
        paginas_publicadas: [new Types.ObjectId()],
        cobertura_medios: 1,
      },
      {
        _id: new Types.ObjectId(),
        region: 'El Alto', // grupo (La Paz + El Alto)
        notas_prensa_ids: [notaGrupoId],
        paginas_publicadas: [new Types.ObjectId(), new Types.ObjectId()],
        cobertura_medios: 1,
      },
    ];
    notasPorId = {
      [String(notaGrupoId)]: { _id: notaGrupoId, titulo: 'Grupo', extracto: 'Extracto', imagenes_paths: ['/img/x.jpg'], createdAt: new Date() },
      [String(notaHermanaId)]: { _id: notaHermanaId, titulo: 'Hermana', extracto: 'Extracto', imagenes_paths: ['/img/x.jpg'], createdAt: new Date() },
      [String(notaRestoId)]: { _id: notaRestoId, titulo: 'Resto', extracto: 'Extracto', imagenes_paths: ['/img/x.jpg'], createdAt: new Date() },
    };

    const { candidatos } = await service.obtenerCandidatos(pagina, 3);
    expect(candidatos).toHaveLength(3);
    expect(candidatos.map((c) => c.notaPrensaId)).toEqual([
      String(notaGrupoId),
      String(notaHermanaId),
      String(notaRestoId),
    ]);
    expect(candidatos.every((c) => c.origenPool === 'relleno')).toBe(true);
  });

  it('flags: una nota destacar_portada dentro de la ventana con la página en paginas_ids aparece como flag y como candidato si no estaba en el pool', async () => {
    const notaFlagId = new Types.ObjectId();
    notasFlag = [
      {
        _id: notaFlagId,
        titulo: 'Nota destacada',
        extracto: 'Extracto',
        paginas_ids: [paginaId],
        imagenes_paths: ['/img/flag.jpg'],
        destacar_portada: true,
        posicion_portada: 1,
        createdAt: new Date(),
      },
    ];
    // Sin pool propio (destinosPropios/notasPool vacíos por default) y sin
    // destinos despublicados: el flag queda vigente.

    const { candidatos, flags } = await service.obtenerCandidatos(pagina, 6);

    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ notaPrensaId: String(notaFlagId), posicionPreferida: 1 });

    expect(candidatos).toHaveLength(1);
    expect(candidatos[0]).toMatchObject({
      notaPrensaId: String(notaFlagId),
      titulo: 'Nota destacada',
      imagenPath: '/img/flag.jpg',
      origenPool: 'propia',
    });
  });

  it('excluye un flag cuyo destino WordPress para esta página está despublicado', async () => {
    const notaFlagId = new Types.ObjectId();
    notasFlag = [
      {
        _id: notaFlagId,
        titulo: 'Nota destacada despublicada',
        extracto: 'Extracto',
        paginas_ids: [paginaId],
        imagenes_paths: ['/img/flag.jpg'],
        destacar_portada: true,
        posicion_portada: 2,
        createdAt: new Date(),
      },
    ];
    destinosDespublicados = [{ nota_id: notaFlagId, pagina_id: paginaId, estado: 'despublicado' }];

    const { candidatos, flags } = await service.obtenerCandidatos(pagina, 6);

    expect(flags).toHaveLength(0);
    expect(candidatos).toHaveLength(0);
  });
});
