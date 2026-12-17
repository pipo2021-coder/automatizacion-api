import { NoticiasIaService } from './noticias-ia.service';

function crearService(respuestaIa: unknown, modeloEsperado?: string) {
  const create = jest.fn().mockResolvedValue({
    choices: [{ message: { content: JSON.stringify(respuestaIa) } }],
  });
  const configService = {
    get: jest.fn((clave: string) => {
      if (clave === 'OPENAI_API_KEY') return 'sk-test';
      if (clave === 'OPENAI_MODEL_NOTICIAS') return modeloEsperado;
      return undefined;
    }),
  } as any;
  const service = new NoticiasIaService(configService);
  (service as any).openai = { chat: { completions: { create } } };
  return { service, create };
}

describe('NoticiasIaService', () => {
  describe('reescribirYClasificar', () => {
    it('devuelve titulo/cuerpo/region/categoria del JSON de la IA', async () => {
      const { service } = crearService({
        titulo: 'Nuevo titular', cuerpo: 'P1.\n\nP2.', region: 'La Paz', categoria: 'politica',
      });
      await expect(service.reescribirYClasificar('t', 'c')).resolves.toEqual({
        titulo: 'Nuevo titular', cuerpo: 'P1.\n\nP2.', region: 'La Paz', categoria: 'politica',
      });
    });

    it('usa gpt-4o-mini por default y respeta OPENAI_MODEL_NOTICIAS', async () => {
      const { service, create } = crearService({
        titulo: 't', cuerpo: 'c'.repeat(10), region: 'nacional', categoria: 'sociedad',
      });
      await service.reescribirYClasificar('t', 'c');
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'gpt-4o-mini', response_format: expect.objectContaining({ type: 'json_schema' }) }),
        expect.anything(),
      );
      const conModelo = crearService(
        { titulo: 't', cuerpo: 'c', region: 'nacional', categoria: 'sociedad' },
        'gpt-4o',
      );
      await conModelo.service.reescribirYClasificar('t', 'c');
      expect(conModelo.create).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'gpt-4o' }),
        expect.anything(),
      );
    });

    it('el prompt invierte el default: departamento identificable gana aunque "interese al país"', async () => {
      const { service, create } = crearService({
        titulo: 't', cuerpo: 'c', region: 'Oruro', categoria: 'policial',
      });
      await service.reescribirYClasificar('t', 'c');
      const prompt = create.mock.calls[0][0].messages[1].content as string;
      expect(prompt).toContain('RESERVADO');
      expect(prompt).toContain('Gran Poder');
      expect(prompt).toMatch(/estafa en Oruro/i);
      // Sin regionFuente no aparece la pista del medio.
      expect(prompt).not.toContain('viene de un medio');
    });

    it('con regionFuente incluye la pista del medio de origen', async () => {
      const { service, create } = crearService({
        titulo: 't', cuerpo: 'c', region: 'Oruro', categoria: 'policial',
      });
      await service.reescribirYClasificar('t', 'c', { regionFuente: 'Oruro' });
      const prompt = create.mock.calls[0][0].messages[1].content as string;
      expect(prompt).toContain('viene de un medio de Oruro');
    });

    it('El Alto es región válida para la IA (aparece en el prompt)', async () => {
      const { service, create } = crearService({
        titulo: 't', cuerpo: 'c', region: 'El Alto', categoria: 'sociedad',
      });
      await expect(service.reescribirYClasificar('t', 'c')).resolves.toMatchObject({
        region: 'El Alto',
      });
      const prompt = create.mock.calls[0][0].messages[1].content as string;
      expect(prompt).toContain('El Alto');
    });

    it('región inventada por la IA → error (no se publica con región basura)', async () => {
      const { service } = crearService({ titulo: 't', cuerpo: 'c', region: 'Buenos Aires', categoria: 'sociedad' });
      await expect(service.reescribirYClasificar('t', 'c')).rejects.toThrow(/región/i);
    });

    it('categoría inventada por la IA → error (el slug tiene que existir en los sitios WP)', async () => {
      const { service } = crearService({ titulo: 't', cuerpo: 'c', region: 'nacional', categoria: 'farandula' });
      await expect(service.reescribirYClasificar('t', 'c')).rejects.toThrow(/categoría/i);
    });

    it('JSON incompleto → error', async () => {
      const { service } = crearService({ titulo: 't' });
      await expect(service.reescribirYClasificar('t', 'c')).rejects.toThrow();
    });
  });

  // Con `json_object` la API solo prometía JSON válido: una región inventada
  // llegaba hasta acá, lanzaba, y quemaba uno de los 3 intentos de IA de la
  // noticia. El enum del esquema estricto hace que no pueda llegar.
  describe('esquema estricto', () => {
    it('declara region y categoria como enum con las listas reales', async () => {
      const { service, create } = crearService({
        titulo: 't', cuerpo: 'c', region: 'Oruro', categoria: 'policial',
      });

      await service.reescribirYClasificar('t', 'c');

      const esquema = create.mock.calls[0][0].response_format.json_schema;
      expect(esquema.strict).toBe(true);
      expect(esquema.schema.properties.region.enum).toContain('El Alto');
      expect(esquema.schema.properties.region.enum).toContain('nacional');
      expect(esquema.schema.properties.categoria.enum).toContain('policial');
      expect(esquema.schema.additionalProperties).toBe(false);
      expect(esquema.schema.required).toEqual(['titulo', 'cuerpo', 'region', 'categoria']);
    });

    it('la redacción por página exige titulo, bajada y bloques', async () => {
      const bloque = {
        tipo: 'parrafo',
        texto: 'P.',
        items: [],
        ordenada: false,
        encabezados: [],
        filas: [],
      };
      const { service, create } = crearService({
        titulo: 't',
        bajada: 'b',
        bloques: [1, 2, 3, 4, 5].map(() => bloque),
      });

      await service.redactarParaPagina('t', 'c', { nombre: 'Radar' } as any);

      const esquema = create.mock.calls[0][0].response_format.json_schema;
      expect(esquema.schema.required).toEqual(['titulo', 'bajada', 'bloques']);
      expect(esquema.schema.additionalProperties).toBe(false);
      // `strict: true` exige TODA propiedad del bloque en `required`, aunque
      // cada tipo de bloque use solo dos.
      expect(esquema.schema.properties.bloques.items.required).toEqual([
        'tipo', 'texto', 'items', 'ordenada', 'encabezados', 'filas',
      ]);
    });
  });

  describe('redactarParaPagina', () => {
    // 5 párrafos: el piso que habilita subtítulos en normalizarBloques.
    function bloquesValidos() {
      return [1, 2, 3, 4, 5].map((n) => ({
        tipo: 'parrafo',
        texto: `Párrafo ${n}.`,
        items: [],
        ordenada: false,
        encabezados: [],
        filas: [],
      }));
    }

    it('devuelve texto plano y HTML del mismo cuerpo, y pasa el contexto de la página', async () => {
      const { service, create } = crearService({
        titulo: 'Versión propia',
        bajada: 'Una entradilla.',
        bloques: bloquesValidos(),
      });
      const resultado = await service.redactarParaPagina('t', 'c', {
        nombre: 'Radar Illimani',
        linea_editorial: 'Comunitario y ciudadano',
        publico: '30-65 años',
      });
      expect(resultado.titulo).toBe('Versión propia');
      expect(resultado.cuerpo).toBe('Párrafo 1.\n\nPárrafo 2.\n\nPárrafo 3.\n\nPárrafo 4.\n\nPárrafo 5.');
      expect(resultado.cuerpoHtml).toBe(
        '<p>Párrafo 1.</p><p>Párrafo 2.</p><p>Párrafo 3.</p><p>Párrafo 4.</p><p>Párrafo 5.</p>',
      );
      const prompt = create.mock.calls[0][0].messages[1].content as string;
      expect(prompt).toContain('Radar Illimani');
      expect(prompt).toContain('Comunitario y ciudadano');
    });

    it('no filtra "undefined" al prompt cuando la página no tiene contexto', async () => {
      const { service, create } = crearService({
        titulo: 't', bajada: '', bloques: bloquesValidos(),
      });
      await service.redactarParaPagina('t', 'c', { nombre: 'Soy Paceño' });
      const prompt = create.mock.calls[0][0].messages[1].content as string;
      expect(prompt).toContain('Soy Paceño');
      expect(prompt).not.toContain('undefined');
    });

    it('respuesta sin bloques usables → error (el caller decide el fallback)', async () => {
      const { service } = crearService({ titulo: 'Solo titulo', bajada: '', bloques: [] });
      await expect(
        service.redactarParaPagina('t', 'c', { nombre: 'X' }),
      ).rejects.toThrow(/cuerpo/i);
    });

    it('devuelve la bajada en texto plano y en HTML inline', async () => {
      const { service } = crearService({
        titulo: 'Versión propia',
        bajada: 'Una **entradilla** de dos líneas.',
        bloques: bloquesValidos(),
      });
      const resultado = await service.redactarParaPagina('t', 'c', { nombre: 'Radar Illimani' });
      expect(resultado.bajada).toBe('Una entradilla de dos líneas.');
      expect(resultado.bajadaHtml).toBe('Una <strong>entradilla</strong> de dos líneas.');
    });

    it('sin bajada, ambos campos quedan vacíos', async () => {
      const { service } = crearService({
        titulo: 'Versión propia', bajada: '', bloques: bloquesValidos(),
      });
      const resultado = await service.redactarParaPagina('t', 'c', { nombre: 'Radar Illimani' });
      expect(resultado.bajada).toBe('');
      expect(resultado.bajadaHtml).toBe('');
    });

    it('aplica la normalización: un subtítulo inicial se descarta', async () => {
      const { service } = crearService({
        titulo: 't',
        bajada: '',
        bloques: [
          { tipo: 'subtitulo', texto: 'Arranque', items: [], ordenada: false, encabezados: [], filas: [] },
          ...bloquesValidos(),
        ],
      });
      const resultado = await service.redactarParaPagina('t', 'c', { nombre: 'X' });
      expect(resultado.cuerpoHtml).not.toContain('<h2>');
      expect(resultado.cuerpo).not.toContain('Arranque');
    });

    it('pide el esquema estricto de bloques a la API', async () => {
      const { service, create } = crearService({
        titulo: 't', bajada: '', bloques: bloquesValidos(),
      });
      await service.redactarParaPagina('t', 'c', { nombre: 'X' });
      const formato = create.mock.calls[0][0].response_format;
      expect(formato.type).toBe('json_schema');
      expect(formato.json_schema.strict).toBe(true);
      expect(formato.json_schema.schema.properties.bloques.type).toBe('array');
    });

    // El prompt le enseña al modelo a usar **negrita**, así que también las
    // escribe en el titular. Sin limpiarlas salían impresas en WordPress y en
    // NotaPrensa.titulo, que es lo que leen las portadas.
    it('limpia las marcas de formato del titular', async () => {
      const { service } = crearService({
        titulo: '**Escándalo**: renuncia el _ministro_',
        bajada: '',
        bloques: bloquesValidos(),
      });
      const resultado = await service.redactarParaPagina('t', 'c', { nombre: 'X' });
      expect(resultado.titulo).toBe('Escándalo: renuncia el ministro');
    });

    it('un titular que es solo marcas lanza, no publica uno vacío', async () => {
      const { service } = crearService({
        titulo: '** **', bajada: '', bloques: bloquesValidos(),
      });
      await expect(
        service.redactarParaPagina('t', 'c', { nombre: 'X' }),
      ).rejects.toThrow(/titular/i);
    });
  });
});
