import { Types } from 'mongoose';
import { NoticiasDedupService } from './noticias-dedup.service';

describe('NoticiasDedupService', () => {
  let noticiaModel: any;
  let service: NoticiasDedupService;
  const configService = {
    get: jest.fn((clave: string) =>
      clave === 'NOTICIAS_DEDUP_UMBRAL' ? '0.9' : clave === 'OPENAI_API_KEY' ? 'sk-test' : undefined),
  } as any;

  const FUENTE_A = new Types.ObjectId();
  const FUENTE_B = new Types.ObjectId();

  function crearNoticia(extra: Partial<any> = {}): any {
    return {
      _id: 'n1',
      fuente_id: FUENTE_A,
      titulo_original: 'Titular',
      cuerpo_original: 'Primer párrafo.\n\nSegundo párrafo.',
      embedding: undefined,
      save: jest.fn(),
      ...extra,
    };
  }

  // find() se usa de dos formas distintas: encadenado con sort/limit (agrupar,
  // asegurarEmbeddings) y con sort a secas (buscarOriginalProcesada).
  function mockFind(docs: any[]) {
    const cadena: any = {
      sort: jest.fn(() => cadena),
      limit: jest.fn(() => Promise.resolve(docs)),
      then: (res: any, rej: any) => Promise.resolve(docs).then(res, rej),
    };
    return jest.fn().mockReturnValue(cadena);
  }

  beforeEach(() => {
    noticiaModel = { find: mockFind([]) };
    service = new NoticiasDedupService(noticiaModel, configService);
    // No se llama a la API real en tests:
    jest.spyOn(service, 'generarEmbedding').mockResolvedValue([1, 0, 0]);
  });

  describe('asegurarEmbeddings', () => {
    it('calcula y persiste el embedding de las pendientes que no lo tienen', async () => {
      const pendiente = crearNoticia();
      noticiaModel.find = mockFind([pendiente]);

      await expect(service.asegurarEmbeddings()).resolves.toBe(1);
      expect(pendiente.embedding).toEqual([1, 0, 0]);
      expect(pendiente.save).toHaveBeenCalled();
    });

    it('un fallo de OpenAI en una noticia no frena a las demás', async () => {
      const rota = crearNoticia({ _id: 'rota' });
      const sana = crearNoticia({ _id: 'sana' });
      noticiaModel.find = mockFind([rota, sana]);
      jest
        .spyOn(service, 'generarEmbedding')
        .mockRejectedValueOnce(new Error('rate limit'))
        .mockResolvedValueOnce([1, 0, 0]);

      await expect(service.asegurarEmbeddings()).resolves.toBe(1);
      expect(rota.embedding).toBeUndefined();
      expect(sana.embedding).toEqual([1, 0, 0]);
    });
  });

  describe('agruparPendientes', () => {
    it('junta en un grupo las versiones del mismo hecho y cuenta fuentes distintas', async () => {
      const lider = crearNoticia({ _id: 'a', embedding: [1, 0, 0], fuente_id: FUENTE_A });
      const mismaHistoria = crearNoticia({ _id: 'b', embedding: [0.99, 0.01, 0], fuente_id: FUENTE_B });
      const otraHistoria = crearNoticia({ _id: 'c', embedding: [0, 1, 0], fuente_id: FUENTE_B });
      noticiaModel.find = mockFind([lider, mismaHistoria, otraHistoria]);

      const grupos = await service.agruparPendientes();

      expect(grupos).toHaveLength(2);
      expect(grupos[0].lider._id).toBe('a');
      expect(grupos[0].duplicadas.map((d: any) => d._id)).toEqual(['b']);
      expect(grupos[0].cobertura).toBe(2);
      expect(grupos[1].lider._id).toBe('c');
      expect(grupos[1].cobertura).toBe(1);
    });

    it('dos notas del MISMO medio cuentan como una sola de cobertura', async () => {
      noticiaModel.find = mockFind([
        crearNoticia({ _id: 'a', embedding: [1, 0, 0], fuente_id: FUENTE_A }),
        crearNoticia({ _id: 'b', embedding: [0.99, 0.01, 0], fuente_id: FUENTE_A }),
      ]);
      const grupos = await service.agruparPendientes();
      expect(grupos[0].cobertura).toBe(1);
      expect(grupos[0].duplicadas).toHaveLength(1);
    });
  });

  describe('buscarOriginalProcesada', () => {
    it('devuelve la ya procesada cuando el coseno pasa el umbral', async () => {
      const original = crearNoticia({ _id: 'vieja', embedding: [0.99, 0.01, 0] });
      noticiaModel.find = mockFind([original]);
      const encontrada = await service.buscarOriginalProcesada(
        crearNoticia({ embedding: [1, 0, 0] }),
      );
      expect(encontrada?._id).toBe('vieja');
    });

    it('una candidata lejana no cuenta como el mismo hecho', async () => {
      noticiaModel.find = mockFind([crearNoticia({ _id: 'vieja', embedding: [0, 1, 0] })]);
      const encontrada = await service.buscarOriginalProcesada(
        crearNoticia({ embedding: [1, 0, 0] }),
      );
      expect(encontrada).toBeNull();
    });

    it('sin embedding no consulta nada', async () => {
      noticiaModel.find = jest.fn();
      await expect(
        service.buscarOriginalProcesada(crearNoticia({ embedding: undefined })),
      ).resolves.toBeNull();
      expect(noticiaModel.find).not.toHaveBeenCalled();
    });

    // El caso real del incendio del Parque Industrial (2026-07-29): la copia
    // nueva se parece a una copia YA ABSORBIDA del hecho, no al líder. Sin
    // mirar las 'duplicada' se publicaba de nuevo.
    it('una copia parecida a una duplicada devuelve el LÍDER de ese cluster', async () => {
      const lider = crearNoticia({ _id: 'lider', estado: 'publicada', embedding: [0.8, 0.6, 0] });
      const absorbida = crearNoticia({
        _id: 'absorbida',
        estado: 'duplicada',
        duplicada_de: 'lider',
        embedding: [1, 0.02, 0],
      });
      noticiaModel.find = mockFind([lider, absorbida]);

      const encontrada = await service.buscarOriginalProcesada(
        crearNoticia({ _id: 'nueva', embedding: [1, 0, 0] }),
      );

      expect(encontrada?._id).toBe('lider');
    });

    it('sigue la cadena de duplicada_de hasta la raíz', async () => {
      const raiz = crearNoticia({ _id: 'raiz', estado: 'publicada', embedding: [0.8, 0.6, 0] });
      const media = crearNoticia({
        _id: 'media',
        estado: 'duplicada',
        duplicada_de: 'raiz',
        embedding: [0.9, 0.4, 0],
      });
      const hoja = crearNoticia({
        _id: 'hoja',
        estado: 'duplicada',
        duplicada_de: 'media',
        embedding: [1, 0.02, 0],
      });
      noticiaModel.find = mockFind([raiz, media, hoja]);

      const encontrada = await service.buscarOriginalProcesada(
        crearNoticia({ _id: 'nueva', embedding: [1, 0, 0] }),
      );

      expect(encontrada?._id).toBe('raiz');
    });

    it('un ciclo en duplicada_de no cuelga la búsqueda', async () => {
      const a = crearNoticia({
        _id: 'a', estado: 'duplicada', duplicada_de: 'b', embedding: [1, 0.02, 0],
      });
      const b = crearNoticia({
        _id: 'b', estado: 'duplicada', duplicada_de: 'a', embedding: [0.99, 0.05, 0],
      });
      noticiaModel.find = mockFind([a, b]);

      const encontrada = await service.buscarOriginalProcesada(
        crearNoticia({ _id: 'nueva', embedding: [1, 0, 0] }),
      );

      expect(['a', 'b']).toContain(encontrada?._id);
    });

    it('devuelve la MÁS parecida, no la primera que pasa el umbral', async () => {
      const parecida = crearNoticia({
        _id: 'parecida', estado: 'publicada', embedding: [0.8, 0.6, 0],
      });
      const casiIgual = crearNoticia({
        _id: 'casi-igual', estado: 'publicada', embedding: [1, 0.01, 0],
      });
      noticiaModel.find = mockFind([parecida, casiIgual]);

      const encontrada = await service.buscarOriginalProcesada(
        crearNoticia({ _id: 'nueva', embedding: [1, 0, 0] }),
      );

      expect(encontrada?._id).toBe('casi-igual');
    });

    it('un error_publicacion que ya salió en alguna página cuenta como visto', async () => {
      noticiaModel.find = mockFind([]);
      await service.buscarOriginalProcesada(crearNoticia({ embedding: [1, 0, 0] }));

      const filtro = noticiaModel.find.mock.calls[0][0];
      expect(filtro.$or).toEqual([
        { estado: { $in: ['procesando', 'reescrita', 'publicada', 'duplicada'] } },
        { estado: 'error_publicacion', 'paginas_publicadas.0': { $exists: true } },
      ]);
    });
  });

  // NOTICIAS_DEDUP_UMBRAL seteada pero vacía (env presente sin valor) NO debe
  // parsear a 0 — eso agruparía cualquier par de noticias como el mismo hecho,
  // colapsando toda la cola en un grupo y publicando una sola noticia.
  it('NOTICIAS_DEDUP_UMBRAL="" → cae al default 0.75, no a 0', async () => {
    const configVacio = {
      get: jest.fn((clave: string) =>
        clave === 'NOTICIAS_DEDUP_UMBRAL' ? '' : clave === 'OPENAI_API_KEY' ? 'sk-test' : undefined),
    } as any;
    // coseno = 0.5 entre las dos: por debajo del default 0.75 son hechos
    // distintos. Con un umbral 0 quedarían agrupadas (falso positivo).
    noticiaModel.find = mockFind([
      crearNoticia({ _id: 'a', embedding: [1, 0, 0] }),
      crearNoticia({ _id: 'b', embedding: [0.5, 0.8660254037844387, 0], fuente_id: FUENTE_B }),
    ]);
    const servicioConDefault = new NoticiasDedupService(noticiaModel, configVacio);

    const grupos = await servicioConDefault.agruparPendientes();

    expect(grupos).toHaveLength(2);
  });

  // Guarda de calibración: el umbral por default separa "mismo hecho" de
  // "mismo tema". Medido en producción con 150 noticias reales de 14 medios,
  // el mismo hecho da >= 0.75 (incendio del Parque Industrial: 0.76-0.88 entre
  // 4 medios) y el primer par que ya NO es el mismo hecho da 0.726. Si alguien
  // vuelve a subir el default, esto falla: con 0.9 el mecanismo entero queda
  // inerte (588 noticias procesadas en producción, cero duplicadas detectadas).
  it('el default agrupa al nivel de similitud real de un mismo hecho (0.76) y no al de mismo tema (0.72)', async () => {
    const configSinUmbral = {
      get: jest.fn((clave: string) => (clave === 'OPENAI_API_KEY' ? 'sk-test' : undefined)),
    } as any;
    const base = crearNoticia({ _id: 'base', embedding: [1, 0, 0] });
    const mismoHecho = crearNoticia({ _id: 'hecho', embedding: [0.76, 0.6499230723708769, 0], fuente_id: FUENTE_B });
    const mismoTema = crearNoticia({ _id: 'tema', embedding: [0.72, 0.6939740629158989, 0], fuente_id: FUENTE_B });

    noticiaModel.find = mockFind([base, mismoHecho]);
    const agrupa = await new NoticiasDedupService(noticiaModel, configSinUmbral).agruparPendientes();
    expect(agrupa).toHaveLength(1);
    expect(agrupa[0].cobertura).toBe(2);

    noticiaModel.find = mockFind([base, mismoTema]);
    const separa = await new NoticiasDedupService(noticiaModel, configSinUmbral).agruparPendientes();
    expect(separa).toHaveLength(2);
  });
});
