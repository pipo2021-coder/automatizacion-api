import { Types } from 'mongoose';
import { IngestaService } from './ingesta.service';

// El delay entre artículos se inyecta como 0 en tests vía SCRAPE_DELAY_MS.
const configMock = {
  get: jest.fn((clave: string) => {
    const valores: Record<string, string> = {
      SCRAPE_DELAY_MS: '0',
      SCRAPE_MAX_POR_CORRIDA: '30',
    };
    return valores[clave];
  }),
} as any;

function crearFuente(extra: Partial<any> = {}): any {
  return {
    _id: new Types.ObjectId(),
    nombre: 'Medio Test',
    url_base: 'https://medio.bo',
    estrategia: 'rss',
    url_listado: 'https://medio.bo/rss.xml',
    activa: true,
    save: jest.fn(),
    ...extra,
  };
}

const HTML_ARTICULO = `<html><head>
  <meta property="og:image" content="https://medio.bo/img.jpg">
  <meta property="og:title" content="Titular de prueba con largo razonable">
  <title>t</title></head>
  <body><article>${'<p>Párrafo de contenido real con suficiente largo para pasar el mínimo.</p>'.repeat(10)}</article></body></html>`;

const RSS = `<?xml version="1.0"?><rss><channel>
  <item><title>Nota nueva</title><link>https://medio.bo/n/20260728/nota-nueva</link></item>
  <item><title>Nota vieja</title><link>https://medio.bo/n/20260701/nota-vieja</link></item>
</channel></rss>`;

describe('IngestaService', () => {
  let noticiaModel: any;
  let fetcher: any;
  let service: IngestaService;

  beforeEach(() => {
    noticiaModel = {
      // la "nota vieja" ya existe en la colección
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([{ url: 'https://medio.bo/n/20260701/nota-vieja' }]),
        }),
      }),
      create: jest.fn().mockResolvedValue({}),
      countDocuments: jest.fn().mockResolvedValue(0),
    };
    fetcher = {
      getTexto: jest.fn().mockImplementation((url: string) =>
        Promise.resolve(url.endsWith('rss.xml') ? RSS : HTML_ARTICULO)),
      getJson: jest.fn(),
    };
    const fuenteModel = { find: jest.fn().mockResolvedValue([]) };
    service = new IngestaService(fuenteModel as any, noticiaModel, fetcher, configMock);
  });

  it('solo extrae y guarda las URLs que no existían', async () => {
    const resultado = await service.correrFuente(crearFuente());
    expect(resultado).toEqual({ nuevas: 1, errores: 0, descartadas: 0 });
    expect(noticiaModel.create).toHaveBeenCalledTimes(1);
    expect(noticiaModel.create).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://medio.bo/n/20260728/nota-nueva',
      estado: 'extraida',
      titulo_original: expect.any(String),
      cuerpo_original: expect.stringContaining('\n\n'),
      imagen_url: 'https://medio.bo/img.jpg',
    }));
  });

  it('la categoría de la fuente viaja estampada en la noticia (Diez → deportes)', async () => {
    await service.correrFuente(crearFuente({ categoria_slug: 'deportes' }));
    expect(noticiaModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ categoria_slug: 'deportes' }),
    );
    // sin categoría en la fuente, el campo va undefined (el publicador decide)
    noticiaModel.create.mockClear();
    await service.correrFuente(crearFuente({ url_listado: 'https://otro.bo/rss.xml' }));
    expect(noticiaModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ categoria_slug: undefined }),
    );
  });

  it('la región de la fuente viaja estampada en la noticia (La Patria → Oruro)', async () => {
    await service.correrFuente(crearFuente({ region: 'Oruro' }));
    expect(noticiaModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ region_fuente: 'Oruro' }),
    );
    // sin región en la fuente (medio nacional), el campo va undefined
    noticiaModel.create.mockClear();
    await service.correrFuente(crearFuente({ url_listado: 'https://otro.bo/rss.xml' }));
    expect(noticiaModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ region_fuente: undefined }),
    );
  });

  it('una imagen repetida en demasiadas noticias DESCARTA el artículo (placeholder no listado)', async () => {
    // Placeholders con URL opaca (getogimage de Unitel) no matchean ningún
    // patrón: la repetición es la única señal. Antes solo se logueaba un warn
    // y el artículo entraba igual — 51 posts reales salieron así (2026-07-30).
    noticiaModel.countDocuments = jest.fn().mockResolvedValue(5); // >= umbral
    const resultado = await service.correrFuente(crearFuente());
    expect(resultado).toEqual({ nuevas: 0, errores: 0, descartadas: 1 });
    expect(noticiaModel.create).toHaveBeenCalledWith(expect.objectContaining({
      estado: 'descartada',
      error_message: expect.stringContaining('placeholder'),
    }));
    expect(noticiaModel.create).not.toHaveBeenCalledWith(
      expect.objectContaining({ estado: 'extraida' }),
    );
  });

  it('un artículo que falla queda registrado como error_extraccion y no frena el resto', async () => {
    fetcher.getTexto = jest.fn().mockImplementation((url: string) => {
      if (url.endsWith('rss.xml')) return Promise.resolve(RSS);
      return Promise.resolve('<html><body>sin og:image</body></html>');
    });
    const resultado = await service.correrFuente(crearFuente());
    expect(resultado).toEqual({ nuevas: 0, errores: 1, descartadas: 0 });
    expect(noticiaModel.create).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://medio.bo/n/20260728/nota-nueva',
      estado: 'error_extraccion',
      error_message: expect.stringContaining('og:image'),
    }));
  });

  it('correrFuenteYRegistrar corre la fuente y deja ultima_corrida/ultimo_error consistentes', async () => {
    const fuente = crearFuente({ ultimo_error: 'error viejo que debe limpiarse' });
    const resultado = await service.correrFuenteYRegistrar(fuente);
    expect(resultado).toEqual({ nuevas: 1, errores: 0, descartadas: 0 });
    expect(fuente.ultima_corrida).toBeInstanceOf(Date);
    expect(fuente.ultimo_error).toBeUndefined();
    expect(fuente.save).toHaveBeenCalledTimes(1);
  });

  it('correrFuenteYRegistrar no atrapa el error de una corrida fallida — lo relanza sin guardar bookkeeping de éxito', async () => {
    const fuente = crearFuente({ url_listado: 'https://rota.bo/rss.xml' });
    fetcher.getTexto = jest.fn().mockRejectedValue(new Error('timeout'));
    await expect(service.correrFuenteYRegistrar(fuente)).rejects.toThrow('timeout');
    expect(fuente.ultima_corrida).toBeUndefined();
    expect(fuente.save).not.toHaveBeenCalled();
  });

  it('correrTodas registra ultimo_error en la fuente que falla y sigue con las demás', async () => {
    const rota = crearFuente({ nombre: 'Rota', url_listado: 'https://rota.bo/rss.xml' });
    const sana = crearFuente({ nombre: 'Sana' });
    fetcher.getTexto = jest.fn().mockImplementation((url: string) => {
      if (url.includes('rota.bo')) return Promise.reject(new Error('timeout'));
      if (url.endsWith('rss.xml')) return Promise.resolve(RSS);
      return Promise.resolve(HTML_ARTICULO);
    });
    const fuenteModel = { find: jest.fn().mockResolvedValue([rota, sana]) };
    service = new IngestaService(fuenteModel as any, noticiaModel, fetcher, configMock);
    await service.correrTodas();
    expect(rota.ultimo_error).toContain('timeout');
    expect(rota.save).toHaveBeenCalled();
    expect(sana.ultimo_error).toBeUndefined();
    expect(sana.ultima_corrida).toBeInstanceOf(Date);
  });

  it('una carrera de índice único (E11000) al crear la noticia no cuenta como error', async () => {
    const errorDuplicado: any = new Error('E11000 duplicate key');
    errorDuplicado.code = 11000;
    noticiaModel.create = jest.fn().mockRejectedValue(errorDuplicado);
    const resultado = await service.correrFuente(crearFuente());
    expect(resultado).toEqual({ nuevas: 0, errores: 0, descartadas: 0 });
    expect(noticiaModel.create).toHaveBeenCalledTimes(1);
  });

  it('respeta el tope SCRAPE_MAX_POR_CORRIDA', async () => {
    const configTope1 = {
      get: jest.fn((clave: string) => {
        const valores: Record<string, string> = {
          SCRAPE_DELAY_MS: '0',
          SCRAPE_MAX_POR_CORRIDA: '1',
        };
        return valores[clave];
      }),
    } as any;
    noticiaModel.find = jest.fn().mockReturnValue({
      select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
    });
    const fuenteModel = { find: jest.fn().mockResolvedValue([]) };
    service = new IngestaService(fuenteModel as any, noticiaModel, fetcher, configTope1);
    const resultado = await service.correrFuente(crearFuente());
    expect(resultado).toEqual({ nuevas: 1, errores: 0, descartadas: 0 });
    expect(noticiaModel.create).toHaveBeenCalledTimes(1);
  });

  describe('ventana de recencia (SCRAPE_VENTANA_HORAS)', () => {
    const hace = (horas: number) => new Date(Date.now() - horas * 3600_000).toUTCString();
    // pubDate real en el listado: permite el corte ANTES de bajar el artículo.
    const RSS_CON_FECHAS = `<?xml version="1.0"?><rss><channel>
      <item><title>Reciente</title><link>https://medio.bo/n/20260729/reciente</link><pubDate>${hace(1)}</pubDate></item>
      <item><title>Vieja</title><link>https://medio.bo/n/20260729/vieja</link><pubDate>${hace(30)}</pubDate></item>
    </channel></rss>`;

    function crearServicio(ventana?: string) {
      const config = {
        get: jest.fn((clave: string) => {
          const valores: Record<string, string | undefined> = {
            SCRAPE_DELAY_MS: '0',
            SCRAPE_MAX_POR_CORRIDA: '30',
            SCRAPE_VENTANA_HORAS: ventana,
          };
          return valores[clave];
        }),
      } as any;
      noticiaModel.find = jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
      });
      return new IngestaService({ find: jest.fn() } as any, noticiaModel, fetcher, config);
    }

    it('descarta por la fecha del listado sin llegar a bajar el artículo', async () => {
      fetcher.getTexto = jest.fn().mockImplementation((url: string) =>
        Promise.resolve(url.endsWith('rss.xml') ? RSS_CON_FECHAS : HTML_ARTICULO));
      const resultado = await crearServicio('6').correrFuente(crearFuente());

      expect(resultado).toEqual({ nuevas: 1, errores: 0, descartadas: 0 });
      // 2 llamadas: el listado + el ÚNICO artículo dentro de la ventana.
      expect(fetcher.getTexto).toHaveBeenCalledTimes(2);
      expect(fetcher.getTexto).not.toHaveBeenCalledWith('https://medio.bo/n/20260729/vieja');
      expect(noticiaModel.create).toHaveBeenCalledTimes(1);
    });

    it('con la fecha solo en el artículo, corta después de bajarlo y registra la URL como descartada', async () => {
      // Sin pubDate en el listado (item.fecha undefined) la etapa 1 lo deja
      // pasar; el meta del artículo lo saca en la etapa 2.
      const htmlViejo = HTML_ARTICULO.replace(
        '<title>t</title>',
        `<meta property="article:published_time" content="${new Date(Date.now() - 30 * 3600_000).toISOString()}"><title>t</title>`,
      );
      fetcher.getTexto = jest.fn().mockImplementation((url: string) =>
        Promise.resolve(url.endsWith('rss.xml') ? RSS : htmlViejo));

      const resultado = await crearServicio('6').correrFuente(crearFuente());

      // Las 2 del RSS: ninguna existía y ambas resuelven al mismo artículo viejo.
      expect(resultado).toEqual({ nuevas: 0, errores: 0, descartadas: 2 });
      expect(noticiaModel.create).toHaveBeenCalledWith(expect.objectContaining({
        url: 'https://medio.bo/n/20260728/nota-nueva',
        estado: 'descartada',
      }));
    });

    it('una ventana inválida o ausente cae a 6 horas en vez de apagar el filtro', async () => {
      fetcher.getTexto = jest.fn().mockImplementation((url: string) =>
        Promise.resolve(url.endsWith('rss.xml') ? RSS_CON_FECHAS : HTML_ARTICULO));
      // '' parsea a Number('') === 0: un 0 crudo descartaría TODO (mismo
      // gotcha que NOTICIAS_DEDUP_UMBRAL en el orchestrator).
      const resultado = await crearServicio('').correrFuente(crearFuente());
      expect(resultado).toEqual({ nuevas: 1, errores: 0, descartadas: 0 });
    });
  });

  it('correrTodas no dispara una segunda corrida mientras la anterior sigue en curso', async () => {
    let liberar: () => void = () => undefined;
    const bloqueo = new Promise<void>((resolve) => { liberar = resolve; });
    const fuenteModel = {
      find: jest.fn().mockImplementation(async () => {
        await bloqueo;
        return [];
      }),
    };
    service = new IngestaService(fuenteModel as any, noticiaModel, fetcher, configMock);
    const primera = service.correrTodas();
    const segunda = service.correrTodas();
    liberar();
    await Promise.all([primera, segunda]);
    expect(fuenteModel.find).toHaveBeenCalledTimes(1);
  });
});
