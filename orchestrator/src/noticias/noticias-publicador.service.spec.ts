import { Types } from 'mongoose';
import { NoticiasPublicadorService } from './noticias-publicador.service';

describe('NoticiasPublicadorService', () => {
  let paginaModel: any;
  let usuarioModel: any;
  let notasPrensaService: any;
  let iaService: any;
  let noticiaModel: any;
  let destinoWordpressModel: any;
  let service: NoticiasPublicadorService;

  const configService = {
    get: jest.fn((clave: string) => {
      const valores: Record<string, string> = {
        NOTICIAS_WP_CATEGORIA_SLUG: 'noticias',
        SEED_ADMIN_EMAIL: 'admin@test.bo',
      };
      return valores[clave];
    }),
  } as any;

  const paginasWp = [
    { _id: new Types.ObjectId(), nombre: 'A', region: 'La Paz', linea_editorial: 'Comunitaria' },
    { _id: new Types.ObjectId(), nombre: 'B', region: 'La Paz' },
    { _id: new Types.ObjectId(), nombre: 'C', region: 'El Alto' },
    { _id: new Types.ObjectId(), nombre: 'D', region: 'Santa Cruz' },
  ];

  function crearNoticia(extra: Partial<any> = {}): any {
    return {
      _id: new Types.ObjectId(),
      titulo_original: 'Titular original',
      cuerpo_original: 'O1.\n\nO2.',
      titulo_reescrito: 'Titular nuevo',
      cuerpo_reescrito: 'P1.\n\nP2.',
      imagen_url: 'https://medio.bo/img.jpg',
      region: 'La Paz',
      ...extra,
    };
  }

  beforeEach(() => {
    let n = 0;
    paginaModel = { find: jest.fn().mockResolvedValue(paginasWp) };
    usuarioModel = { findOne: jest.fn().mockResolvedValue({ _id: new Types.ObjectId(), email: 'admin@test.bo' }) };
    notasPrensaService = { crear: jest.fn().mockImplementation(() => Promise.resolve({ id: `nota${++n}` })) };
    iaService = {
      redactarParaPagina: jest.fn().mockImplementation((_t: string, _c: string, pagina: any) =>
        Promise.resolve({
          titulo: `Versión para ${pagina.nombre}`,
          bajada: 'Bajada propia.',
          cuerpo: `Cuerpo propio de ${pagina.nombre}.\n\nP2.`,
        })),
    };
    // 3 fuentes produciendo → umbral de cobertura total bajo, así el alcance
    // depende solo de cobertura_medios en los tests.
    noticiaModel = { distinct: jest.fn().mockResolvedValue([1, 2, 3]) };
    destinoWordpressModel = { aggregate: jest.fn().mockResolvedValue([]) };
    service = new NoticiasPublicadorService(
      paginaModel, usuarioModel, noticiaModel, destinoWordpressModel,
      notasPrensaService, iaService, { get: jest.fn() } as any, configService,
    );
    jest.spyOn(service, 'descargarImagen').mockResolvedValue('/tmp/uploads/noticia-x.jpg');
  });

  it('crea UNA nota por página, cada una con su redacción propia', async () => {
    const resultado = await service.publicar(crearNoticia());
    // región La Paz (+El Alto) → 3 elegibles → 3 notas, 3 páginas
    expect(resultado.paginasIds).toHaveLength(3);
    expect(resultado.notasPrensaIds).toHaveLength(3);
    expect(new Set(resultado.notasPrensaIds).size).toBe(3);
    expect(notasPrensaService.crear).toHaveBeenCalledTimes(3);
    for (const llamada of notasPrensaService.crear.mock.calls) {
      expect(llamada[0].paginasIds).toHaveLength(1); // 1 página por nota
      expect(llamada[0].titulo).toMatch(/^Versión para /); // redacción propia, no la base
      expect(llamada[0].imagenesPaths).toEqual(['/tmp/uploads/noticia-x.jpg']);
      expect(llamada[0].categoriaSlug).toBe('noticias');
      expect(llamada[0].extracto).toBe('Bajada propia.');
    }
    // la redacción parte del texto ORIGINAL (los hechos), con el contexto de la página
    expect(iaService.redactarParaPagina).toHaveBeenCalledWith(
      'Titular original', 'O1.\n\nO2.', expect.objectContaining({ nombre: expect.any(String) }),
    );
    expect(paginaModel.find).toHaveBeenCalledWith({ wordpress_url: { $exists: true, $ne: null } });
  });

  it('categoria_slug de la noticia (fuente o IA) gana sobre la env global', async () => {
    await service.publicar(crearNoticia({ categoria_slug: 'deportes' }));
    for (const llamada of notasPrensaService.crear.mock.calls) {
      expect(llamada[0].categoriaSlug).toBe('deportes');
    }
  });

  it('si la redacción propia falla para una página, esa página cae a la reescritura base', async () => {
    iaService.redactarParaPagina
      .mockRejectedValueOnce(new Error('timeout de OpenAI'))
      .mockImplementation((_t: string, _c: string, pagina: any) =>
        Promise.resolve({ titulo: `Versión para ${pagina.nombre}`, cuerpo: 'C.\n\nC2.' }));
    const resultado = await service.publicar(crearNoticia());
    expect(resultado.notasPrensaIds).toHaveLength(3); // ninguna página se pierde
    const titulos = notasPrensaService.crear.mock.calls.map((c: any) => c[0].titulo);
    expect(titulos).toContain('Titular nuevo'); // la del fallback usa la base
  });

  it('si crear() falla para una página, las demás siguen; si fallan todas, error', async () => {
    notasPrensaService.crear
      .mockRejectedValueOnce(new Error('mongo blip'))
      .mockResolvedValue({ id: 'notaOk' });
    const resultado = await service.publicar(crearNoticia());
    expect(resultado.notasPrensaIds).toHaveLength(2);
    expect(resultado.paginasIds).toHaveLength(2);

    notasPrensaService.crear.mockRejectedValue(new Error('todo roto'));
    await expect(service.publicar(crearNoticia())).rejects.toThrow(/ninguna página/i);
  });

  // Antes esto era un error y la noticia se perdía entera: medido en
  // producción, Tarija (7 noticias) y Potosí (3) terminaron todas en
  // error_publicacion por no tener ninguna página de la red.
  it('región sin páginas propias pero con macro → publica en las hermanas (Pando → Santa Cruz), no en todo el país', async () => {
    const resultado = await service.publicar(crearNoticia({ region: 'Pando' }));
    // El fixture solo tiene 1 página de oriente (D, Santa Cruz): antes esta
    // noticia caía al pool nacional (3 páginas de cualquier macro), ahora se
    // queda en su macro. Cambio intencional (macro-regiones 2026-07-30).
    expect(resultado.paginasIds).toHaveLength(1);
    const paginaElegida = paginasWp.find((p) => String(p._id) === resultado.paginasIds[0]);
    expect(paginaElegida?.nombre).toBe('D');
  });

  it('cobertura plena rompe el tope macro: la noticia regional llega a toda la red', async () => {
    // 3 fuentes produciendo → umbral de "lo cubrió todo el mundo" = 2.
    const resultado = await service.publicar(
      crearNoticia({ region: 'La Paz', cobertura_medios: 5 }),
    );
    expect(resultado.paginasIds).toHaveLength(4); // incluye D (Santa Cruz, otra macro)
  });

  it('macro-región entera sin páginas → recién ahí sale al pool nacional con alcance mínimo', async () => {
    // Cochabamba es de valles y el fixture no tiene ninguna página de valles.
    const resultado = await service.publicar(crearNoticia({ region: 'Cochabamba' }));
    expect(resultado.paginasIds).toHaveLength(3); // ALCANCE_MINIMO, no las 4
    expect(notasPrensaService.crear).toHaveBeenCalledTimes(3);
  });

  it('sin ninguna página con WordPress en toda la red → error descriptivo', async () => {
    paginaModel.find = jest.fn().mockResolvedValue([]);
    await expect(service.publicar(crearNoticia({ region: 'Pando' }))).rejects.toThrow(
      /sin páginas elegibles/i,
    );
    expect(notasPrensaService.crear).not.toHaveBeenCalled();
  });

  it('una noticia internacional (categoria mundo) llega a pocas páginas', async () => {
    const muchas = Array.from({ length: 12 }, (_, i) => ({ _id: new Types.ObjectId(), nombre: `P${i}` }));
    paginaModel.find = jest.fn().mockResolvedValue(muchas);
    noticiaModel.distinct = jest.fn().mockResolvedValue(Array.from({ length: 9 }, (_, i) => i));

    const internacional = await service.publicar(crearNoticia({
      region: 'nacional', cobertura_medios: 9, categoria_slug: 'mundo',
    }));
    notasPrensaService.crear.mockClear();
    const nacional = await service.publicar(crearNoticia({
      region: 'nacional', cobertura_medios: 9, categoria_slug: 'politica',
    }));

    expect(internacional.paginasIds.length).toBeLessThanOrEqual(4);
    expect(nacional.paginasIds.length).toBeGreaterThan(internacional.paginasIds.length);
  });

  it('sin usuario sistema → error descriptivo', async () => {
    usuarioModel.findOne.mockResolvedValue(null);
    await expect(service.publicar(crearNoticia())).rejects.toThrow(/usuario/i);
  });

  it('reparte una foto distinta por página, rotando el pool de los duplicados', async () => {
    (service.descargarImagen as jest.Mock).mockImplementation((url: string) =>
      Promise.resolve(`/tmp/${url.split('/').pop()}`));

    await service.publicar(crearNoticia({
      imagenes_url: ['https://otro.bo/b.jpg', 'https://tercero.bo/c.jpg'],
    }));

    const usadas = notasPrensaService.crear.mock.calls.map((c: any[]) => c[0].imagenesPaths[0]);
    // 3 páginas, 3 fotos (la propia + las 2 de los duplicados) → ninguna repetida
    expect(new Set(usadas).size).toBe(3);
    expect(usadas).toEqual(expect.arrayContaining(['/tmp/img.jpg', '/tmp/b.jpg', '/tmp/c.jpg']));
  });

  it('con menos fotos que páginas, rota el pool en vez de fallar', async () => {
    (service.descargarImagen as jest.Mock).mockImplementation((url: string) =>
      Promise.resolve(`/tmp/${url.split('/').pop()}`));

    await service.publicar(crearNoticia({ imagenes_url: ['https://otro.bo/b.jpg'] }));

    const usadas = notasPrensaService.crear.mock.calls.map((c: any[]) => c[0].imagenesPaths[0]);
    expect(usadas).toHaveLength(3);
    expect(new Set(usadas).size).toBe(2); // 2 fotos para 3 páginas
  });

  it('el alcance sale de la cobertura: un solo medio llega a menos páginas que muchos', async () => {
    // 10 páginas nacionales elegibles y 10 fuentes produciendo, para que la
    // curva tenga recorrido (con 3 páginas siempre daría 3).
    const muchas = Array.from({ length: 10 }, (_, i) => ({ _id: new Types.ObjectId(), nombre: `P${i}` }));
    paginaModel.find = jest.fn().mockResolvedValue(muchas);
    noticiaModel.distinct = jest.fn().mockResolvedValue(Array.from({ length: 10 }, (_, i) => i));

    const solo = await service.publicar(crearNoticia({ region: 'nacional', cobertura_medios: 1 }));
    notasPrensaService.crear.mockClear();
    const muchosMedios = await service.publicar(
      crearNoticia({ region: 'nacional', cobertura_medios: 8 }),
    );

    expect(solo.paginasIds).toHaveLength(3);
    expect(muchosMedios.paginasIds.length).toBeGreaterThan(solo.paginasIds.length);
  });

  it('al ampliar, solo publica el delta y nunca repite una página', async () => {
    const muchas = Array.from({ length: 10 }, (_, i) => ({ _id: new Types.ObjectId(), nombre: `P${i}` }));
    paginaModel.find = jest.fn().mockResolvedValue(muchas);
    noticiaModel.distinct = jest.fn().mockResolvedValue(Array.from({ length: 10 }, (_, i) => i));
    const yaSalio = [muchas[0]._id, muchas[1]._id, muchas[2]._id];

    const resultado = await service.publicar(crearNoticia({
      region: 'nacional',
      cobertura_medios: 8,
      paginas_publicadas: yaSalio,
    }));

    const repetidas = resultado.paginasIds.filter((id) => yaSalio.map(String).includes(id));
    expect(repetidas).toEqual([]);
    expect(resultado.paginasIds.length).toBeGreaterThan(0);
  });

  it('si el alcance ya está cubierto, no publica nada de nuevo', async () => {
    const resultado = await service.publicar(crearNoticia({
      cobertura_medios: 1,
      paginas_publicadas: paginasWp.slice(0, 3).map((p) => p._id),
    }));
    expect(resultado.paginasIds).toEqual([]);
    expect(notasPrensaService.crear).not.toHaveBeenCalled();
  });

  it('reparte hacia las páginas que menos publicaron hace poco', async () => {
    const muchas = Array.from({ length: 6 }, (_, i) => ({ _id: new Types.ObjectId(), nombre: `P${i}` }));
    paginaModel.find = jest.fn().mockResolvedValue(muchas);
    // P0 y P1 vienen cargadas; el resto en cero.
    destinoWordpressModel.aggregate = jest.fn().mockResolvedValue([
      { _id: muchas[0]._id, n: 9 },
      { _id: muchas[1]._id, n: 8 },
    ]);

    const resultado = await service.publicar(
      crearNoticia({ region: 'nacional', cobertura_medios: 1 }),
    );

    expect(resultado.paginasIds).toHaveLength(3);
    expect(resultado.paginasIds).not.toContain(String(muchas[0]._id));
    expect(resultado.paginasIds).not.toContain(String(muchas[1]._id));
  });

  it('pasa el HTML de la redacción propia a crear()', async () => {
    iaService.redactarParaPagina.mockImplementation((_t: string, _c: string, pagina: any) =>
      Promise.resolve({
        titulo: `Versión para ${pagina.nombre}`,
        bajada: 'Bajada propia.',
        bajadaHtml: '<strong>Bajada propia.</strong>',
        cuerpo: 'Uno.\n\nDos.',
        cuerpoHtml: '<p>Uno.</p><p>Dos.</p>',
      }),
    );

    await service.publicar(crearNoticia());

    expect(notasPrensaService.crear).toHaveBeenCalled();
    for (const llamada of notasPrensaService.crear.mock.calls) {
      expect(llamada[0].cuerpo).toBe('Uno.\n\nDos.');
      expect(llamada[0].cuerpoHtml).toBe('<p>Uno.</p><p>Dos.</p>');
      expect(llamada[0].extractoHtml).toBe('<strong>Bajada propia.</strong>');
    }
  });

  it('si la redacción propia falla, la nota se crea sin HTML', async () => {
    iaService.redactarParaPagina.mockRejectedValue(new Error('timeout de OpenAI'));

    await service.publicar(crearNoticia());

    expect(notasPrensaService.crear).toHaveBeenCalled();
    for (const llamada of notasPrensaService.crear.mock.calls) {
      expect(llamada[0].cuerpoHtml).toBeUndefined();
      expect(llamada[0].extractoHtml).toBeUndefined();
    }
  });
});
