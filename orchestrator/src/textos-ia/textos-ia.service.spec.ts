import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { TextosIaService, TextosIaClientError } from './textos-ia.service';
import { GlosarioBolivianoService } from './glosario-boliviano.service';

const createMock = jest.fn();

jest.mock('openai', () => {
  return jest.fn().mockImplementation(() => ({
    chat: { completions: { create: createMock } },
  }));
});

describe('TextosIaService', () => {
  let service: TextosIaService;

  beforeEach(async () => {
    createMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TextosIaService,
        {
          provide: ConfigService,
          useValue: { get: () => 'sk-test-key' },
        },
        {
          provide: GlosarioBolivianoService,
          useValue: { muestraGlosarioBoliviano: () => '' },
        },
      ],
    }).compile();

    service = module.get<TextosIaService>(TextosIaService);
  });

  // Los dos parseos descartan en silencio los ítems sin paginaId/plataforma o
  // sin destinoId: la página se quedaba sin texto por una respuesta a medias.
  // Con el esquema estricto esos ítems no pueden llegar incompletos.
  describe('esquema estricto', () => {
    it('exige paginaId, plataforma, titulo y subtitulo en cada texto', async () => {
      createMock.mockResolvedValue({
        choices: [{ message: { content: JSON.stringify({ categoria: 'sociedad', textos: [] }) } }],
      });

      await service.generar('Contexto', [
        { paginaId: 'p1', nombre: 'Radar', plataformas: ['facebook'] },
      ]);

      const esquema = createMock.mock.calls[0][0].response_format.json_schema;
      expect(esquema.strict).toBe(true);
      const item = esquema.schema.properties.textos.items;
      expect(item.required).toEqual(['paginaId', 'plataforma', 'titulo', 'subtitulo']);
      expect(item.properties.plataforma.enum).toEqual(['facebook', 'instagram']);
      expect(item.additionalProperties).toBe(false);
    });

    it('exige destinoId y caption en cada variante', async () => {
      createMock.mockResolvedValue({
        choices: [{ message: { content: JSON.stringify({ variantes: [] }) } }],
      });

      await service.generarVariacionesCaption('base', undefined, [
        { destinoId: 'd1', paginaNombre: 'Radar', plataforma: 'facebook' },
      ] as any);

      const esquema = createMock.mock.calls[0][0].response_format.json_schema;
      expect(esquema.schema.properties.variantes.items.required).toEqual([
        'destinoId',
        'caption',
      ]);
    });
  });

  it('returns generados for every requested página+plataforma when the response is complete', async () => {
    createMock.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              textos: [
                {
                  paginaId: 'pagina-1',
                  plataforma: 'facebook',
                  titulo: 'Título FB',
                  subtitulo: 'Bajada FB',
                },
                {
                  paginaId: 'pagina-1',
                  plataforma: 'instagram',
                  titulo: 'Título IG',
                  subtitulo: 'Bajada IG',
                },
              ],
            }),
          },
        },
      ],
    });

    const resultado = await service.generar('Contexto de la noticia', [
      {
        paginaId: 'pagina-1',
        nombre: 'Radar Illimani',
        plataformas: ['facebook', 'instagram'],
      },
    ]);

    expect(resultado.generados).toEqual([
      {
        paginaId: 'pagina-1',
        plataforma: 'facebook',
        titulo: 'Título FB',
        subtitulo: 'Bajada FB',
      },
      {
        paginaId: 'pagina-1',
        plataforma: 'instagram',
        titulo: 'Título IG',
        subtitulo: 'Bajada IG',
      },
    ]);
    expect(resultado.faltantes).toEqual([]);
  });

  it('marks a página+plataforma as faltante when it is absent from the response', async () => {
    createMock.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              textos: [
                {
                  paginaId: 'pagina-1',
                  plataforma: 'facebook',
                  titulo: 'Título FB',
                  subtitulo: 'Bajada FB',
                },
              ],
            }),
          },
        },
      ],
    });

    const resultado = await service.generar('Contexto', [
      {
        paginaId: 'pagina-1',
        nombre: 'Radar Illimani',
        plataformas: ['facebook', 'instagram'],
      },
    ]);

    expect(resultado.generados).toHaveLength(1);
    expect(resultado.faltantes).toEqual([
      { paginaId: 'pagina-1', plataforma: 'instagram' },
    ]);
  });

  it('marks a página+plataforma as faltante when titulo or subtitulo is missing/empty in the response', async () => {
    createMock.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              textos: [
                { paginaId: 'pagina-1', plataforma: 'facebook', titulo: '', subtitulo: 'Bajada' },
              ],
            }),
          },
        },
      ],
    });

    const resultado = await service.generar('Contexto', [
      { paginaId: 'pagina-1', nombre: 'Radar Illimani', plataformas: ['facebook'] },
    ]);

    expect(resultado.generados).toEqual([]);
    expect(resultado.faltantes).toEqual([
      { paginaId: 'pagina-1', plataforma: 'facebook' },
    ]);
  });

  it('treats malformed JSON in the response as every requested combo being faltante, not a thrown error', async () => {
    createMock.mockResolvedValue({
      choices: [{ message: { content: 'esto no es JSON válido' } }],
    });

    const resultado = await service.generar('Contexto', [
      { paginaId: 'pagina-1', nombre: 'Radar Illimani', plataformas: ['facebook'] },
    ]);

    expect(resultado.generados).toEqual([]);
    expect(resultado.faltantes).toEqual([
      { paginaId: 'pagina-1', plataforma: 'facebook' },
    ]);
  });

  it('wraps a total call failure (e.g. network/rate-limit) into TextosIaClientError instead of leaking the raw OpenAI error', async () => {
    createMock.mockRejectedValue(
      Object.assign(new Error('Rate limit exceeded'), { status: 429 }),
    );

    await expect(
      service.generar('Contexto', [
        { paginaId: 'pagina-1', nombre: 'Radar Illimani', plataformas: ['facebook'] },
      ]),
    ).rejects.toThrow(TextosIaClientError);
  });

  it('includes linea_editorial/publico/region in the prompt when present, and omits them when absent', async () => {
    createMock.mockResolvedValue({
      choices: [{ message: { content: JSON.stringify({ textos: [] }) } }],
    });

    await service.generar('Contexto', [
      {
        paginaId: 'pagina-1',
        nombre: 'Radar Illimani',
        linea_editorial: 'Progresista',
        publico: 'Jóvenes urbanos',
        region: 'La Paz',
        plataformas: ['facebook'],
      },
    ]);

    const callArgs = createMock.mock.calls[0][0];
    const userMessage = callArgs.messages.find(
      (m: { role: string }) => m.role === 'user',
    ).content;
    expect(userMessage).toContain('Progresista');
    expect(userMessage).toContain('Jóvenes urbanos');
    expect(userMessage).toContain('La Paz');
  });

  it('includes categoria at the top level of the resultado when the response has a valid one', async () => {
    createMock.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              categoria: 'Deportes',
              textos: [
                {
                  paginaId: 'pagina-1',
                  plataforma: 'facebook',
                  titulo: 'Título FB',
                  subtitulo: 'Bajada FB',
                },
              ],
            }),
          },
        },
      ],
    });

    const resultado = await service.generar('Contexto de la noticia', [
      { paginaId: 'pagina-1', nombre: 'Radar Illimani', plataformas: ['facebook'] },
    ]);

    expect(resultado.categoria).toBe('Deportes');
  });

  it('treats an invalid/unlisted categoria as absent, without failing the rest of the generation', async () => {
    createMock.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              categoria: 'Farándula', // no está en CATEGORIAS_NOTICIA
              textos: [
                {
                  paginaId: 'pagina-1',
                  plataforma: 'facebook',
                  titulo: 'Título FB',
                  subtitulo: 'Bajada FB',
                },
              ],
            }),
          },
        },
      ],
    });

    const resultado = await service.generar('Contexto', [
      { paginaId: 'pagina-1', nombre: 'Radar Illimani', plataformas: ['facebook'] },
    ]);

    expect(resultado.categoria).toBeUndefined();
    expect(resultado.generados).toHaveLength(1);
  });

  it('lists the fixed category options in the prompt', async () => {
    createMock.mockResolvedValue({
      choices: [{ message: { content: JSON.stringify({ textos: [] }) } }],
    });

    await service.generar('Contexto', [
      { paginaId: 'pagina-1', nombre: 'Radar Illimani', plataformas: ['facebook'] },
    ]);

    const callArgs = createMock.mock.calls[0][0];
    const userMessage = callArgs.messages.find(
      (m: { role: string }) => m.role === 'user',
    ).content;
    expect(userMessage).toContain('Deportes');
    expect(userMessage).toContain('Política');
  });

  describe('generarVariacionesCaption', () => {
    it('returns a generated caption for every requested destino when the response is complete', async () => {
      createMock.mockResolvedValue({
        choices: [
          {
            message: {
              content: JSON.stringify({
                variantes: [
                  { destinoId: 'destino-1', caption: 'Mirá lo que pasó en La Paz hoy' },
                  { destinoId: 'destino-2', caption: 'Últimas noticias de La Paz 👇' },
                ],
              }),
            },
          },
        ],
      });

      const resultado = await service.generarVariacionesCaption(
        'Pasó algo importante en La Paz hoy',
        'Contexto de la noticia',
        [
          {
            destinoId: 'destino-1',
            paginaNombre: 'Radar Illimani',
            plataforma: 'facebook',
          },
          {
            destinoId: 'destino-2',
            paginaNombre: 'Radar Illimani',
            plataforma: 'instagram',
          },
        ],
      );

      expect(resultado.generados).toEqual([
        { destinoId: 'destino-1', caption: 'Mirá lo que pasó en La Paz hoy' },
        { destinoId: 'destino-2', caption: 'Últimas noticias de La Paz 👇' },
      ]);
      expect(resultado.faltantes).toEqual([]);
    });

    it('marks a destino as faltante when it is absent from the response', async () => {
      createMock.mockResolvedValue({
        choices: [
          {
            message: {
              content: JSON.stringify({
                variantes: [
                  { destinoId: 'destino-1', caption: 'Mirá lo que pasó en La Paz hoy' },
                ],
              }),
            },
          },
        ],
      });

      const resultado = await service.generarVariacionesCaption(
        'Pasó algo importante en La Paz hoy',
        undefined,
        [
          { destinoId: 'destino-1', paginaNombre: 'Radar Illimani', plataforma: 'facebook' },
          { destinoId: 'destino-2', paginaNombre: 'Radar Illimani', plataforma: 'instagram' },
        ],
      );

      expect(resultado.generados).toEqual([
        { destinoId: 'destino-1', caption: 'Mirá lo que pasó en La Paz hoy' },
      ]);
      expect(resultado.faltantes).toEqual(['destino-2']);
    });

    it('marks a destino as faltante when its caption is missing/empty in the response', async () => {
      createMock.mockResolvedValue({
        choices: [
          {
            message: {
              content: JSON.stringify({
                variantes: [{ destinoId: 'destino-1', caption: '' }],
              }),
            },
          },
        ],
      });

      const resultado = await service.generarVariacionesCaption(
        'Caption base',
        undefined,
        [{ destinoId: 'destino-1', paginaNombre: 'Radar Illimani', plataforma: 'facebook' }],
      );

      expect(resultado.generados).toEqual([]);
      expect(resultado.faltantes).toEqual(['destino-1']);
    });

    it('treats malformed JSON in the response as every requested destino being faltante, not a thrown error', async () => {
      createMock.mockResolvedValue({
        choices: [{ message: { content: 'esto no es JSON válido' } }],
      });

      const resultado = await service.generarVariacionesCaption(
        'Caption base',
        undefined,
        [{ destinoId: 'destino-1', paginaNombre: 'Radar Illimani', plataforma: 'facebook' }],
      );

      expect(resultado.generados).toEqual([]);
      expect(resultado.faltantes).toEqual(['destino-1']);
    });

    it('wraps a total call failure (e.g. network/rate-limit) into TextosIaClientError instead of leaking the raw OpenAI error', async () => {
      createMock.mockRejectedValue(
        Object.assign(new Error('Rate limit exceeded'), { status: 429 }),
      );

      await expect(
        service.generarVariacionesCaption('Caption base', undefined, [
          { destinoId: 'destino-1', paginaNombre: 'Radar Illimani', plataforma: 'facebook' },
        ]),
      ).rejects.toThrow(TextosIaClientError);
    });

    it('includes the caption base, contexto, and per-destino página data in the prompt', async () => {
      createMock.mockResolvedValue({
        choices: [{ message: { content: JSON.stringify({ variantes: [] }) } }],
      });

      await service.generarVariacionesCaption(
        'Pasó algo importante en La Paz hoy',
        'Contexto de la noticia real',
        [
          {
            destinoId: 'destino-1',
            paginaNombre: 'Radar Illimani',
            lineaEditorial: 'Progresista',
            publico: 'Jóvenes urbanos',
            plataforma: 'facebook',
          },
        ],
      );

      const callArgs = createMock.mock.calls[0][0];
      const userMessage = callArgs.messages.find(
        (m: { role: string }) => m.role === 'user',
      ).content;
      expect(userMessage).toContain('Pasó algo importante en La Paz hoy');
      expect(userMessage).toContain('Contexto de la noticia real');
      expect(userMessage).toContain('Progresista');
      expect(userMessage).toContain('Jóvenes urbanos');
      expect(userMessage).toContain('destino-1');
    });

    it('passes a request timeout to the OpenAI call so a slow response cannot hang the request', async () => {
      createMock.mockResolvedValue({
        choices: [{ message: { content: JSON.stringify({ variantes: [] }) } }],
      });

      await service.generarVariacionesCaption('Caption base', undefined, [
        { destinoId: 'destino-1', paginaNombre: 'Radar Illimani', plataforma: 'facebook' },
      ]);

      const [, options] = createMock.mock.calls[0];
      expect(options).toEqual(expect.objectContaining({ timeout: expect.any(Number) }));
    });
  });
});
