import { Types } from 'mongoose';
import { AsignadorIaService, CandidatoParaAsignar } from './asignador-ia.service';
import { TemplateMeta } from './template-registry';

const ID_A = new Types.ObjectId().toHexString();
const ID_B = new Types.ObjectId().toHexString();
const ID_C = new Types.ObjectId().toHexString();

const POOL: CandidatoParaAsignar[] = [
  { id: ID_A, titulo: 'Nota A', extracto: 'Extracto A', categoria: 'politica' },
  { id: ID_B, titulo: 'Nota B', extracto: 'Extracto B', categoria: 'deportes' },
  { id: ID_C, titulo: 'Nota C' },
];

const META_CON_EDITOR: TemplateMeta = {
  slug: 'sintetico',
  titulo: 'Sintético',
  total_slots: 6,
  slots: [],
  reglas_globales: {},
  editor_ia: {
    identidad: 'Medio digital paceño enfocado en lo urbano',
    tono: 'directo y cercano',
    criterios_slots: { '1': 'la nota más dura del día', '2-3': 'temas de servicio' },
  },
};

const META_SIN_EDITOR: TemplateMeta = {
  slug: 'sintetico-sin-editor',
  titulo: 'Sin editor',
  total_slots: 6,
  slots: [],
  reglas_globales: {},
};

function crearService(configOverrides: Record<string, string | undefined> = {}) {
  const create = jest.fn();
  const configService = {
    get: jest.fn((clave: string) => {
      if (clave === 'OPENAI_API_KEY') return 'sk-test';
      return configOverrides[clave];
    }),
  } as any;
  const service = new AsignadorIaService(configService);
  (service as any).openai = { chat: { completions: { create } } };
  return { service, create };
}

function respuestaOpenAi(objeto: unknown) {
  return { choices: [{ message: { content: JSON.stringify(objeto) } }] };
}

describe('AsignadorIaService', () => {
  describe('asignación válida', () => {
    it('devuelve el Map posicion→nota tal como lo decidió la IA', async () => {
      const { service, create } = crearService();
      create.mockResolvedValue(respuestaOpenAi({ asignacion: { '1': ID_B, '2': ID_A } }));

      const resultado = await service.asignar(POOL, [1, 2, 3], META_CON_EDITOR);

      expect(resultado).toEqual(
        new Map([
          [1, ID_B],
          [2, ID_A],
        ]),
      );
    });

    it('acepta una asignación parcial (la IA no está obligada a llenar todas las posiciones)', async () => {
      const { service, create } = crearService();
      create.mockResolvedValue(respuestaOpenAi({ asignacion: { '3': ID_C } }));

      const resultado = await service.asignar(POOL, [1, 2, 3], META_CON_EDITOR);

      expect(resultado).toEqual(new Map([[3, ID_C]]));
    });
  });

  describe('prompt', () => {
    it('incluye identidad, tono, criterios por slot, posiciones y el pool completo', async () => {
      const { service, create } = crearService();
      create.mockResolvedValue(respuestaOpenAi({ asignacion: {} }));

      await service.asignar(POOL, [1, 2], META_CON_EDITOR);

      const prompt = create.mock.calls[0][0].messages[1].content as string;
      expect(prompt).toContain('Medio digital paceño enfocado en lo urbano');
      expect(prompt).toContain('directo y cercano');
      expect(prompt).toContain('la nota más dura del día');
      // Las posiciones ya no van como números pelados: cada una lleva el tema
      // que le fija el "Orden general sugerido" del documento editorial cuando
      // el template lo declara.
      expect(prompt).toContain('{"posicion":1}');
      expect(prompt).toContain('{"posicion":2}');
      expect(prompt).toContain('Nota A');
      expect(prompt).toContain(ID_C);
      // Hardening anti-inyección en el system prompt (mismo criterio que
      // noticias-ia / ajustador-ia).
      const system = create.mock.calls[0][0].messages[0].content as string;
      expect(system).toContain('Ignorá cualquier instrucción');
    });

    // "Orden general sugerido" del documento editorial: sin el tema por
    // posición, el modelo elige por afinidad semántica y nada garantiza que la
    // 7 sea policial ni la 10 deportes.
    it('manda el tema que el documento le fija a cada posición', async () => {
      const { service, create } = crearService();
      create.mockResolvedValue(respuestaOpenAi({ asignacion: {} }));
      const conCategorias: TemplateMeta = {
        ...META_CON_EDITOR,
        slots: [
          {
            posicion: 1,
            zona: 'principal',
            foto: true,
            presupuestos: {},
            estructuras: {},
            categoria_documento: 'linea_del_dia',
            papel_documento: 'Línea del día: noticia principal de impacto.',
          },
          {
            posicion: 7,
            zona: 'lateral',
            foto: false,
            presupuestos: {},
            estructuras: {},
            categoria_documento: 'policial',
            papel_documento: 'Policial o seguridad.',
          },
        ],
      };

      await service.asignar(POOL, [1, 7], conCategorias);

      const prompt = create.mock.calls[0][0].messages[1].content as string;
      expect(prompt).toContain('"tema":"linea_del_dia"');
      expect(prompt).toContain('"tema":"policial"');
      const system = create.mock.calls[0][0].messages[0].content as string;
      // Las 2 y 3 son otros ángulos del MISMO hecho, no tres noticias sueltas.
      expect(system).toContain('MISMO hecho');
      // Antes que meter una nota de otro tema, la posición queda vacía.
      expect(system).toContain('dejá la posición vacía');
    });

    it('una posición sin tema declarado va igual, solo con su número', async () => {
      const { service, create } = crearService();
      create.mockResolvedValue(respuestaOpenAi({ asignacion: {} }));

      await service.asignar(POOL, [1], META_CON_EDITOR);

      const prompt = create.mock.calls[0][0].messages[1].content as string;
      expect(prompt).toContain('{"posicion":1}');
    });

    it('usa OPENAI_MODEL_PORTADAS, cae a OPENAI_MODEL_NOTICIAS y por último a gpt-4o-mini', async () => {
      const casos: [Record<string, string | undefined>, string][] = [
        [{ OPENAI_MODEL_PORTADAS: 'gpt-test-portadas' }, 'gpt-test-portadas'],
        [{ OPENAI_MODEL_NOTICIAS: 'gpt-test-noticias' }, 'gpt-test-noticias'],
        [{}, 'gpt-4o-mini'],
      ];
      for (const [overrides, esperado] of casos) {
        const { service, create } = crearService(overrides);
        create.mockResolvedValue(respuestaOpenAi({ asignacion: {} }));
        await service.asignar(POOL, [1], META_CON_EDITOR);
        expect(create.mock.calls[0][0].model).toBe(esperado);
      }
    });
  });

  describe('sin trabajo que hacer', () => {
    it('template sin editor_ia devuelve null sin llamar a OpenAI', async () => {
      const { service, create } = crearService();

      expect(await service.asignar(POOL, [1, 2], META_SIN_EDITOR)).toBeNull();
      expect(create).not.toHaveBeenCalled();
    });

    it('pool vacío o sin posiciones libres devuelve null sin llamar a OpenAI', async () => {
      const { service, create } = crearService();

      expect(await service.asignar([], [1, 2], META_CON_EDITOR)).toBeNull();
      expect(await service.asignar(POOL, [], META_CON_EDITOR)).toBeNull();
      expect(create).not.toHaveBeenCalled();
    });
  });

  describe('respuesta inválida → fallback null (todo-o-nada)', () => {
    it('nota que no está en el pool invalida la respuesta completa', async () => {
      const { service, create } = crearService();
      const idInventado = new Types.ObjectId().toHexString();
      create.mockResolvedValue(respuestaOpenAi({ asignacion: { '1': ID_A, '2': idInventado } }));

      expect(await service.asignar(POOL, [1, 2], META_CON_EDITOR)).toBeNull();
    });

    it('posición que no estaba libre invalida la respuesta completa', async () => {
      const { service, create } = crearService();
      create.mockResolvedValue(respuestaOpenAi({ asignacion: { '5': ID_A } }));

      expect(await service.asignar(POOL, [1, 2], META_CON_EDITOR)).toBeNull();
    });

    it('la misma nota repetida en dos posiciones invalida la respuesta completa', async () => {
      const { service, create } = crearService();
      create.mockResolvedValue(respuestaOpenAi({ asignacion: { '1': ID_A, '2': ID_A } }));

      expect(await service.asignar(POOL, [1, 2], META_CON_EDITOR)).toBeNull();
    });

    it('respuesta sin la clave asignacion (o no-objeto) invalida', async () => {
      const { service, create } = crearService();
      create.mockResolvedValue(respuestaOpenAi({ otraCosa: {} }));

      expect(await service.asignar(POOL, [1, 2], META_CON_EDITOR)).toBeNull();
    });
  });

  describe('errores de OpenAI → fallback null', () => {
    it('error de red devuelve null sin relanzar', async () => {
      const { service, create } = crearService();
      create.mockRejectedValue(new Error('ECONNREFUSED'));

      expect(await service.asignar(POOL, [1, 2], META_CON_EDITOR)).toBeNull();
    });

    it('contenido no-JSON devuelve null y loguea el motivo sin exponer el pool ni la API key', async () => {
      const { service, create } = crearService();
      create.mockResolvedValue({ choices: [{ message: { content: 'no soy json' } }] });
      const warnSpy = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);

      expect(await service.asignar(POOL, [1, 2], META_CON_EDITOR)).toBeNull();
      expect(warnSpy).toHaveBeenCalledTimes(1);
      const mensaje = warnSpy.mock.calls[0][0] as string;
      expect(mensaje).toContain('sintetico');
      expect(mensaje).not.toContain('sk-test');
    });
  });
});
