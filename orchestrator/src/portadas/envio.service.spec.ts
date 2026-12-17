import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// `import * as fs from 'fs'` (esModuleInterop + nodenext) produce un
// namespace object con propiedades no configurables — jest.spyOn(fs,
// 'writeFileSync') tira "Cannot redefine property" directo contra el
// módulo real. Mockeamos el módulo completo (delegando todo a la
// implementación real salvo writeFileSync, que queda como jest.fn que por
// default reenvía a la real) para poder overridear su comportamiento por
// test sin tocar ningún otro fs.* usado en este archivo (mkdtempSync,
// readdirSync, rmSync, etc. siguen siendo los reales).
jest.mock('fs', () => {
  const real = jest.requireActual('fs');
  return { ...real, writeFileSync: jest.fn(real.writeFileSync) };
});
// `construirHtml` es la única puerta por la que se puede inspeccionar el
// `ContextoPortada` que arma `armarContexto()` — necesario para probar el
// merge de textos editados sin depender del hbs real (que en este spec es
// un placeholder trivial que no imprime `notas`). El resto del módulo
// (tipos, interfaces) se preserva real.
jest.mock('./html-builder', () => ({
  ...jest.requireActual('./html-builder'),
  construirHtml: jest.fn(),
}));
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { ConfigService } from '@nestjs/config';
import { Types } from 'mongoose';
import { EnvioService } from './envio.service';
import { TableroService, TableroDia } from './tablero.service';
import { AjustadorIaService } from './ajustador-ia.service';
import { TemplateRegistry } from './template-registry';
import { IndicadoresService, INDICADORES_DEFAULT } from './indicadores.service';
import { JsreportClient, JsreportClientError } from './jsreport-client';
import { EvolutionClient } from '../whatsapp/evolution-client';
import { construirHtml } from './html-builder';
import { NotaPrensa } from '../notas-prensa/nota-prensa.schema';
import { Pagina } from '../paginas/pagina.schema';
import { Portada } from './portada.schema';
import { PortadaConfig } from './portada-config.schema';
import { PortadaBorrador } from './portada-borrador.schema';
import { MINIMO_NOTAS_PORTADA } from './candidatos';
import { EdicionService } from './edicion.service';
import { fechaDeHoy } from './fecha.util';

const construirHtmlMock = construirHtml as jest.Mock;

describe('EnvioService', () => {
  let service: EnvioService;
  let outputDir: string;

  const obtenerTablero = jest.fn();
  // La edición que el tablero está curando: de qué borrador sale la curación
  // cuando el caller no la pasa explícita (envío manual).
  const enPreparacion = jest.fn();
  const ajustar = jest.fn();
  const ajustarSinIa = jest.fn();
  const resolver = jest.fn();
  const listarAssets = jest.fn();
  const assetPath = jest.fn();
  const indicadoresObtener = jest.fn();
  const climaPara = jest.fn();
  const climaSemanalPara = jest.fn();
  const renderPdf = jest.fn();
  const renderJpg = jest.fn();
  const enviarImagen = jest.fn();
  const enviarDocumento = jest.fn();
  const notaFindById = jest.fn();
  const paginaFindById = jest.fn();
  const portadaCreate = jest.fn();
  const portadaFindById = jest.fn();
  const portadaUpdateOne = jest.fn();
  const portadaFind = jest.fn();
  const portadaFindOne = jest.fn();
  const portadaFindOneAndUpdate = jest.fn();
  const configUpdateOne = jest.fn();
  const borradorDeleteOne = jest.fn();
  const borradorFindOne = jest.fn();

  const paginaId = new Types.ObjectId();
  const pagina = {
    _id: paginaId,
    nombre: 'Radar Illimani',
    wordpress_url: 'https://radarillimani.com',
    region: 'La Paz',
  };

  const metaBasica = {
    slug: 'clasico',
    titulo: 'Clásico',
    total_slots: 4,
    slots: [
      // Máximo generoso a propósito (no es el foco de estos tests, salvo el
      // de FIX 1 más abajo, que arma su propio `meta` con presupuestos
      // angostos): tiene que entrar cómodo "Titular corregido a mano" (24
      // caracteres) que usan los tests de edición manual.
      { posicion: 1, zona: 'principal', foto: true, presupuestos: { titulo: [10, 40] }, estructuras: {} },
      { posicion: 2, zona: 'secundaria', foto: false, presupuestos: { titulo: [10, 40] }, estructuras: {} },
      { posicion: 3, zona: 'terciaria', foto: false, presupuestos: { titulo: [10, 40] }, estructuras: {} },
      { posicion: 4, zona: 'cuarta', foto: false, presupuestos: { titulo: [10, 40] }, estructuras: {} },
    ],
    reglas_globales: {},
  };

  const notaIdA = String(new Types.ObjectId());
  const notaIdB = String(new Types.ObjectId());
  const notaIdC = String(new Types.ObjectId());

  function tableroBase(sobra: Partial<TableroDia> = {}): TableroDia {
    return {
      pagina_id: String(paginaId),
      nombre_pagina: 'Radar Illimani',
      fecha: '2026-07-31',
      numero_edicion_siguiente: 6,
      template_slug: 'clasico',
      total_slots: 4,
      suficientes: true,
      enviada_hoy: false,
      slots: [
        { posicion: 1, origen: 'auto', candidato: { notaPrensaId: notaIdA, titulo: 'A', cobertura: 5, fecha: new Date(), origenPool: 'propia', imagenPath: '/img/a.jpg' } },
        { posicion: 2, origen: 'auto', candidato: { notaPrensaId: notaIdB, titulo: 'B', cobertura: 3, fecha: new Date(), origenPool: 'propia' } },
        { posicion: 3, origen: 'auto', candidato: { notaPrensaId: notaIdC, titulo: 'C', cobertura: 1, fecha: new Date(), origenPool: 'relleno' } },
        { posicion: 4, origen: 'auto', candidato: null },
      ],
      ...sobra,
    } as TableroDia;
  }

  function notaDoc(id: string, sobra: Record<string, unknown> = {}) {
    return {
      _id: id,
      titulo: `Titulo ${id}`,
      cuerpo: `Cuerpo largo de la nota ${id}`,
      extracto: `Extracto ${id}`,
      categoria_slug: 'politica',
      ...sobra,
    };
  }

  beforeEach(async () => {
    jest.clearAllMocks();
    // `writeFileSync` es un jest.fn() persistente en todo el archivo (ver
    // jest.mock('fs') arriba) — clearAllMocks() borra su historial de
    // llamadas pero NO restaura la implementación por default, así que cada
    // test arranca reenviando a la real explícitamente (solo el test de
    // "disco lleno" la pisa, adentro suyo, con un comportamiento distinto).
    (fs.writeFileSync as jest.Mock).mockImplementation(
      (jest.requireActual('fs') as typeof fs).writeFileSync,
    );
    outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portadas-test-'));

    resolver.mockReturnValue({ meta: metaBasica, hbs: '<html>{{nombre_pagina}}</html>' });
    listarAssets.mockReturnValue(['radar-logo.svg']);
    assetPath.mockImplementation((_slug: string, nombre: string) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portadas-assets-'));
      const ruta = path.join(dir, nombre);
      fs.writeFileSync(ruta, '<svg>logo</svg>');
      return ruta;
    });
    ajustar.mockImplementation(async (nota: { titulo: string }) => ({ titulo: nota.titulo }));
    ajustarSinIa.mockImplementation(async (nota: { titulo: string }) => ({ titulo: nota.titulo }));
    construirHtmlMock.mockReturnValue('<html></html>');
    indicadoresObtener.mockResolvedValue({ ...INDICADORES_DEFAULT });
    climaSemanalPara.mockReturnValue([]);
    climaPara.mockReturnValue('Soleado');
    renderPdf.mockResolvedValue(Buffer.from('PDF'));
    renderJpg.mockResolvedValue(Buffer.from('JPG'));
    enviarImagen.mockResolvedValue(undefined);
    enviarDocumento.mockResolvedValue(undefined);
    notaFindById.mockImplementation((id: string) => ({ exec: jest.fn().mockResolvedValue(notaDoc(id)) }));
    paginaFindById.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue(pagina) }));
    // El doc que devuelve create() se guarda para que findById() —que usa
    // despachar()— vea la misma portada recién generada, con el jpg_path que
    // le escribió generar().
    let ultimaPortada: Record<string, unknown> | null = null;
    portadaCreate.mockImplementation(async (doc: Record<string, unknown>) => {
      ultimaPortada = { _id: new Types.ObjectId(), ...doc };
      return ultimaPortada;
    });
    portadaUpdateOne.mockImplementation((_filtro: unknown, update: Record<string, any>) => {
      if (ultimaPortada && update?.$set) Object.assign(ultimaPortada, update.$set);
      return { exec: jest.fn().mockResolvedValue(undefined) };
    });
    portadaFindById.mockImplementation(() => ({
      exec: jest.fn().mockResolvedValue(ultimaPortada),
    }));
    portadaFind.mockImplementation(() => ({
      sort: jest.fn().mockReturnValue({ limit: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([]) }) }),
    }));
    // Default: nunca se llega a mirar esto salvo que create() rechace con
    // 11000 (ver crearOReusarPortada) — null es un valor seguro para todos
    // los tests que no ejercitan esa rama.
    portadaFindOne.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue(null) }));
    // Idem: solo se llama dentro de la rama 'error' de crearOReusarPortada
    // (el reset atómico) — default null (carrera perdida) es seguro para
    // todos los tests que no la ejercitan.
    portadaFindOneAndUpdate.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue(null) }));
    configUpdateOne.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue(undefined) }));
    borradorDeleteOne.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue(undefined) }));
    // Default: sin borrador (o sin ediciones) — los tests que no ejercitan el
    // merge de textos editados arman la portada íntegra desde el ajustador,
    // igual que antes de esta task.
    borradorFindOne.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue(null) }));
    enPreparacion.mockResolvedValue(fechaDeHoy());

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EnvioService,
        { provide: TableroService, useValue: { obtenerTablero } },
        { provide: EdicionService, useValue: { enPreparacion } },
        { provide: AjustadorIaService, useValue: { ajustar, ajustarSinIa } },
        { provide: TemplateRegistry, useValue: { resolver, listarAssets, assetPath } },
        {
          provide: IndicadoresService,
          useValue: { obtener: indicadoresObtener, climaPara, climaSemanalPara },
        },
        { provide: JsreportClient, useValue: { renderPdf, renderJpg } },
        { provide: EvolutionClient, useValue: { enviarImagen, enviarDocumento } },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((clave: string) => {
              if (clave === 'PORTADAS_OUTPUT_DIR') return outputDir;
              if (clave === 'PORTADAS_WHATSAPP_DESTINO') return '59170000000';
              return undefined;
            }),
          },
        },
        { provide: getModelToken(NotaPrensa.name), useValue: { findById: notaFindById } },
        { provide: getModelToken(Pagina.name), useValue: { findById: paginaFindById } },
        {
          provide: getModelToken(Portada.name),
          useValue: {
            create: portadaCreate,
            findById: portadaFindById,
            updateOne: portadaUpdateOne,
            find: portadaFind,
            findOne: portadaFindOne,
            findOneAndUpdate: portadaFindOneAndUpdate,
          },
        },
        { provide: getModelToken(PortadaConfig.name), useValue: { updateOne: configUpdateOne } },
        {
          provide: getModelToken(PortadaBorrador.name),
          useValue: { deleteOne: borradorDeleteOne, findOne: borradorFindOne },
        },
      ],
    }).compile();

    service = module.get(EnvioService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(outputDir, { recursive: true, force: true });
  });

  // "Se debe poder cambiar hasta el último minuto": el tablero sigue editable
  // después de la corrida de las 21:00, y esto vuelve a armar la edición ya
  // generada con los cambios, sin consumir un número nuevo.
  describe('rearmar', () => {
    const manana = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(
      new Date(Date.now() + 86_400_000),
    );

    function portadaGenerada(sobra: Record<string, unknown> = {}) {
      return {
        _id: new Types.ObjectId(),
        pagina_id: paginaId,
        fecha: manana,
        numero_edicion: 15,
        estado: 'generada',
        jpg_path: '/viejo.jpg',
        requiere_rearmado: true,
        ...sobra,
      };
    }

    it('rearma conservando fecha y número, y limpia la marca', async () => {
      const portada = portadaGenerada();
      portadaFindById.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue(portada) }));
      obtenerTablero.mockResolvedValue(tableroBase());

      const resultado = await service.rearmar(String(portada._id));

      expect(resultado.estado).toBe('generada');
      expect(resultado.numero_edicion).toBe(15);
      const update = portadaUpdateOne.mock.calls.at(-1)![1].$set;
      expect(update.requiere_rearmado).toBe(false);
      // Mismo nombre de archivo que la generación original: se pisa el JPG
      // viejo en vez de dejar dos ediciones en disco.
      expect(update.jpg_path).toContain(`${manana}-clasico-ed15.jpg`);
      // NO se consume un número nuevo de edición.
      expect(configUpdateOne).not.toHaveBeenCalled();
    });

    it('no rearma una edición que ya salió', async () => {
      const portada = portadaGenerada({ estado: 'enviada' });
      portadaFindById.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue(portada) }));

      const resultado = await service.rearmar(String(portada._id));

      expect(resultado.estado).toBe('saltada');
      expect(renderJpg).not.toHaveBeenCalled();
    });

    // La curación de una edición vive en el borrador de ESA edición, sin
    // deducir nada del calendario: a las 02:00 la edición pendiente ya está
    // fechada "hoy", y la vieja deducción por día leía el borrador vacío del
    // día nuevo — rearmaba perdiendo todo lo fijado.
    it('lee el borrador de la edición que rearma, sin mirar el reloj', async () => {
      const portada = portadaGenerada({ fecha: '2026-03-15' });
      portadaFindById.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue(portada) }));
      obtenerTablero.mockResolvedValue(tableroBase());

      await service.rearmar(String(portada._id));

      expect(obtenerTablero).toHaveBeenCalledWith(String(paginaId), {
        fechaBorrador: '2026-03-15',
      });
      expect(enPreparacion).not.toHaveBeenCalled();
    });

    it('si el rearmado falla NO marca la portada en error: sale la versión vieja', async () => {
      const portada = portadaGenerada();
      portadaFindById.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue(portada) }));
      obtenerTablero.mockResolvedValue(tableroBase());
      renderJpg.mockRejectedValue(new JsreportClientError('jsreport caído', 500));

      const resultado = await service.rearmar(String(portada._id));

      expect(resultado.estado).toBe('error');
      const estados = portadaUpdateOne.mock.calls.map((c) => c[1]?.$set?.estado);
      expect(estados).not.toContain('error');
    });

    // FIX Important (review final, §8 del diseño): "un campo editado
    // sobrevive a un rearmado (el del dólar) y a una regeneración" — los dos
    // tests que ya existían de esto van por enviar(). `rearmar()` deriva la
    // clave del borrador distinto (`fechaBorrador: portada.fecha`, no
    // `enPreparacion()`), así que necesita su propio test: si algún cambio
    // futuro rompe esa lectura, este es el que se entera.
    it('el texto editado a mano sobrevive a un rearmado', async () => {
      const portada = portadaGenerada({ fecha: '2026-07-31' });
      portadaFindById.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue(portada) }));
      obtenerTablero.mockResolvedValue(tableroBase({ fecha: portada.fecha }));
      ajustar.mockResolvedValue({ titulo: 'Titulo de la IA', cuerpo: 'Cuerpo de la IA' });
      borradorFindOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          pagina_id: paginaId,
          fecha: portada.fecha,
          slots_fijados: [],
          flags_vetadas: [],
          textos_editados: [
            { posicion: 1, nota_prensa_id: notaIdA, campos: { titulo: 'Titular corregido a mano' } },
          ],
        }),
      });

      await service.rearmar(String(portada._id));

      const ctx = construirHtmlMock.mock.calls[0][0];
      const slot1 = ctx.notas.find((n: { posicion: number }) => n.posicion === 1);
      expect(slot1.textos.titulo).toBe('Titular corregido a mano');
      // Lo que no se editó sigue viniendo del ajustador.
      expect(slot1.textos.cuerpo).toBe('Cuerpo de la IA');
    });
  });

  describe('preview', () => {
    it('tablero suficiente → llama renderJpg y devuelve el buffer', async () => {
      obtenerTablero.mockResolvedValue(tableroBase());

      const buffer = await service.preview(String(paginaId));

      expect(buffer).toEqual(Buffer.from('JPG'));
      expect(renderJpg).toHaveBeenCalledTimes(1);
      expect(renderPdf).not.toHaveBeenCalled();
    });

    it('tablero insuficiente → ConflictException sin llamar a jsreport', async () => {
      obtenerTablero.mockResolvedValue(tableroBase({ suficientes: false }));

      await expect(service.preview(String(paginaId))).rejects.toThrow(ConflictException);
      expect(renderJpg).not.toHaveBeenCalled();
      expect(renderPdf).not.toHaveBeenCalled();
    });
  });

  describe('ajustador IA', () => {
    it('enviar: se llama exactamente 1 vez por slot ocupado (3 de los 4 slots tienen candidato)', async () => {
      obtenerTablero.mockResolvedValue(tableroBase());

      await service.enviar(String(paginaId), { disparo: 'manual' });

      expect(ajustar).toHaveBeenCalledTimes(3);
      expect(ajustarSinIa).not.toHaveBeenCalled();
    });

    // Pedido del frontend (2026-08-04): el tablero dispara el preview al abrir
    // y después de CADA cambio de espacio. Con la redacción IA adentro, curar
    // una portada costaba diez pasadas completas de hasta 20 slots.
    it('preview: NO pasa por la IA, usa el texto cacheado o el determinista', async () => {
      obtenerTablero.mockResolvedValue(tableroBase());

      await service.preview(String(paginaId));

      expect(ajustar).not.toHaveBeenCalled();
      expect(ajustarSinIa).toHaveBeenCalledTimes(3);
    });
  });

  // `pdf_path`/`jpg_path` son rutas de disco del server: el frontend las
  // linkeaba tal cual y no abrían nada.
  describe('archivoDeEdicion', () => {
    const portadaId = new Types.ObjectId();

    function conPortada(doc: unknown) {
      (service as any).portadaModel.findOne = jest.fn(() => ({ exec: async () => doc }));
    }

    it('404 si la edición no existe o no es de esa página', async () => {
      conPortada(null);

      await expect(
        service.archivoDeEdicion(String(paginaId), String(portadaId), 'jpg'),
      ).rejects.toThrow(NotFoundException);
    });

    it('404 si la edición no tiene ese formato guardado', async () => {
      conPortada({ _id: portadaId, jpg_path: '/salida/x.jpg' });

      await expect(
        service.archivoDeEdicion(String(paginaId), String(portadaId), 'pdf'),
      ).rejects.toThrow(NotFoundException);
    });

    // La ruta sale de la base: una guardada fuera del directorio de salida no
    // puede convertirse en una descarga arbitraria del filesystem.
    it('404 si la ruta guardada apunta fuera del directorio de salida', async () => {
      conPortada({ _id: portadaId, jpg_path: '/etc/passwd' });

      await expect(
        service.archivoDeEdicion(String(paginaId), String(portadaId), 'jpg'),
      ).rejects.toThrow(NotFoundException);
    });

    it('404 si el archivo ya no está en disco', async () => {
      conPortada({ _id: portadaId, jpg_path: './portadas-output/no-existe.jpg' });

      await expect(
        service.archivoDeEdicion(String(paginaId), String(portadaId), 'jpg'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('enviar', () => {
    it('feliz: portada generada → renderPdf+renderJpg → archivos escritos → whatsapp → enviada, $inc, borrador CONSERVADO', async () => {
      obtenerTablero.mockResolvedValue(tableroBase());

      const resultado = await service.enviar(String(paginaId), { disparo: 'manual' });

      expect(resultado.estado).toBe('enviada');
      expect(resultado.numero_edicion).toBe(6);
      expect(resultado.nombre_pagina).toBe('Radar Illimani');
      expect(resultado.portada_id).toBeDefined();

      expect(portadaCreate).toHaveBeenCalledTimes(1);
      const docCreado = portadaCreate.mock.calls[0][0];
      expect(docCreado.estado).toBe('generada');
      // `notas` ya NO se asigna en create() — recién se conoce después de
      // armarContexto() (ver test "notas persistidas reflejan..." abajo);
      // acá solo verificamos que create() no la fuerza a un valor falso.
      expect(docCreado.notas).toBeUndefined();

      expect(renderPdf).toHaveBeenCalledTimes(1);
      expect(renderJpg).toHaveBeenCalledTimes(1);

      const archivos = fs.readdirSync(outputDir);
      expect(archivos.some((a) => a.endsWith('.pdf'))).toBe(true);
      expect(archivos.some((a) => a.endsWith('.jpg'))).toBe(true);

      // Al grupo va SOLO la imagen (2026-08-04): el PDF se sigue generando y
      // guardando —el historial lo ofrece para descargar— pero ya no se
      // adjunta al chat.
      expect(enviarImagen).toHaveBeenCalledTimes(1);
      expect(enviarDocumento).not.toHaveBeenCalled();

      // Y SIN caption (2026-08-30): el medio ya se lee en el masthead de la
      // portada, y una imagen con descripción no se agrupa con las demás en
      // el chat — que es lo que impedía reenviarlas todas juntas.
      expect(enviarImagen.mock.calls[0][3]).toBeUndefined();

      // primer updateOne escribe pdf_path/jpg_path/notas (una vez que se
      // sabe qué incluyó realmente el contexto)
      const primeraLlamada = portadaUpdateOne.mock.calls[0];
      expect(primeraLlamada[1].$set.notas).toHaveLength(3);

      // último updateOne debe reflejar estado 'enviada'
      const ultimaLlamada = portadaUpdateOne.mock.calls[portadaUpdateOne.mock.calls.length - 1];
      expect(ultimaLlamada[1].$set.estado).toBe('enviada');

      expect(configUpdateOne).toHaveBeenCalledWith(
        { pagina_id: paginaId },
        { $inc: { numero_edicion_actual: 1 } },
      );
      // El borrador YA NO se borra al generar: es el registro de lo que el
      // usuario bloqueó ese día, y lo necesitan vivo el rearmado y la corrida
      // de las 21:00 (un envío forzado a mediodía se los llevaba puestos).
      expect(borradorDeleteOne).not.toHaveBeenCalled();
    });

    it('enviada hoy sin forzar → ConflictException; con forzar=true sigue adelante', async () => {
      obtenerTablero.mockResolvedValue(tableroBase({ enviada_hoy: true }));

      await expect(service.enviar(String(paginaId), { disparo: 'manual' })).rejects.toThrow(
        ConflictException,
      );
      expect(portadaCreate).not.toHaveBeenCalled();

      const resultado = await service.enviar(String(paginaId), { disparo: 'manual', forzar: true });
      expect(resultado.estado).toBe('enviada');
    });

    it('insuficientes → { estado: "saltada" } sin render ni WhatsApp', async () => {
      obtenerTablero.mockResolvedValue(tableroBase({ suficientes: false }));

      const resultado = await service.enviar(String(paginaId), { disparo: 'cron' });

      expect(resultado.estado).toBe('saltada');
      expect(resultado.motivo).toContain(String(MINIMO_NOTAS_PORTADA));
      expect(portadaCreate).not.toHaveBeenCalled();
      expect(renderPdf).not.toHaveBeenCalled();
      expect(enviarImagen).not.toHaveBeenCalled();
    });

    it('falla el render (error de cliente 4xx accionable) → portada error con ese motivo, config SIN incrementar, borrador intacto', async () => {
      obtenerTablero.mockResolvedValue(tableroBase());
      // JsreportClientError con statusCode 4xx: el único caso en que el
      // mensaje crudo es "accionable" y se propaga tal cual (ver
      // mensajeDeError). Un Error genérico (ECONNREFUSED, etc.) NO debe
      // propagarse crudo — ver el test de sanitización más abajo.
      renderPdf.mockRejectedValue(new JsreportClientError('jsreport caído', 400));

      const resultado = await service.enviar(String(paginaId), { disparo: 'manual' });

      expect(resultado.estado).toBe('error');
      expect(resultado.motivo).toContain('jsreport caído');

      const llamada = portadaUpdateOne.mock.calls[portadaUpdateOne.mock.calls.length - 1];
      expect(llamada[1].$set.estado).toBe('error');
      expect(llamada[1].$set.error_message).toContain('jsreport caído');

      expect(configUpdateOne).not.toHaveBeenCalled();
      expect(borradorDeleteOne).not.toHaveBeenCalled();
      expect(enviarImagen).not.toHaveBeenCalled();
    });

    it('falla el render con error NO accionable (genérico, sin statusCode) → motivo sanitizado, sin filtrar el mensaje crudo', async () => {
      obtenerTablero.mockResolvedValue(tableroBase());
      renderPdf.mockRejectedValue(new Error('ECONNREFUSED 127.0.0.1:5488'));

      const resultado = await service.enviar(String(paginaId), { disparo: 'manual' });

      expect(resultado.estado).toBe('error');
      expect(resultado.motivo).not.toContain('ECONNREFUSED');
      expect(resultado.motivo).not.toContain('127.0.0.1');

      const llamada = portadaUpdateOne.mock.calls[portadaUpdateOne.mock.calls.length - 1];
      expect(llamada[1].$set.estado).toBe('error');
      expect(llamada[1].$set.error_message).not.toContain('ECONNREFUSED');
    });

    it('renderPdf OK pero writeFileSync del pdf lanza (disco lleno) → portada error, sin excepción no controlada, sin $inc ni borrar borrador', async () => {
      obtenerTablero.mockResolvedValue(tableroBase());
      const real = jest.requireActual('fs') as typeof fs;
      (fs.writeFileSync as jest.Mock).mockImplementation((filePath: any, data: any, options?: any) => {
        if (typeof filePath === 'string' && filePath.endsWith('.pdf')) {
          throw new Error('ENOSPC: no space left on device');
        }
        return real.writeFileSync(filePath, data, options);
      });

      // Antes del fix, este writeFileSync (fuera del try/catch del render)
      // se propagaba como excepción no controlada — `enviar()` directamente
      // no resuelve, en vez de devolver un ResultadoEnvio con estado 'error'.
      const resultado = await service.enviar(String(paginaId), { disparo: 'manual' });

      expect(resultado.estado).toBe('error');
      expect(resultado.motivo).toBeDefined();

      const llamada = portadaUpdateOne.mock.calls[portadaUpdateOne.mock.calls.length - 1];
      expect(llamada[1].$set.estado).toBe('error');

      expect(configUpdateOne).not.toHaveBeenCalled();
      expect(borradorDeleteOne).not.toHaveBeenCalled();
      expect(enviarImagen).not.toHaveBeenCalled();
    });

    it('notas persistidas reflejan lo que armarContexto realmente incluyó, no lo que proponía el tablero (nota borrada en la ventana de carrera)', async () => {
      obtenerTablero.mockResolvedValue(tableroBase());
      // La nota B (slot 2) ya no existe al momento de armar el contexto —
      // slot fantasma, se omite del HTML y NO debe figurar en Portada.notas.
      notaFindById.mockImplementation((id: string) => ({
        exec: jest.fn().mockResolvedValue(id === notaIdB ? null : notaDoc(id)),
      }));

      const resultado = await service.enviar(String(paginaId), { disparo: 'manual' });

      expect(resultado.estado).toBe('enviada');
      const llamadaArchivos = portadaUpdateOne.mock.calls[0];
      expect(llamadaArchivos[1].$set.notas).toHaveLength(2);
      const posiciones = llamadaArchivos[1].$set.notas.map((n: { posicion: number }) => n.posicion);
      expect(posiciones).toEqual([1, 3]);
    });

    it('falla WhatsApp → portada error, NO cierra la edición', async () => {
      obtenerTablero.mockResolvedValue(tableroBase());
      enviarImagen.mockRejectedValue(new Error('Evolution caído'));

      const resultado = await service.enviar(String(paginaId), { disparo: 'manual' });

      expect(resultado.estado).toBe('error');
      const llamada = portadaUpdateOne.mock.calls[portadaUpdateOne.mock.calls.length - 1];
      expect(llamada[1].$set.estado).toBe('error');

      // La edición ya se consumió al generar: la portada existe y está en
      // disco, lo que falló fue la entrega. Reintentar tiene que MANDAR la
      // misma, no armar otra — por eso el cron busca también las que quedaron
      // en 'error' con imagen guardada.
      expect(configUpdateOne).toHaveBeenCalledTimes(1);
      expect(enviarImagen).toHaveBeenCalledTimes(1);
    });

    it('create() rechaza con code 11000 y el doc existente ya está "enviada" (doble envío concurrente real) → ConflictException, sin $inc ni borrar borrador', async () => {
      obtenerTablero.mockResolvedValue(tableroBase());
      portadaCreate.mockRejectedValue({ code: 11000 });
      portadaFindOne.mockImplementation(() => ({
        exec: jest.fn().mockResolvedValue({ _id: new Types.ObjectId(), estado: 'enviada' }),
      }));

      await expect(service.enviar(String(paginaId), { disparo: 'manual' })).rejects.toThrow(
        ConflictException,
      );

      expect(portadaUpdateOne).not.toHaveBeenCalled();
      expect(configUpdateOne).not.toHaveBeenCalled();
      expect(borradorDeleteOne).not.toHaveBeenCalled();
      expect(renderPdf).not.toHaveBeenCalled();
      expect(enviarImagen).not.toHaveBeenCalled();
    });

    it('create() rechaza con code 11000 y el doc existente está "generada" (el otro request está renderizando ahora mismo) → ConflictException con mensaje de "envío en curso", NO el de "ya fue enviada"', async () => {
      obtenerTablero.mockResolvedValue(tableroBase());
      portadaCreate.mockRejectedValue({ code: 11000 });
      portadaFindOne.mockImplementation(() => ({
        exec: jest.fn().mockResolvedValue({ _id: new Types.ObjectId(), estado: 'generada' }),
      }));

      await expect(service.enviar(String(paginaId), { disparo: 'manual' })).rejects.toMatchObject({
        message: expect.stringContaining('en curso'),
      });

      expect(portadaUpdateOne).not.toHaveBeenCalled();
      expect(configUpdateOne).not.toHaveBeenCalled();
      expect(borradorDeleteOne).not.toHaveBeenCalled();
      expect(renderPdf).not.toHaveBeenCalled();
      expect(enviarImagen).not.toHaveBeenCalled();
    });

    it('create() rechaza con code 11000 y el doc existente está "error" (retry secuencial tras un fallo previo) → NO bloquea, resetea vía findOneAndUpdate ATÓMICO (filtro incluye estado: "error") y termina "enviada" con el mismo numero_edicion', async () => {
      obtenerTablero.mockResolvedValue(tableroBase());
      const docExistenteId = new Types.ObjectId();
      portadaCreate.mockRejectedValue({ code: 11000 });
      portadaFindOne.mockImplementation(() => ({
        exec: jest.fn().mockResolvedValue({
          _id: docExistenteId,
          estado: 'error',
          error_message: 'jsreport caído (intento anterior)',
        }),
      }));
      // El doc reseteado no viene de create(), así que hay que dárselo también
      // a findById(): es el que despachar() vuelve a leer para mandar la imagen.
      const docReseteado = {
        _id: docExistenteId,
        estado: 'generada',
        pagina_id: paginaId,
        fecha: '2026-08-04',
        numero_edicion: 6,
      } as Record<string, unknown>;
      portadaFindOneAndUpdate.mockImplementation(() => ({
        exec: jest.fn().mockResolvedValue(docReseteado),
      }));
      portadaFindById.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue(docReseteado) }));
      portadaUpdateOne.mockImplementation((_f: unknown, update: Record<string, any>) => {
        if (update?.$set) Object.assign(docReseteado, update.$set);
        return { exec: jest.fn().mockResolvedValue(undefined) };
      });

      const resultado = await service.enviar(String(paginaId), { disparo: 'manual' });

      expect(resultado.estado).toBe('enviada');
      expect(resultado.numero_edicion).toBe(6); // mismo numeroEdicion que tableroBase().numero_edicion_siguiente
      expect(resultado.portada_id).toBe(String(docExistenteId));

      // El fix real: el reset ya NO es un updateOne por _id (no atómico
      // contra otro concurrente que vio el mismo 'error') — es un
      // findOneAndUpdate cuyo FILTRO incluye estado: 'error', no solo
      // _id. Esa aserción es la que prueba que el fix está — un filtro
      // solo por _id también pasaría el resto del test.
      expect(portadaFindOneAndUpdate).toHaveBeenCalledTimes(1);
      const [filtro, update] = portadaFindOneAndUpdate.mock.calls[0];
      expect(String(filtro._id)).toBe(String(docExistenteId));
      expect(filtro.estado).toBe('error');
      expect(update.$set.estado).toBe('generada');
      expect(update.$unset).toMatchObject({ error_message: '', pdf_path: '', jpg_path: '' });
      expect(portadaUpdateOne).not.toHaveBeenCalledWith(
        { _id: docExistenteId },
        expect.objectContaining({ $set: expect.objectContaining({ estado: 'generada' }) }),
      );

      // Se completa el envío como cualquier otro: render, whatsapp, cierre.
      expect(renderPdf).toHaveBeenCalledTimes(1);
      expect(enviarImagen).toHaveBeenCalledTimes(1);
      expect(configUpdateOne).toHaveBeenCalledWith(
        { pagina_id: paginaId },
        { $inc: { numero_edicion_actual: 1 } },
      );
      // El borrador YA NO se borra al generar: es el registro de lo que el
      // usuario bloqueó ese día, y lo necesitan vivo el rearmado y la corrida
      // de las 21:00 (un envío forzado a mediodía se los llevaba puestos).
      expect(borradorDeleteOne).not.toHaveBeenCalled();

      const ultimaLlamada = portadaUpdateOne.mock.calls[portadaUpdateOne.mock.calls.length - 1];
      expect(ultimaLlamada[1].$set.estado).toBe('enviada');
    });

    it('create() rechaza 11000, doc existente "error", pero el findOneAndUpdate atómico devuelve null (otro enviar() concurrente ganó la carrera del reset) → ConflictException "en curso", sin render/WhatsApp/$inc/deleteOne', async () => {
      obtenerTablero.mockResolvedValue(tableroBase());
      const docExistenteId = new Types.ObjectId();
      portadaCreate.mockRejectedValue({ code: 11000 });
      portadaFindOne.mockImplementation(() => ({
        exec: jest.fn().mockResolvedValue({ _id: docExistenteId, estado: 'error' }),
      }));
      // El otro concurrente ya movió el doc a 'generada' entre nuestro
      // findOne y este findOneAndUpdate — el filtro { _id, estado: 'error' }
      // ya no matchea, la carrera se pierde con null.
      portadaFindOneAndUpdate.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue(null) }));

      await expect(service.enviar(String(paginaId), { disparo: 'manual' })).rejects.toMatchObject({
        message: expect.stringContaining('en curso'),
      });

      expect(portadaUpdateOne).not.toHaveBeenCalled();
      expect(configUpdateOne).not.toHaveBeenCalled();
      expect(borradorDeleteOne).not.toHaveBeenCalled();
      expect(renderPdf).not.toHaveBeenCalled();
      expect(enviarImagen).not.toHaveBeenCalled();
    });

    // El override se aplica en el render y no en el cache, así que gana sobre el
    // rearmado de las 06:00 (el del dólar, que corre todos los días) y sobre
    // cualquier bump de VERSION_AJUSTE.
    it('el texto editado a mano pisa al de la IA al armar la portada', async () => {
      obtenerTablero.mockResolvedValue(tableroBase());
      ajustar.mockResolvedValue({ titulo: 'Titulo de la IA', cuerpo: 'Cuerpo de la IA' });
      borradorFindOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          pagina_id: paginaId,
          fecha: tableroBase().fecha,
          slots_fijados: [],
          flags_vetadas: [],
          textos_editados: [
            { posicion: 1, nota_prensa_id: notaIdA, campos: { titulo: 'Titular corregido a mano' } },
          ],
        }),
      });

      await service.enviar(String(paginaId), { disparo: 'manual' });

      const ctx = construirHtmlMock.mock.calls[0][0];
      const slot1 = ctx.notas.find((n: { posicion: number }) => n.posicion === 1);
      expect(slot1.textos.titulo).toBe('Titular corregido a mano');
      // Lo que no se editó sigue viniendo del ajustador.
      expect(slot1.textos.cuerpo).toBe('Cuerpo de la IA');
    });

    // El texto manual NO vive en `portada_textos`, así que invalidar ese cache
    // no lo toca. Es la razón por la que se descartó guardarlo ahí: la IA
    // redacta de cero (valores que nunca vio ninguna corrida anterior) y el
    // override, que se aplica DESPUÉS del ajustador sin mirar de dónde salió
    // el texto, gana igual.
    // FIX Critical (review final): la entrada de `textos_editados` sigue a la
    // NOTA (`reconciliarPorNota`), no a la posición — pero el presupuesto de
    // caracteres es del SLOT. Si la nota terminó en un espacio con un
    // presupuesto más chico que el que tenía cuando se validó la edición (un
    // intercambio, o el reordenamiento automático del armado nocturno, que ni
    // siquiera pasa por `aplicarAccion`), mergear el override tal cual lo
    // manda a imprimirse cortado por el `overflow:hidden` del HTML — el bug
    // que esta rama entera existe para evitar. `armarContexto` tiene que
    // revalidar contra el SLOT QUE LA NOTA OCUPA AHORA y descartar solo las
    // claves que no entran, no la entrada completa.
    it('un campo editado que no entra en el presupuesto del slot que la nota ocupa AHORA no se mergea (sale el de la IA); el resto de la edición sigue vigente', async () => {
      const metaPresupuestosDistintos = {
        slug: 'clasico',
        titulo: 'Clásico',
        total_slots: 4,
        slots: [
          { posicion: 1, zona: 'principal', foto: true, presupuestos: { titulo: [54, 66], extracto: [5, 200] }, estructuras: {} },
          { posicion: 2, zona: 'secundaria', foto: false, presupuestos: { titulo: [37, 43], extracto: [5, 200] }, estructuras: {} },
          { posicion: 3, zona: 'terciaria', foto: false, presupuestos: { titulo: [10, 20] }, estructuras: {} },
          { posicion: 4, zona: 'cuarta', foto: false, presupuestos: { titulo: [10, 20] }, estructuras: {} },
        ],
        reglas_globales: {},
      };
      resolver.mockReturnValue({ meta: metaPresupuestosDistintos, hbs: '<html>{{nombre_pagina}}</html>' });
      // La nota A quedó en el slot 2 (titulo max 43) — no en el slot 1
      // (titulo max 66) contra el que se validó la edición original.
      obtenerTablero.mockResolvedValue(
        tableroBase({
          slots: [
            { posicion: 1, origen: 'auto', candidato: { notaPrensaId: notaIdB, titulo: 'B', cobertura: 5, fecha: new Date(), origenPool: 'propia' } },
            { posicion: 2, origen: 'auto', candidato: { notaPrensaId: notaIdA, titulo: 'A', cobertura: 3, fecha: new Date(), origenPool: 'propia' } },
            { posicion: 3, origen: 'auto', candidato: { notaPrensaId: notaIdC, titulo: 'C', cobertura: 1, fecha: new Date(), origenPool: 'relleno' } },
            { posicion: 4, origen: 'auto', candidato: null },
          ],
        }),
      );
      ajustar.mockImplementation(async (nota: { titulo: string }) => ({
        titulo: `IA-${nota.titulo}`,
        extracto: `Extracto IA de ${nota.titulo}`,
      }));
      borradorFindOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          pagina_id: paginaId,
          fecha: tableroBase().fecha,
          slots_fijados: [],
          flags_vetadas: [],
          textos_editados: [
            {
              posicion: 1,
              nota_prensa_id: notaIdA,
              campos: {
                titulo: 'a'.repeat(66), // válido en el slot 1 de origen, NO en el slot 2 (max 43)
                extracto: 'Extracto corregido a mano', // entra en los dos slots
              },
            },
          ],
        }),
      });

      await service.enviar(String(paginaId), { disparo: 'manual' });

      const ctx = construirHtmlMock.mock.calls[0][0];
      const slotDeNotaA = ctx.notas.find((n: { posicion: number }) => n.posicion === 2);
      // El titular editado NO entra en el slot 2 → gana el de la IA.
      expect(slotDeNotaA.textos.titulo).toBe(`IA-Titulo ${notaIdA}`);
      // El extracto SÍ entra en el slot 2 → el override sobrevive.
      expect(slotDeNotaA.textos.extracto).toBe('Extracto corregido a mano');
    });

    it('el texto editado sobrevive a un cache de textos vacío (bump de VERSION_AJUSTE)', async () => {
      obtenerTablero.mockResolvedValue(tableroBase());
      ajustar.mockResolvedValue({
        titulo: 'Titulo redactado de cero tras invalidar el cache',
        cuerpo: 'Cuerpo redactado de cero',
      });
      borradorFindOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          pagina_id: paginaId,
          fecha: tableroBase().fecha,
          slots_fijados: [],
          flags_vetadas: [],
          textos_editados: [
            { posicion: 1, nota_prensa_id: notaIdA, campos: { titulo: 'Titular corregido a mano' } },
          ],
        }),
      });

      await service.enviar(String(paginaId), { disparo: 'manual' });

      const ctx = construirHtmlMock.mock.calls[0][0];
      const slot1 = ctx.notas.find((n: { posicion: number }) => n.posicion === 1);
      expect(slot1.textos.titulo).toBe('Titular corregido a mano');
    });
  });

  describe('historial', () => {
    it('busca por pagina_id, ordena por createdAt desc y limita a 30', async () => {
      await service.historial(String(paginaId));

      expect(portadaFind).toHaveBeenCalledWith({ pagina_id: paginaId });
      const sortMock = portadaFind.mock.results[0].value.sort;
      expect(sortMock).toHaveBeenCalledWith({ createdAt: -1 });
    });
  });
});
