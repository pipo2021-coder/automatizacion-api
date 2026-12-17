import { Types } from 'mongoose';
import { AjustadorIaService, NotaParaAjustar } from './ajustador-ia.service';
import { SlotTemplate, TemplateRegistry } from './template-registry';

// Mismo criterio de "±10% del rango" que la propia validación del service —
// duplicado a propósito en el test para no depender de un método privado.
function dentroDeRango(largo: number, min: number, max: number): boolean {
  const toleranciaMin = Math.floor(min - min * 0.1);
  const toleranciaMax = Math.ceil(max + max * 0.1);
  return largo >= toleranciaMin && largo <= toleranciaMax;
}

const SLOT_SINTETICO: SlotTemplate = {
  posicion: 1,
  zona: 'zona-test',
  foto: false,
  presupuestos: { titulo: [10, 20] },
  estructuras: {},
};

const NOTA_SINTETICA: NotaParaAjustar = {
  id: new Types.ObjectId().toString(),
  titulo: 'Este es un titular de prueba bastante largo para forzar el truncado',
  cuerpo:
    'Esta es la primera oración del cuerpo de la nota. Esta es la segunda oración con más contexto. ' +
    'Esta es la tercera oración que cierra la idea.',
  extracto: 'Este es el extracto breve de la nota de prueba.',
};

function crearService(configOverrides: Record<string, string | undefined> = {}) {
  const create = jest.fn();
  const findOne = jest.fn();
  const findOneAndUpdate = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(undefined) });
  const configService = {
    get: jest.fn((clave: string) => {
      if (clave === 'OPENAI_API_KEY') return 'sk-test';
      return configOverrides[clave];
    }),
  } as any;
  const portadaTextoModel = { findOne, findOneAndUpdate } as any;
  const service = new AjustadorIaService(configService, portadaTextoModel);
  (service as any).openai = { chat: { completions: { create } } };
  return { service, create, findOne, findOneAndUpdate };
}

function respuestaOpenAi(objeto: unknown) {
  return { choices: [{ message: { content: JSON.stringify(objeto) } }] };
}

describe('AjustadorIaService', () => {
  describe('cache', () => {
    it('cache hit no llama a OpenAI y devuelve los textos cacheados', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue({ textos: { titulo: 'Ya cacheado acá' } }) });

      const resultado = await service.ajustar(NOTA_SINTETICA, 'radar-illimani', SLOT_SINTETICO);

      expect(resultado).toEqual({ titulo: 'Ya cacheado acá' });
      expect(create).not.toHaveBeenCalled();
    });
  });

  // El preview del tablero se dispara al abrir y después de cada cambio de
  // espacio: pasar por la IA costaba hasta 20 redacciones por vista.
  describe('ajustarSinIa (preview)', () => {
    it('devuelve el texto cacheado de un envío anterior sin llamar a OpenAI', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue({ textos: { titulo: 'Ya cacheado acá' } }) });

      const resultado = await service.ajustarSinIa(NOTA_SINTETICA, 'radar-illimani', SLOT_SINTETICO);

      expect(resultado).toEqual({ titulo: 'Ya cacheado acá' });
      expect(create).not.toHaveBeenCalled();
    });

    it('sin cache usa el determinista, no llama a OpenAI y no ensucia el cache', async () => {
      const { service, create, findOne, findOneAndUpdate } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });

      const resultado = await service.ajustarSinIa(NOTA_SINTETICA, 'radar-illimani', SLOT_SINTETICO);

      expect(create).not.toHaveBeenCalled();
      // Guardarlo haría que el envío posterior lo tomara por un ajuste real.
      expect(findOneAndUpdate).not.toHaveBeenCalled();
      expect(resultado.titulo).toBe((service as any).truncarEnPalabra(NOTA_SINTETICA.titulo, 20));
    });
  });

  describe('respuesta válida de OpenAI', () => {
    it('la guarda en cache y la devuelve tal cual', async () => {
      const { service, create, findOne, findOneAndUpdate } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      // "Un titular que llena" = 20 caracteres = el máximo de [10,20].
      // Tiene que llegar al 90% del máximo (18): un texto más corto se
      // rechaza aunque supere el `min` del presupuesto (ver el test de
      // abajo sobre textos cortos).
      create.mockResolvedValue(respuestaOpenAi({ titulo: 'Un titular que llena' }));

      const resultado = await service.ajustar(NOTA_SINTETICA, 'radar-illimani', SLOT_SINTETICO);

      expect(resultado).toEqual({ titulo: 'Un titular que llena' });
      expect(create).toHaveBeenCalledTimes(1);
      expect(findOneAndUpdate).toHaveBeenCalledTimes(1);
      const [filtro, actualizacion, opciones] = findOneAndUpdate.mock.calls[0];
      expect(filtro).toMatchObject({ template_slug: 'radar-illimani', zona: 'zona-test' });
      expect(actualizacion).toEqual({ $set: { textos: { titulo: 'Un titular que llena' } } });
      expect(opciones).toEqual({ upsert: true });
    });
  });

  describe('salida fuera de presupuesto', () => {
    it('corrige en varias rondas y, si la IA insiste, conserva su texto en vez de truncar la nota original', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      // Espacio largo: ahí un texto corto pero completo se conserva. (En uno
      // corto —un cintillo— la regla es la contraria: ver 'espacios cortos'.)
      const slotLargo: SlotTemplate = { ...SLOT_SINTETICO, presupuestos: { titulo: [60, 90] } };
      // 33 caracteres para un espacio de 60-90: corto, pero es una frase
      // entera y no un muñón, así que se conserva.
      const corto = 'Paz cambia su gabinete este lunes';
      create.mockResolvedValue(respuestaOpenAi({ titulo: corto }));

      const resultado = await service.ajustar(NOTA_SINTETICA, 'radar-illimani', slotLargo);

      // 1 generación + 3 rondas de corrección.
      expect(create).toHaveBeenCalledTimes(4);
      // La corrección dice el largo real y el que hace falta, no un genérico.
      const promptCorreccion = create.mock.calls[1][0].messages[1].content as string;
      expect(promptCorreccion).toContain('escribiste 33 caracteres');
      // Corto pero completo — le gana al truncado de la nota original.
      expect(resultado.titulo).toBe(corto);
      expect(resultado.titulo).not.toBe((service as any).truncarEnPalabra(NOTA_SINTETICA.titulo, 20));
    });

    it('cae al fallback en el campo que viene vacío o es un muñón, y solo en ese', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      const slot: SlotTemplate = {
        ...SLOT_SINTETICO,
        presupuestos: { titulo: [10, 20], resumen: [10, 20] },
      };
      // "El" es un muñón (menos de la mitad del mínimo): un hueco así rompe el
      // diseño, ahí sí conviene el fallback. El titular válido no se toca.
      create.mockResolvedValue(respuestaOpenAi({ titulo: 'Un titular que llena', resumen: 'El' }));

      const resultado = await service.ajustar(NOTA_SINTETICA, 'radar-illimani', slot);

      expect(resultado.titulo).toBe('Un titular que llena');
      expect(resultado.resumen).not.toBe('El');
      expect((resultado.resumen as string).length).toBeGreaterThanOrEqual(10);
    });

    // Bug real de producción (2026-08-03): el piso de aceptación en el 90% del
    // máximo hacía que la IA tuviera que acertar una ventana angosta en TODOS
    // los campos del slot y dos veces seguidas. En slots grandes casi nunca lo
    // lograba, así que cada portada salía armada con el fallback — es decir,
    // con cada titular y cada bajada cortados a mitad de oración. Un texto
    // corto pero completo es preferible a uno truncado.
    it('acepta el 2do intento si entra en el rango declarado aunque no llegue al piso del 90%', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      // 13 caracteres: dentro de [10,20], pero por debajo del piso (18).
      const corto = 'Titular corto';
      expect(corto.length).toBeGreaterThanOrEqual(10);
      expect(corto.length).toBeLessThan(Math.floor(20 * 0.9));
      create.mockResolvedValue(respuestaOpenAi({ titulo: corto }));

      const resultado = await service.ajustar(NOTA_SINTETICA, 'radar-illimani', SLOT_SINTETICO);

      expect(create).toHaveBeenCalledTimes(4);
      // Se usa la salida de la IA tal cual, NO el truncado del original.
      expect(resultado.titulo).toBe(corto);
      expect(resultado.titulo).not.toBe(
        (service as any).truncarEnPalabra(NOTA_SINTETICA.titulo, 20),
      );
    });
  });

  // Medido con datos reales de producción (2026-08-03): cuando la IA falla el
  // presupuesto casi siempre es porque SE PASA, y por mucho (desgloses de 509 y
  // 584 caracteres contra presupuestos de 168 y 120). Mandar eso al fallback es
  // la peor salida: descarta un texto ya redactado para el slot y trunca LA
  // NOTA ORIGINAL en su lugar. Recortar la propia salida de la IA conserva la
  // redacción y entra en la caja.
  describe('salida que se pasa del máximo', () => {
    // 57 caracteres contra un máximo de 20 (fuera incluso del ±10%).
    const SE_PASA = 'Cayó el puente. Vecinos quedaron aislados por la crecida.';

    it('recorta el campo que sobra en vez de caer al fallback, y no toca el que queda corto', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      const slot: SlotTemplate = {
        ...SLOT_SINTETICO,
        presupuestos: { titulo: [10, 20], resumen: [10, 20] },
      };
      // `resumen` queda por debajo del piso del 90% (18) pero dentro del rango
      // declarado: ese no se arregla recortando, tiene que pasar intacto.
      create.mockResolvedValue(respuestaOpenAi({ titulo: SE_PASA, resumen: 'Titular corto' }));

      const resultado = await service.ajustar(NOTA_SINTETICA, 'radar-illimani', slot);

      expect(create).toHaveBeenCalledTimes(4);
      // Recortado en fin de oración, no a mitad de frase.
      expect(resultado.titulo).toBe('Cayó el puente.');
      expect(resultado.titulo.length).toBeLessThanOrEqual(20);
      expect(resultado.resumen).toBe('Titular corto');
      // Y sobre todo: NO es el truncado de la nota original (el fallback).
      expect(resultado.titulo).not.toBe((service as any).truncarEnPalabra(NOTA_SINTETICA.titulo, 20));
    });

    it('corta por palabra si cerrar en el punto dejaría el campo por debajo del mínimo', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      // Rango angosto [18,20]: cerrar en el punto daría 15 caracteres, inválido
      // otra vez — y un campo inválido vuelve a terminar en el fallback.
      const slot: SlotTemplate = { ...SLOT_SINTETICO, presupuestos: { titulo: [18, 20] } };
      create.mockResolvedValue(
        respuestaOpenAi({ titulo: 'Cayó el puente. Los vecinos quedaron aislados por la crecida.' }),
      );

      const resultado = await service.ajustar(NOTA_SINTETICA, 'radar-illimani', slot);

      // El corte por palabra daría "Cayó el puente. Los", que deja la frase
      // colgando en un artículo: se cierra en el punto aunque quede más corto
      // que el mínimo. Corto y completo antes que largo y cortado.
      expect(resultado.titulo).toBe('Cayó el puente.');
      expect(resultado.titulo.length).toBeLessThanOrEqual(20);
    });

    it('recorta también los ítems de un array que se pasan, dejando intactos los que entran', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      const slot: SlotTemplate = {
        ...SLOT_SINTETICO,
        presupuestos: {},
        estructuras: { decks: { cantidad: 2, chars: [10, 40] } },
      };
      const corto = 'Un deck que entra bien acá.';
      create.mockResolvedValue(
        respuestaOpenAi({
          decks: ['El río creció anoche. Los vecinos evacuaron sus casas por la madrugada.', corto],
        }),
      );

      const resultado = await service.ajustar(NOTA_SINTETICA, 'radar-illimani', slot);

      const decks = resultado.decks as string[];
      expect(decks[0]).toBe('El río creció anoche. Los vecinos');
      expect(decks[0].length).toBeLessThanOrEqual(40);
      expect(decks[1]).toBe(corto);
    });
  });

  // EL bug que se vio impreso el 2026-08-03 en Altura Digital: todos los
  // titulares cortados a mitad de frase. Reproducido contra la API real — la IA
  // devolvía el titular perfecto y fallaba SOLO el array de párrafos, copiando
  // la especificación del prompt ({"cantidad":3,"chars":[...]}) en vez de
  // devolver un array plano. Como la validación era todo-o-nada, ese único
  // campo mandaba el slot entero al fallback, que reescribe TODOS los campos
  // truncando la nota original.
  describe('array devuelto con la forma de la especificación', () => {
    const SLOT_CON_CUERPO: SlotTemplate = {
      ...SLOT_SINTETICO,
      presupuestos: { titulo: [10, 20] },
      estructuras: { cuerpo: { cantidad: 2, chars: [20, 40] } },
    };
    const PARRAFOS = ['Primer párrafo con largo suficiente.', 'Segundo párrafo con largo bastante.'];

    it('normaliza los párrafos que vienen adentro de "chars" y conserva el titular bueno', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create.mockResolvedValue(
        respuestaOpenAi({ titulo: 'Un titular que llena', cuerpo: { cantidad: 2, chars: PARRAFOS } }),
      );

      const resultado = await service.ajustar(NOTA_SINTETICA, 'radar-illimani', SLOT_CON_CUERPO);

      expect(resultado.cuerpo).toEqual(PARRAFOS);
      // Y sobre todo: el titular válido de la IA sobrevive al fallo del array.
      expect(resultado.titulo).toBe('Un titular que llena');
      expect(resultado.titulo).not.toBe((service as any).truncarEnPalabra(NOTA_SINTETICA.titulo, 20));
    });

    it('normaliza también un objeto con una clave por párrafo', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create.mockResolvedValue(
        respuestaOpenAi({
          titulo: 'Un titular que llena',
          cuerpo: { p1: PARRAFOS[0], p2: PARRAFOS[1] },
        }),
      );

      const resultado = await service.ajustar(NOTA_SINTETICA, 'radar-illimani', SLOT_CON_CUERPO);

      expect(resultado.cuerpo).toEqual(PARRAFOS);
    });

    it('el prompt muestra la forma exacta del array, no solo la especificación', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create.mockResolvedValue(respuestaOpenAi({ titulo: 'Un titular que llena', cuerpo: PARRAFOS }));

      await service.ajustar(NOTA_SINTETICA, 'radar-illimani', SLOT_CON_CUERPO);

      const prompt = create.mock.calls[0][0].messages[1].content as string;
      expect(prompt).toContain('{"cuerpo":["texto 1 de cuerpo","texto 2 de cuerpo"]}');
      expect(prompt).toContain('nunca uses "cantidad" ni "chars" como claves');
    });
  });

  // EL caso que se vio impreso el 2026-08-04 en Pulso Orureño: la IA erraba el
  // presupuesto de los titulares por 40-100% (88 caracteres para un espacio de
  // 40-55) y el código recortaba, así que salían "Fernando Aramayo asumirá el
  // Ministerio de". Recortar por código nunca puede dar una frase entera:
  // acortar es tarea de quien redacta.
  describe('rondas de corrección', () => {
    const SLOT_TITULO: SlotTemplate = { ...SLOT_SINTETICO, presupuestos: { titulo: [40, 55] } };
    const LARGO = 'Fernando Aramayo asumirá el Ministerio de la Presidencia en reemplazo de Lupo';
    // 54 caracteres: dentro de la ventana real 49-55 (el 90% de 55 es 49).
    const CORREGIDO = 'Aramayo asume el Ministerio de la Presidencia del país';

    it('acorta con la IA en vez de recortar: el titular queda entero', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create
        .mockResolvedValueOnce(respuestaOpenAi({ titulo: LARGO }))
        // La ronda de corrección devuelve VERSIONES; medimos y elegimos acá.
        .mockResolvedValueOnce(
          respuestaOpenAi({ titulo: [LARGO, CORREGIDO, 'Aramayo asume el Ministerio'] }),
        );

      const resultado = await service.ajustar(NOTA_SINTETICA, 'pulso-orureno', SLOT_TITULO);

      expect(create).toHaveBeenCalledTimes(2);
      // De las 3 versiones: la larga no entra, la corta desperdicia espacio.
      expect(resultado.titulo).toBe(CORREGIDO);
      // Lo que importa: NO es el texto largo cortado con tijera.
      expect(resultado.titulo).not.toBe(LARGO.slice(0, 55).trim());
      expect(resultado.titulo.endsWith('de')).toBe(false);
    });

    it('la corrección dice cuántos caracteres sobran y pide solo ese campo', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      const slot: SlotTemplate = {
        ...SLOT_SINTETICO,
        presupuestos: { titulo: [40, 55], bajada: [40, 55] },
      };
      create
        .mockResolvedValueOnce(respuestaOpenAi({ titulo: LARGO, bajada: CORREGIDO }))
        .mockResolvedValueOnce(respuestaOpenAi({ titulo: CORREGIDO }));

      await service.ajustar(NOTA_SINTETICA, 'pulso-orureno', slot);

      const prompt = create.mock.calls[1][0].messages[1].content as string;
      expect(prompt).toContain(`escribiste ${LARGO.length} caracteres`);
      expect(prompt).toContain(`Sobran ${LARGO.length - 55} caracteres`);
      // El campo que ya estaba bien no se vuelve a pedir ni a arriesgar.
      expect(prompt).toContain('["titulo"]');
      expect(prompt).not.toContain('"bajada"');
    });

    it('alarga cuando el campo quedó corto, en vez de dejar el hueco', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create
        .mockResolvedValueOnce(respuestaOpenAi({ titulo: 'Aramayo asume' }))
        .mockResolvedValueOnce(respuestaOpenAi({ titulo: ['Aramayo asume', CORREGIDO] }));

      const resultado = await service.ajustar(NOTA_SINTETICA, 'pulso-orureno', SLOT_TITULO);

      const prompt = create.mock.calls[1][0].messages[1].content as string;
      expect(prompt).toContain('Faltan');
      expect(prompt).toContain('desarrollalo más');
      expect(resultado.titulo).toBe(CORREGIDO);
    });

    it('el prompt inicial da la ventana 90-100% de cada espacio y qué va en él', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      const slot: SlotTemplate = {
        ...SLOT_SINTETICO,
        presupuestos: { cifra: [7, 11] },
        criteriosPorCampo: { cifra: "la cifra en formato corto ('Bs 779 MM'), sola y grande" },
      };
      create.mockResolvedValue(respuestaOpenAi({ cifra: 'Bs 779 MM' }));

      await service.ajustar(NOTA_SINTETICA, 'pulso-orureno', slot);

      const prompt = create.mock.calls[0][0].messages[1].content as string;
      // floor(11*0.9) = 9 → ventana 9-11, no el 7-11 declarado.
      expect(prompt).toContain('"cifra": entre 9 y 11 caracteres.');
      expect(prompt).toContain("Qué va acá: la cifra en formato corto ('Bs 779 MM'), sola y grande");
    });
  });

  // Un texto que entra perfecto en la caja pero termina en preposición se lee
  // como un defecto de imprenta. Visto contra la API real el 2026-08-04: con
  // la instrucción de llenar hasta el máximo, la IA se queda sin lugar y corta
  // ella misma la última idea ("...abastecimiento de combustibles que").
  describe('frases que quedan colgando', () => {
    const SLOT_TEXTO: SlotTemplate = { ...SLOT_SINTETICO, presupuestos: { texto: [40, 55] } };
    const COLGANDO = 'El presidente aseguró que la economía mejorará hasta';
    const CERRADO = 'El presidente aseguró que la economía mejorará pronto';

    it('lo trata como error y dispara una corrección, aunque el largo esté bien', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      expect(COLGANDO.length).toBeGreaterThanOrEqual(Math.floor(55 * 0.9));
      expect(COLGANDO.length).toBeLessThanOrEqual(55);
      create
        .mockResolvedValueOnce(respuestaOpenAi({ texto: COLGANDO }))
        .mockResolvedValueOnce(respuestaOpenAi({ texto: CERRADO }));

      const resultado = await service.ajustar(NOTA_SINTETICA, 'pulso-orureno', SLOT_TEXTO);

      expect(create).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(create.mock.calls[1][0])).toContain('termina cortado');
      expect(resultado.texto).toBe(CERRADO);
    });

    it('si la IA insiste, se cierra por código sacando la palabra que cuelga', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create.mockResolvedValue(respuestaOpenAi({ texto: COLGANDO }));

      const resultado = await service.ajustar(NOTA_SINTETICA, 'pulso-orureno', SLOT_TEXTO);

      expect(resultado.texto).toBe('El presidente aseguró que la economía mejorará');
    });

    // Medido con los dos modelos el 2026-08-04: llegan al largo exacto y
    // cierran con coma o con un "todo" colgado.
    it('un texto que termina en coma también está cortado', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      // 50 caracteres: entra en la caja (49-55) y aun así está cortado.
      const conComa = 'Reyes Villa dice que el país va a mejorar en breve,';
      expect(conComa.length).toBeGreaterThanOrEqual(Math.floor(55 * 0.9));
      create.mockResolvedValue(respuestaOpenAi({ texto: conComa }));

      const resultado = await service.ajustar(NOTA_SINTETICA, 'pulso-orureno', SLOT_TEXTO);

      expect(JSON.stringify(create.mock.calls[1][0])).toContain('anuncia que sigue');
      expect(resultado.texto).toBe('Reyes Villa dice que el país va a mejorar en breve');
    });

    it('no toca los tramos de un titular partido, que siguen en el tramo siguiente', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      const slot: SlotTemplate = {
        ...SLOT_SINTETICO,
        presupuestos: { titulo_l1: [12, 18], titulo_l2: [12, 18] },
      };
      create.mockResolvedValue(
        respuestaOpenAi({ titulo_l1: 'Récord de soya y', titulo_l2: 'puerto en fila ya' }),
      );

      const resultado = await service.ajustar(NOTA_SINTETICA, 'voces-del-oriente', slot);

      expect(create).toHaveBeenCalledTimes(1);
      expect(resultado.titulo_l1).toBe('Récord de soya y');
    });
  });

  // El punto central del enfoque: el modelo no puede contar caracteres, así
  // que no se le pide acertar un número — se le piden varias versiones y la
  // medición, que es exacta, la hacemos acá. Medido el 2026-08-04: gpt-4o erró
  // el largo tanto como gpt-4o-mini, no es cuestión de modelo.
  describe('elección entre versiones', () => {
    const SLOT: SlotTemplate = { ...SLOT_SINTETICO, presupuestos: { titulo: [40, 55] } };

    async function conVersiones(versiones: string[]) {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create
        .mockResolvedValueOnce(respuestaOpenAi({ titulo: 'x' }))
        // Todas las rondas devuelven lo mismo: si la elección fuera mala, el
        // test vería el resultado del fallback, no una versión distinta.
        .mockResolvedValue(respuestaOpenAi({ titulo: versiones }));
      return service.ajustar(NOTA_SINTETICA, 'pulso-orureno', SLOT);
    }

    it('elige la más larga que entra en la caja: llenar el espacio es el objetivo', async () => {
      const resultado = await conVersiones([
        'Paz prevé mejoras',
        'Paz asegura que el país mejora en septiembre',
        'Paz asegura que la situación del país va a mejorar',
      ]);

      expect(resultado.titulo).toBe('Paz asegura que la situación del país va a mejorar');
    });

    it('descarta la que se pasa del máximo aunque sea la más larga', async () => {
      const largo = 'Paz asegura que la situación económica del país mejorará hasta septiembre';
      expect(largo.length).toBeGreaterThan(55);

      const resultado = await conVersiones([largo, 'Paz asegura que la situación del país va a mejorar']);

      expect(resultado.titulo).toBe('Paz asegura que la situación del país va a mejorar');
    });

    it('descarta la que queda colgando aunque mida justo', async () => {
      const colgando = 'Paz asegura que la situación del país mejorará hasta';
      expect(colgando.length).toBeGreaterThanOrEqual(Math.floor(55 * 0.9));

      const resultado = await conVersiones([colgando, 'Paz asegura que la situación del país va a mejorar']);

      expect(resultado.titulo).toBe('Paz asegura que la situación del país va a mejorar');
    });

    it('si ninguna llena el espacio, se queda con la más larga que no se pase', async () => {
      const resultado = await conVersiones(['Paz prevé mejoras', 'Paz prevé mejoras pronto']);

      expect(resultado.titulo).toBe('Paz prevé mejoras pronto');
    });
  });

  // Un cintillo de dos letras no es "texto corto", es un error visible. Salió
  // impreso en Altura Digital el 2026-08-05 con la palabra "El".
  describe('espacios cortos (cintillos, chips)', () => {
    it('rechaza un cintillo por debajo del mínimo y usa el fallback', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      const slot: SlotTemplate = { ...SLOT_SINTETICO, presupuestos: { cintillo: [11, 14] } };
      create.mockResolvedValue(respuestaOpenAi({ cintillo: 'El' }));

      // Con categoría, el respaldo del rótulo es la categoría de la nota.
      const resultado = await service.ajustar(
        { ...NOTA_SINTETICA, categoria: 'Seguridad' },
        'altura-digital',
        slot,
      );

      expect(resultado.cintillo).toBe('Seguridad');
    });

    it('en un espacio largo un texto corto sí se conserva (no es un rótulo)', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      const slot: SlotTemplate = { ...SLOT_SINTETICO, presupuestos: { texto: [100, 120] } };
      const corto = 'El presidente confirmó el cambio de gabinete para el lunes.';
      create.mockResolvedValue(respuestaOpenAi({ texto: corto }));

      const resultado = await service.ajustar(NOTA_SINTETICA, 'altura-digital', slot);

      expect(resultado.texto).toBe(corto);
    });
  });

  describe('truncarEnPalabra', () => {
    it('cierra en el punto anterior en vez de cortar la frase por la mitad', () => {
      const { service } = crearService();
      const texto = 'Primera oración completa. Segunda oración que se pasa del límite permitido.';

      // max=40: cerrar en el punto deja 25 chars, por encima del 60% (24).
      const recortado = (service as any).truncarEnPalabra(texto, 40) as string;

      expect(recortado).toBe('Primera oración completa.');
      expect(recortado.endsWith('.')).toBe(true);
    });

    it('cae al corte por palabra si retroceder al punto dejaría menos del 60% del presupuesto', () => {
      const { service } = crearService();
      // El único punto está muy al principio: cerrar ahí desperdiciaría la caja.
      const texto = 'Sí. Una oración larga que ocupa casi todo el presupuesto disponible del campo.';

      const recortado = (service as any).truncarEnPalabra(texto, 50) as string;

      expect(recortado).not.toBe('Sí.');
      expect(recortado.length).toBeLessThanOrEqual(50);
      expect(recortado.endsWith(' ')).toBe(false);
    });
  });

  describe('error de OpenAI', () => {
    // Sin espera real entre intentos: lo que se prueba es el reintento, no el
    // reloj.
    const SIN_ESPERA = { PORTADAS_AJUSTE_ESPERA_MS: '0' };

    // 2026-08-10: la red del server dejaba pasar 4 de cada 6 llamadas a
    // OpenAI, y cada timeout se cambiaba por una portada con el titular
    // truncado. Un timeout no es una respuesta mala: es ninguna respuesta.
    it('reintenta ante una falla de RED y se queda con la respuesta buena', async () => {
      const { service, create, findOne } = crearService(SIN_ESPERA);
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create
        .mockRejectedValueOnce(new Error('Connect Timeout Error'))
        .mockResolvedValueOnce(respuestaOpenAi({ titulo: 'Titular redactado ok' }));

      const resultado = await service.ajustar(NOTA_SINTETICA, 'radar-illimani', SLOT_SINTETICO);

      expect(create).toHaveBeenCalledTimes(2);
      expect(resultado.titulo).toBe('Titular redactado ok');
    });

    it('agotados los intentos de red cae al fallback', async () => {
      const { service, create, findOne } = crearService(SIN_ESPERA);
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create.mockRejectedValue(new Error('ECONNREFUSED'));

      const resultado = await service.ajustar(NOTA_SINTETICA, 'radar-illimani', SLOT_SINTETICO);

      expect(create).toHaveBeenCalledTimes(3);
      expect(typeof resultado.titulo).toBe('string');
    });

    // Repetir la misma llamada ante un JSON inválido daría el mismo JSON
    // inválido: para eso están las rondas de corrección, que mandan feedback.
    it('NO reintenta un error que no es de red', async () => {
      const { service, create, findOne } = crearService(SIN_ESPERA);
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create.mockRejectedValue(new Error('400 Invalid request: model not found'));

      await service.ajustar(NOTA_SINTETICA, 'radar-illimani', SLOT_SINTETICO);

      expect(create).toHaveBeenCalledTimes(1);
    });

    it('loguea el fallo (motivo + nota_id + zona) antes de caer al fallback, sin exponer la nota completa ni la API key', async () => {
      const { service, create, findOne } = crearService(SIN_ESPERA);
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create.mockRejectedValueOnce(new Error('ECONNREFUSED'));
      create.mockResolvedValue(respuestaOpenAi({ titulo: 'x' }));
      const warnSpy = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);

      await service.ajustar(NOTA_SINTETICA, 'radar-illimani', SLOT_SINTETICO);

      const mensaje = warnSpy.mock.calls[0][0] as string;
      expect(mensaje).toContain('ECONNREFUSED');
      expect(mensaje).toContain(NOTA_SINTETICA.id);
      expect(mensaje).toContain(SLOT_SINTETICO.zona);
      expect(mensaje).not.toContain(NOTA_SINTETICA.cuerpo);
      expect(mensaje).not.toContain('sk-test');
    });
  });

  // El bug impreso el 2026-08-10: con OpenAI caído, el fallback de slot entero
  // truncaba el titular en seco ("…del caso de corrupción de") y ese texto se
  // guardaba en el cache, así que salía impreso. El camino campo-por-campo ya
  // cerraba la frase desde el 2026-08-03; este no.
  // Impreso el 2026-08-11 en 12 espacios de 8 medios: "El", "La", "En" sueltos
  // donde iban un cintillo o una cifra. El respaldo llenaba esos campos de
  // 11 caracteres cortando el cuerpo de la nota.
  describe('espacios cortos: rótulos y cifras que no pueden fallar', () => {
    const conIaCaida = { PORTADAS_AJUSTE_ESPERA_MS: '0' };

    function slotCorto(clave: string, rango: [number, number]) {
      return { ...SLOT_SINTETICO, presupuestos: { titulo: [10, 60] as [number, number], [clave]: rango } };
    }

    it('un rótulo corto usa la categoría de la nota, no un pedazo del cuerpo', async () => {
      const { service, create, findOne } = crearService(conIaCaida);
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create.mockRejectedValue(new Error('Connect Timeout Error'));

      const resultado = await service.ajustar(
        { ...NOTA_SINTETICA, categoria: 'Economía' },
        'radar-illimani',
        slotCorto('cintillo', [8, 13]) as any,
      );

      expect(resultado.cintillo).toBe('Economía');
    });

    it('una caja de cifra toma el primer número de la nota', async () => {
      const { service, create, findOne } = crearService(conIaCaida);
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create.mockRejectedValue(new Error('Connect Timeout Error'));

      const resultado = await service.ajustar(
        { ...NOTA_SINTETICA, titulo: 'Sismo de 7,4 sacude Quibdó y deja 153 evacuados', categoria: 'Mundo' },
        'radar-illimani',
        slotCorto('clave1_cifra', [2, 8]) as any,
      );

      expect(resultado.clave1_cifra).toBe('7,4');
    });

    it('sin número en la nota, la caja de cifra queda con la marca de sin dato', async () => {
      const { service, create, findOne } = crearService(conIaCaida);
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create.mockRejectedValue(new Error('Connect Timeout Error'));

      const resultado = await service.ajustar(
        {
          id: NOTA_SINTETICA.id,
          titulo: 'El alcalde anuncia mejoras en el transporte público de la ciudad',
          cuerpo: 'El anuncio se hizo en una reunión con dirigentes del sector.',
          categoria: 'Ciudad',
        },
        'radar-illimani',
        slotCorto('valor', [2, 5]) as any,
      );

      expect(resultado.valor).toBe('—');
    });

    it('nunca deja un artículo suelto en un espacio corto', async () => {
      const { service, create, findOne } = crearService(conIaCaida);
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create.mockRejectedValue(new Error('Connect Timeout Error'));

      for (const clave of ['chip', 'cintillo', 'kicker', 'etiqueta', 'rotulo']) {
        const resultado = await service.ajustar(
          { ...NOTA_SINTETICA, categoria: 'Política' },
          'radar-illimani',
          slotCorto(clave, [10, 12]) as any,
        );
        expect(['el', 'la', 'los', 'las', 'un', 'una', 'de', 'del', 'en']).not.toContain(
          String(resultado[clave as keyof typeof resultado]).trim().toLowerCase(),
        );
      }
    });
  });

  // El bug del 2026-08-03 (una portada entera con los titulares cortados)
  // empezó con el modelo copiando la ESPECIFICACIÓN del array en vez del
  // array. Con esquema estricto la API rechaza esa forma antes de que llegue
  // acá: deja de depender de que el prompt se entienda.
  describe('esquema estricto de la respuesta', () => {
    function esquemaDe(create: jest.Mock, llamada = 0) {
      return create.mock.calls[llamada][0].response_format;
    }

    it('deriva el esquema del slot: presupuesto = string, estructura = array de strings', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create.mockResolvedValue(respuestaOpenAi({ titulo: 'ok', cuerpo: ['a', 'b'] }));
      const slot = {
        ...SLOT_SINTETICO,
        presupuestos: { titulo: [10, 60] as [number, number] },
        estructuras: { cuerpo: { cantidad: 2, chars: [20, 40] as [number, number] } },
      };

      await service.ajustar(NOTA_SINTETICA, 'radar-illimani', slot as any);

      const rf = esquemaDe(create);
      expect(rf.type).toBe('json_schema');
      expect(rf.json_schema.strict).toBe(true);
      expect(rf.json_schema.schema.properties.titulo).toEqual({ type: 'string' });
      expect(rf.json_schema.schema.properties.cuerpo).toEqual({
        type: 'array',
        items: { type: 'string' },
      });
    });

    // Reglas del modo estricto de OpenAI: si falta una de las dos, la API
    // rechaza el esquema entero y la llamada se cae al fallback.
    it('cumple las dos reglas del modo estricto: todo requerido y sin propiedades extra', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create.mockResolvedValue(respuestaOpenAi({ titulo: 'ok', chip: 'Salud' }));
      const slot = {
        ...SLOT_SINTETICO,
        presupuestos: { titulo: [10, 60] as [number, number], chip: [4, 12] as [number, number] },
      };

      await service.ajustar(NOTA_SINTETICA, 'radar-illimani', slot as any);

      const esquema = esquemaDe(create).json_schema.schema;
      expect(esquema.additionalProperties).toBe(false);
      expect(esquema.required.sort()).toEqual(['chip', 'titulo']);
    });

    // La corrección pide VARIANTES por campo: un presupuesto devuelve una
    // lista de textos, una estructura una lista de LISTAS. Esa anidación es la
    // que el prompt tenía que explicar con un ejemplo.
    it('en la corrección, una estructura pide array de arrays', async () => {
      const { service, create, findOne } = crearService({ PORTADAS_AJUSTE_ESPERA_MS: '0' });
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      const slot = {
        ...SLOT_SINTETICO,
        presupuestos: { titulo: [40, 50] as [number, number] },
        estructuras: { cuerpo: { cantidad: 2, chars: [100, 120] as [number, number] } },
      };
      // Primera respuesta fuera de presupuesto para forzar la ronda de corrección.
      create.mockResolvedValue(respuestaOpenAi({ titulo: 'corto', cuerpo: ['x', 'y'] }));

      await service.ajustar(NOTA_SINTETICA, 'radar-illimani', slot as any);

      const correccion = esquemaDe(create, 1).json_schema.schema.properties;
      expect(correccion.titulo).toEqual({ type: 'array', items: { type: 'string' } });
      expect(correccion.cuerpo).toEqual({
        type: 'array',
        items: { type: 'array', items: { type: 'string' } },
      });
    });
  });

  describe('párrafos repetidos dentro de un bloque', () => {
    // Impreso el 2026-08-11 en Altura Digital: las dos columnas de una nota
    // arrancaban idénticas y solo cambiaban un verbo al final. El largo de
    // cada una era correcto, así que ningún control de presupuesto lo veía.
    it('pide corrección cuando dos ítems arrancan igual', async () => {
      const { service, create, findOne } = crearService({ PORTADAS_AJUSTE_ESPERA_MS: '0' });
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      const base = 'Los comerciantes piden estabilidad en la oferta y precios justos para evitar que la situación se repita, además de mejorar las condiciones de producción';
      const slot = {
        ...SLOT_SINTETICO,
        presupuestos: { titulo: [10, 60] as [number, number] },
        estructuras: { cuerpo: { cantidad: 2, chars: [140, 200] as [number, number] } },
      };
      create
        .mockResolvedValueOnce(
          respuestaOpenAi({ titulo: 'Un titular correcto', cuerpo: [`${base} y asegurar el acceso.`, `${base} y garantizar el acceso.`] }),
        )
        // La corrección devuelve, por campo, un ARRAY de versiones; y para un
        // campo que es una lista de N textos, cada versión es una lista de N.
        .mockResolvedValue(
          respuestaOpenAi({
            cuerpo: Array.from({ length: 6 }, () => [
              `${base} y asegurar el acceso.`,
              'La Alcaldía anunció controles en los mercados de la zona sur durante toda la semana próxima y prometió sanciones a quienes especulen con los precios.',
            ]),
          }),
        );

      const resultado = await service.ajustar(NOTA_SINTETICA, 'radar-illimani', slot as any);

      // Hubo al menos una ronda de corrección: la primera respuesta no pasó.
      expect(create.mock.calls.length).toBeGreaterThan(1);
      const [a, b] = resultado.cuerpo as string[];
      expect(a.slice(0, 40)).not.toBe(b.slice(0, 40));
    });
  });

  describe('fallback por falla de OpenAI', () => {
    it('no deja el titular terminando en preposición', async () => {
      const { service, create, findOne } = crearService({ PORTADAS_AJUSTE_ESPERA_MS: '0' });
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create.mockRejectedValue(new Error('Connect Timeout Error'));

      const nota: NotaParaAjustar = {
        ...NOTA_SINTETICA,
        titulo: 'Detienen a la exdirectora jurídica de YPFB en el marco del caso de corrupción de',
      };
      const slot = { ...SLOT_SINTETICO, presupuestos: { titulo: [40, 78] as [number, number] } };

      const resultado = await service.ajustar(nota, 'radar-illimani', slot);

      const ultima = resultado.titulo.trim().split(/\s+/).pop()!.toLowerCase();
      expect(['de', 'del', 'en', 'la', 'el', 'por', 'con', 'al', 'que']).not.toContain(ultima);
    });

    it('tampoco deja colgando los ítems de un array', async () => {
      const { service, create, findOne } = crearService({ PORTADAS_AJUSTE_ESPERA_MS: '0' });
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create.mockRejectedValue(new Error('Connect Timeout Error'));

      const nota: NotaParaAjustar = {
        ...NOTA_SINTETICA,
        cuerpo: 'El municipio de Colcapirhua anuncia obras con apoyo de la gobernación de Cochabamba y de',
      };
      const slot = {
        ...SLOT_SINTETICO,
        presupuestos: { titulo: [10, 60] as [number, number] },
        estructuras: { cuerpo: { cantidad: 2, chars: [10, 40] as [number, number] } },
      };

      const resultado = await service.ajustar(nota, 'radar-illimani', slot as any);

      for (const item of resultado.cuerpo as string[]) {
        if (!item) continue;
        const ultima = item.trim().split(/\s+/).pop()!.toLowerCase();
        expect(['de', 'del', 'en', 'la', 'el', 'por', 'con', 'y']).not.toContain(ultima);
      }
    });
  });

  describe('fallback determinista con presupuestos reales', () => {
    it('respeta los rangos ±10% del slot 1 de radar-illimani (registry real)', async () => {
      const registry = new TemplateRegistry();
      const { meta } = registry.resolver('radar-illimani');
      const slot1 = meta.slots.find((slot) => slot.posicion === 1);
      expect(slot1).toBeDefined();

      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create.mockRejectedValue(new Error('forzar fallback'));

      const tituloLargo =
        Array.from({ length: 30 }, (_, i) => `dato${i}`).join(' ') +
        ' información adicional para asegurar que el titular exceda el presupuesto disponible';
      const cuerpoLargo = Array.from(
        { length: 30 },
        (_, i) => `Esta es la oración número ${i} del cuerpo de la nota, con texto de relleno realista para la prueba.`,
      ).join(' ');
      const extractoAjustado =
        'Esta es la primera oración breve del resumen de la nota de prueba real. ' +
        'Esta es la segunda oración que agrega contexto adicional relevante. ' +
        'Esta es la tercera oración que cierra el resumen de forma clara.';

      const nota: NotaParaAjustar = {
        id: new Types.ObjectId().toString(),
        titulo: tituloLargo,
        cuerpo: cuerpoLargo,
        extracto: extractoAjustado,
      };

      const resultado = await service.ajustar(nota, 'radar-illimani', slot1 as SlotTemplate);

      const [minTitulo, maxTitulo] = slot1!.presupuestos.titulo;
      const [minResumen, maxResumen] = slot1!.presupuestos.resumen;
      const [minDesglose, maxDesglose] = slot1!.presupuestos.desglose;

      expect(dentroDeRango(resultado.titulo.length, minTitulo, maxTitulo)).toBe(true);
      expect(dentroDeRango((resultado.resumen as string).length, minResumen, maxResumen)).toBe(true);
      expect(dentroDeRango((resultado.desglose as string).length, minDesglose, maxDesglose)).toBe(true);
    });
  });

  describe('fallback de estructuras (arrays) con cuerpo corto', () => {
    it('deja vacíos los ítems sin oración propia en vez de repetir la última (sin decks duplicados)', async () => {
      const slotConDecks: SlotTemplate = {
        posicion: 1,
        zona: 'zona-decks',
        foto: false,
        presupuestos: {},
        estructuras: { decks: { cantidad: 3, chars: [10, 40] } },
      };
      const notaConUnaSolaOracion: NotaParaAjustar = {
        id: new Types.ObjectId().toString(),
        titulo: 'Un titular cualquiera para la prueba',
        cuerpo: 'Esta es la única oración disponible en todo el cuerpo de la nota.',
      };

      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create.mockRejectedValue(new Error('forzar fallback'));

      const resultado = await service.ajustar(notaConUnaSolaOracion, 'radar-illimani', slotConDecks);

      const decks = resultado.decks as string[];
      expect(decks).toHaveLength(3);
      expect(decks[0]).not.toBe('');
      expect(decks[1]).toBe('');
      expect(decks[2]).toBe('');
      // Ningún ítem repite el contenido de otro (no hay duplicado visual).
      expect(new Set(decks.filter(Boolean)).size).toBe(decks.filter(Boolean).length);
    });
  });

  describe('presupuesto_hash', () => {
    it('cambia si cambia el presupuesto del slot (mismo slug/zona)', async () => {
      const { service, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue({ textos: {} }) });

      await service.ajustar(NOTA_SINTETICA, 'radar-illimani', SLOT_SINTETICO);
      const primerFiltro = findOne.mock.calls[0][0];

      const slotRecalibrado: SlotTemplate = {
        ...SLOT_SINTETICO,
        presupuestos: { titulo: [10, 25] }, // solo cambia el max
      };
      await service.ajustar(NOTA_SINTETICA, 'radar-illimani', slotRecalibrado);
      const segundoFiltro = findOne.mock.calls[1][0];

      expect(primerFiltro.presupuesto_hash).not.toBe(segundoFiltro.presupuesto_hash);
      expect(primerFiltro.nota_id).toEqual(segundoFiltro.nota_id);
      expect(primerFiltro.zona).toBe(segundoFiltro.zona);
    });

    it('es igual para el mismo slot llamado dos veces', async () => {
      const { service, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue({ textos: {} }) });

      await service.ajustar(NOTA_SINTETICA, 'radar-illimani', SLOT_SINTETICO);
      await service.ajustar(NOTA_SINTETICA, 'radar-illimani', { ...SLOT_SINTETICO });

      const [primerFiltro] = findOne.mock.calls[0];
      const [segundoFiltro] = findOne.mock.calls[1];
      expect(primerFiltro.presupuesto_hash).toBe(segundoFiltro.presupuesto_hash);
    });
  });

  describe('identidad editorial (Task 23, Capa 2)', () => {
    const EDITOR_IA = { identidad: 'Medio joven cochabambino', tono: 'irónico pero riguroso' };
    const SLOT_CON_CRITERIO = { ...SLOT_SINTETICO, criterio: 'el titular más llamativo del día' };

    it('el prompt incluye identidad, tono y el criterio del slot cuando están presentes', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create.mockResolvedValue(respuestaOpenAi({ titulo: 'Titular válido' }));

      await service.ajustar(NOTA_SINTETICA, 'radar-illimani', SLOT_CON_CRITERIO, EDITOR_IA);

      const prompt = create.mock.calls[0][0].messages[1].content as string;
      expect(prompt).toContain('Medio joven cochabambino');
      expect(prompt).toContain('irónico pero riguroso');
      expect(prompt).toContain('el titular más llamativo del día');
    });

    it('sin editorIa ni criterio el prompt no suma esas secciones (mismo prompt que antes de la task)', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create.mockResolvedValue(respuestaOpenAi({ titulo: 'Titular válido' }));

      await service.ajustar(NOTA_SINTETICA, 'radar-illimani', SLOT_SINTETICO);

      const prompt = create.mock.calls[0][0].messages[1].content as string;
      expect(prompt).not.toContain('IDENTIDAD DEL MEDIO');
      expect(prompt).not.toContain('CRITERIO EDITORIAL');
      expect(prompt.startsWith('NOTA ORIGINAL:')).toBe(true);
    });

    it('la identidad y el criterio entran al presupuesto_hash: cambiarlos invalida el cache', async () => {
      const { service, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue({ textos: {} }) });

      await service.ajustar(NOTA_SINTETICA, 'radar-illimani', SLOT_SINTETICO);
      await service.ajustar(NOTA_SINTETICA, 'radar-illimani', SLOT_SINTETICO, EDITOR_IA);
      await service.ajustar(NOTA_SINTETICA, 'radar-illimani', SLOT_CON_CRITERIO, EDITOR_IA);

      const hashes = findOne.mock.calls.map(([filtro]) => filtro.presupuesto_hash);
      expect(new Set(hashes).size).toBe(3);
    });
  });

  // El piso de aceptación es una fracción alta del MÁXIMO, no el `min` del
  // presupuesto. Un texto corto deja hueco blanco en una página impresa de
  // tamaño fijo — el bug real que motivó esto se vio con datos de producción
  // en Radar Illimani, Soy Paceño y Amazonía News, donde los campos de texto
  // largo quedaban a media caja.
  describe('textos que no llenan el espacio', () => {
    it('rechaza un texto que supera el min pero no llega al 90% del max, y reintenta', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      // 14 caracteres en [10,20]: por encima del min, por debajo del piso (18).
      create
        .mockResolvedValueOnce(respuestaOpenAi({ titulo: 'Titular corto' }))
        .mockResolvedValueOnce(respuestaOpenAi({ titulo: ['Titular corto', 'Un titular que llena'] }));

      const resultado = await service.ajustar(NOTA_SINTETICA, 'radar-illimani', SLOT_SINTETICO);

      expect(create).toHaveBeenCalledTimes(2);
      expect(resultado).toEqual({ titulo: 'Un titular que llena' });
      // El reintento debe decirle a OpenAI exactamente qué campo quedó corto.
      const segundoPrompt = JSON.stringify(create.mock.calls[1][0]);
      expect(segundoPrompt).toContain('titulo');
    });

    it('acepta un rango angosto donde el 90% del max cae por debajo del min', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      // [3,3]: floor(3*0.9)=2 < min, así que el piso real sigue siendo 3.
      const slotAngosto = { ...SLOT_SINTETICO, presupuestos: { titulo: [3, 3] as [number, number] } };
      create.mockResolvedValue(respuestaOpenAi({ titulo: '38%' }));

      const resultado = await service.ajustar(NOTA_SINTETICA, 'radar-illimani', slotAngosto);

      expect(create).toHaveBeenCalledTimes(1);
      expect(resultado).toEqual({ titulo: '38%' });
    });

    it('el fallback determinista también llena hasta cerca del máximo', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create.mockRejectedValue(new Error('OpenAI caído'));
      const slotLargo = { ...SLOT_SINTETICO, presupuestos: { desglose: [200, 400] as [number, number] } };
      const notaLarga = {
        ...NOTA_SINTETICA,
        cuerpo: Array.from({ length: 14 }, (_, i) => `Oración número ${i} del cuerpo de la nota.`).join(' '),
      };

      const resultado = await service.ajustar(notaLarga, 'radar-illimani', slotLargo);

      // Antes cortaba apenas superaba el min (200) y dejaba media caja vacía.
      const largo = (resultado as unknown as { desglose: string }).desglose.length;
      expect(largo).toBeGreaterThanOrEqual(360);
      expect(largo).toBeLessThanOrEqual(400);
    });
  });

  // Cuatro templates parten el titular en tramos consecutivos. Repetir el
  // mismo texto en dos tramos lo duplica en la página impresa — bug real
  // visto con datos de producción en Voces del Oriente y Pulso del Beni.
  describe('tramos de un titular partido', () => {
    const SLOT_TRAMOS = {
      ...SLOT_SINTETICO,
      presupuestos: { titulo_l1: [12, 18] as [number, number], titulo_l2: [12, 18] as [number, number] },
    };

    it('rechaza dos tramos con el mismo texto y reintenta', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create
        .mockResolvedValueOnce(
          respuestaOpenAi({ titulo_l1: 'Récord de soya y', titulo_l2: 'Récord de soya y' }),
        )
        .mockResolvedValueOnce(
          respuestaOpenAi({ titulo_l1: 'Récord de soya y', titulo_l2: 'puerto en fila ya' }),
        );

      const resultado = await service.ajustar(NOTA_SINTETICA, 'voces-del-oriente', SLOT_TRAMOS);

      expect(create).toHaveBeenCalledTimes(2);
      // Un tramo termina en "y" a propósito: sigue en el tramo siguiente, así
      // que la regla de "no cortar la frase" no aplica acá.
      expect(resultado).toEqual({ titulo_l1: 'Récord de soya y', titulo_l2: 'puerto en fila ya' });
      expect(JSON.stringify(create.mock.calls[1][0])).toContain('repite el texto');
    });

    it('ignora diferencias de mayúsculas y espacios al comparar tramos', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create.mockResolvedValue(
        respuestaOpenAi({ titulo_l1: 'Récord de soya y', titulo_l2: '  RÉCORD DE SOYA Y ' }),
      );

      await service.ajustar(NOTA_SINTETICA, 'voces-del-oriente', SLOT_TRAMOS);

      // Nunca acepta el duplicado: agota las rondas de corrección.
      expect(create).toHaveBeenCalledTimes(4);
    });

    it('no aplica la regla a un slot con un solo tramo', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      const unTramo = { ...SLOT_SINTETICO, presupuestos: { titulo_l1: [12, 18] as [number, number] } };
      create.mockResolvedValue(respuestaOpenAi({ titulo_l1: 'Un titular corto' }));

      await service.ajustar(NOTA_SINTETICA, 'voces-del-oriente', unTramo);

      expect(create).toHaveBeenCalledTimes(1);
    });
  });
  // Reportado por el equipo de difusión el 2026-08-29: portadas con texto
  // cortado y frases incompletas. Medido en producción, ~60-70 campos por
  // edición llegan por encima del máximo después de las 3 rondas y los recorta
  // el código. Estos tres casos son los agujeros por los que se colaban.
  describe('lo que sobra del máximo después de corregir', () => {
    // Los tres párrafos que devuelve la generación, todos pasados de largo.
    const ORIG_0 =
      'El municipio confirmó que la avenida central quedará habilitada recién el próximo lunes por la mañana, según el cronograma oficial.';
    const ORIG_1 =
      'Los vecinos del barrio norte reclamaron por la falta de agua potable durante toda la semana pasada, sin respuesta municipal.';
    const ORIG_2 =
      'La empresa contratista aseguró que el retraso responde a las lluvias y no a un problema de financiamiento del proyecto.';
    // Versiones que sí entran en [54,60] y cierran solas.
    const VAR_A = 'El municipio habilitará la avenida central recién el lunes';
    const VAR_B = 'Los vecinos del norte reclamaron por falta de agua potable';

    const SLOT_PARRAFOS: SlotTemplate = {
      ...SLOT_SINTETICO,
      presupuestos: {},
      estructuras: { cuerpo: { cantidad: 3, chars: [50, 60] } },
    };

    function conCorreccionDeParrafos(listas: unknown[]) {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create
        .mockResolvedValueOnce(respuestaOpenAi({ cuerpo: [ORIG_0, ORIG_1, ORIG_2] }))
        .mockResolvedValue(respuestaOpenAi({ cuerpo: listas }));
      return service.ajustar(NOTA_SINTETICA, 'altura-digital', SLOT_PARRAFOS);
    }

    // El modelo devuelve listas de 2 elementos para un bloque de 3: el tercero
    // se queda sin versiones. Antes eso descartaba la corrección ENTERA y los
    // tres párrafos volvían a su texto original pasado de largo, así que los
    // tres salían recortados a mitad de frase por un solo elemento faltante.
    it('un elemento sin versiones no descarta los otros dos', async () => {
      const listas = Array.from({ length: 6 }, () => [VAR_A, VAR_B]);

      const resultado = await conCorreccionDeParrafos(listas);

      expect((resultado.cuerpo as string[])[0]).toBe(VAR_A);
      expect((resultado.cuerpo as string[])[1]).toBe(VAR_B);
      // El tercero no tenía versión: conserva el suyo, recortado a la caja.
      expect((resultado.cuerpo as string[])[2].length).toBeLessThanOrEqual(60);
    });

    // Los elegidos se acumulaban con push(), así que un hueco en el elemento 0
    // corría al 1 a la posición 0 y al 2 a la 1: cada párrafo terminaba en el
    // espacio del anterior.
    it('cada versión elegida se queda en el índice de su propio elemento', async () => {
      const listas = Array.from({ length: 6 }, () => [null, VAR_B, VAR_A]);

      const resultado = await conCorreccionDeParrafos(listas);

      expect((resultado.cuerpo as string[])[1]).toBe(VAR_B);
      expect((resultado.cuerpo as string[])[2]).toBe(VAR_A);
    });

    // Si ninguna versión entra en la caja se devolvía null y el campo quedaba
    // con el texto ORIGINAL, que es el más largo de todos: la composición final
    // le cortaba todavía más. La versión más corta deja menos que recortar.
    it('si ninguna versión entra, se queda con la más corta y no con el original', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      const slot: SlotTemplate = { ...SLOT_SINTETICO, presupuestos: { titulo: [40, 55] } };
      const MAS_CORTA = 'Paz asegura que la situación del país mejorará pronto en todo el territorio';
      expect(MAS_CORTA.length).toBeGreaterThan(55);
      create
        .mockResolvedValueOnce(respuestaOpenAi({ titulo: ORIG_0 }))
        .mockResolvedValue(respuestaOpenAi({ titulo: [ORIG_1, MAS_CORTA, ORIG_2] }));

      const resultado = await service.ajustar(NOTA_SINTETICA, 'pulso-orureno', slot);

      expect(resultado.titulo).toBe('Paz asegura que la situación del país mejorará pronto');
      expect(resultado.titulo.length).toBeLessThanOrEqual(55);
    });

    // El corte por palabra es lo que imprime "…retenida en Chile y no se
    // hallaron" (visto en producción el 2026-08-27). Si dentro de la caja hay
    // una pausa —coma, punto y coma, dos puntos— cerrar ahí da un tramo que se
    // lee entero.
    it('cierra en la pausa anterior en vez de cortar a mitad de cláusula', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      const slot: SlotTemplate = { ...SLOT_SINTETICO, presupuestos: { desc: [90, 115] } };
      const texto =
        'El fiscal lo confirmó. La audiencia continuará el próximo lunes en la sala tercera del tribunal, según informaron fuentes cercanas al caso.';
      create.mockResolvedValue(respuestaOpenAi({ desc: texto }));

      const resultado = await service.ajustar(NOTA_SINTETICA, 'radar-illimani', slot);

      expect(resultado.desc).toBe(
        'El fiscal lo confirmó. La audiencia continuará el próximo lunes en la sala tercera del tribunal',
      );
      expect(resultado.desc).not.toContain('según informaron');
    });
  });
  // Encontrado midiendo la edición del 2026-08-30: la IA copia literal el
  // placeholder de sus propias instrucciones y sale impreso en la portada.
  // 125 casos en 30 días, ~4-5 por edición, en 6 templates cuya `regla` dice
  // «cerrá con '/ FOTO: <fuente>'».
  describe('placeholders de las instrucciones que se imprimen', () => {
    const SLOT_PIE: SlotTemplate = {
      ...SLOT_SINTETICO,
      presupuestos: { pie: [85, 105] },
    };

    it('un campo con <fuente> dispara corrección en vez de darse por bueno', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      // Largo VALIDO a proposito (97, dentro de [94,105]): el unico defecto es el
      // placeholder, asi que si el test pasa es por eso y no por el tamaño.
      const conPlaceholder =
        'Vecinos bloquearon la avenida central durante toda la jornada del martes pasado. / FOTO: <fuente>';
      const buena =
        'Vecinos bloquearon la avenida central durante toda la jornada del martes pasado. / FOTO: El Deber';
      expect(buena.length).toBeGreaterThanOrEqual(Math.floor(105 * 0.9));
      // La segunda respuesta es un objeto plano, no variantes: un placeholder no
      // es un problema de LARGO, asi que `pedirCorreccion` no arma
      // instrucciones por campo y vuelve a pedir el slot entero con el feedback.
      create
        .mockResolvedValueOnce(respuestaOpenAi({ pie: conPlaceholder }))
        .mockResolvedValue(respuestaOpenAi({ pie: buena }));

      const resultado = await service.ajustar(NOTA_SINTETICA, 'altura-digital', SLOT_PIE);

      expect(create.mock.calls.length).toBeGreaterThan(1);
      expect(resultado.pie).toBe(buena);
    });

    // Si la IA insiste, el crédito se cae entero: "/ FOTO:" sin fuente es tan
    // malo impreso como el placeholder.
    it('si insiste, se borra el tramo del crédito y el placeholder nunca sale', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      create.mockResolvedValue(
        respuestaOpenAi({
          pie: 'Vecinos bloquearon la avenida central durante toda la jornada del martes pasado. / FOTO: <fuente>',
        }),
      );

      const resultado = await service.ajustar(NOTA_SINTETICA, 'altura-digital', SLOT_PIE);

      expect(resultado.pie).not.toContain('<fuente>');
      expect(resultado.pie).not.toContain('FOTO');
      expect(resultado.pie).toContain('Vecinos bloquearon');
    });

    // `voces-de-moxos` y `voces-del-oriente` piden <b>/<em>/<mark> en su regla y
    // son los únicos que imprimen esos campos sin escapar ({{{ }}}): ahí el HTML
    // es intencional y no se toca.
    it('las etiquetas de énfasis pedidas por el template pasan intactas', async () => {
      const { service, create, findOne } = crearService();
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
      const conMarca =
        'El <mark>bloqueo</mark> de la avenida central ya cumplió su tercera jornada consecutiva en la ciudad.';
      create.mockResolvedValue(respuestaOpenAi({ pie: conMarca }));

      const resultado = await service.ajustar(NOTA_SINTETICA, 'voces-del-oriente', SLOT_PIE);

      expect(resultado.pie).toBe(conMarca);
      expect(create).toHaveBeenCalledTimes(1);
    });
  });
});
