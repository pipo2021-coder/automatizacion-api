import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { TableroService } from './tablero.service';
import { PortadaConfig } from './portada-config.schema';
import { PortadaBorrador } from './portada-borrador.schema';
import { Portada } from './portada.schema';
import { Pagina } from '../paginas/pagina.schema';
import { NotaPrensa } from '../notas-prensa/nota-prensa.schema';
import { CandidatosService } from './candidatos.service';
import { TemplateRegistry } from './template-registry';
import { AsignadorIaService } from './asignador-ia.service';
import { EdicionService } from './edicion.service';
import { CandidatoPortada, FlagPortada } from './candidatos';
import { fechaDeManana } from './fecha.util';

// La edición que el tablero está curando. Con el borrador indexado por edición
// (no por día de curación), es lo único que decide qué documento se lee y se
// escribe — el reloj ya no entra.
const FECHA_EDICION = fechaDeManana();
const enPreparacion = jest.fn().mockResolvedValue(FECHA_EDICION);

function candidato(sobra: Partial<CandidatoPortada> & { notaPrensaId: string }): CandidatoPortada {
  return {
    titulo: `Nota ${sobra.notaPrensaId}`,
    cobertura: 1,
    fecha: new Date('2026-07-30T10:00:00Z'),
    origenPool: 'propia',
    imagenPath: '/img/x.jpg',
    ...sobra,
  };
}

describe('TableroService', () => {
  let service: TableroService;

  const paginaFindById = jest.fn();
  const paginaFindMuchas = jest.fn();
  const configFindOne = jest.fn();
  const configFind = jest.fn();
  const borradorFindOne = jest.fn();
  const borradorFindOneAndUpdate = jest.fn();
  const borradorUpdateOne = jest.fn();
  const portadaFindOne = jest.fn();
  const portadaFind = jest.fn();
  const notaFind = jest.fn();
  const obtenerCandidatos = jest.fn();
  const resolver = jest.fn();
  const asignar = jest.fn();

  const paginaId = new Types.ObjectId();
  const pagina = { _id: paginaId, nombre: 'Radar Illimani' } as any;
  const config = {
    pagina_id: paginaId,
    template_slug: 'clasico',
    activa: true,
    numero_edicion_actual: 5,
  } as any;

  const metaConFotoEnUno = {
    slug: 'clasico',
    titulo: 'Clásico',
    total_slots: 6,
    slots: [
      { posicion: 1, zona: 'principal', foto: true, presupuestos: {}, estructuras: {} },
      { posicion: 2, zona: 'secundaria', foto: false, presupuestos: {}, estructuras: {} },
    ],
    reglas_globales: {},
  };

  let candidatos: CandidatoPortada[];
  let flags: FlagPortada[];
  let borradorActual: any;
  let portadaEnviada: any;
  let portadaManana: any;

  beforeEach(async () => {
    jest.clearAllMocks();
    candidatos = [];
    flags = [];
    borradorActual = null;
    portadaEnviada = null;
    portadaManana = null;
    enPreparacion.mockResolvedValue(FECHA_EDICION);

    paginaFindById.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue(pagina) }));
    configFindOne.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue(config) }));
    borradorFindOne.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue(borradorActual) }));
    borradorFindOneAndUpdate.mockImplementation((_filtro: any, update: any) => ({
      exec: jest.fn().mockImplementation(async () => {
        // Simula la persistencia real: una llamada subsiguiente a
        // borradorFindOne (el obtenerTablero() final de aplicarAccion) debe
        // ver el resultado del upsert, no el estado previo. Merge en vez de
        // reemplazo: el upsert de la asignación IA (Task 23) solo setea
        // asignacion_ia/asignacion_ia_pool_hash y no debe pisar
        // slots_fijados, y viceversa.
        borradorActual = { ...(borradorActual ?? {}), ...update.$set };
        return borradorActual;
      }),
    }));
    // Escritura chica y aparte para textos_editados (reconciliación por
    // nota, Task 3) — mismo merge que arriba para que una lectura posterior
    // vea el resultado, aunque los tests de esta sección no lo necesiten.
    borradorUpdateOne.mockImplementation((_filtro: any, update: any) => ({
      exec: jest.fn().mockImplementation(async () => {
        borradorActual = { ...(borradorActual ?? {}), ...update.$set };
        return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
      }),
    }));
    // El servicio consulta DOS ediciones distintas (la de hoy, para el cartel
    // "ya salió", y la de mañana, que es la que el tablero está preparando), y
    // filtra por estado. El mock resuelve por fecha y respeta ese filtro: si no,
    // una portada en 'error' contaría como edición ya armada.
    portadaFindOne.mockImplementation((filtro: any = {}) => ({
      exec: jest.fn().mockImplementation(async () => {
        const doc = filtro.fecha === fechaDeManana() ? portadaManana : portadaEnviada;
        if (!doc) return null;
        const estados = filtro.estado?.$in ?? (filtro.estado ? [filtro.estado] : null);
        return estados && !estados.includes(doc.estado) ? null : doc;
      }),
    }));
    notaFind.mockImplementation(() => ({
      select: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([]) }),
    }));
    obtenerCandidatos.mockImplementation(() => Promise.resolve({ candidatos, flags }));
    resolver.mockImplementation(() => ({ meta: metaConFotoEnUno, hbs: '<html></html>' }));
    asignar.mockResolvedValue(null);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TableroService,
        {
          provide: getModelToken(PortadaConfig.name),
          useValue: { findOne: configFindOne, find: configFind },
        },
        {
          provide: getModelToken(PortadaBorrador.name),
          useValue: {
            findOne: borradorFindOne,
            findOneAndUpdate: borradorFindOneAndUpdate,
            updateOne: borradorUpdateOne,
          },
        },
        {
          provide: getModelToken(Portada.name),
          useValue: { findOne: portadaFindOne, find: portadaFind },
        },
        {
          provide: getModelToken(Pagina.name),
          useValue: { findById: paginaFindById, find: paginaFindMuchas },
        },
        { provide: getModelToken(NotaPrensa.name), useValue: { find: notaFind } },
        { provide: CandidatosService, useValue: { obtenerCandidatos } },
        { provide: TemplateRegistry, useValue: { resolver } },
        { provide: AsignadorIaService, useValue: { asignar } },
        { provide: EdicionService, useValue: { enPreparacion } },
      ],
    }).compile();

    service = module.get(TableroService);
  });

  it('obtenerTablero: config activa devuelve slots armados, total_slots del template y numero_edicion_siguiente', async () => {
    candidatos = [
      candidato({ notaPrensaId: 'a', cobertura: 5 }),
      candidato({ notaPrensaId: 'b', cobertura: 3 }),
      candidato({ notaPrensaId: 'c', cobertura: 1 }),
    ];

    const tablero = await service.obtenerTablero(String(paginaId));

    expect(tablero.total_slots).toBe(6);
    expect(tablero.numero_edicion_siguiente).toBe(6);
    expect(tablero.enviada_hoy).toBe(false);
    expect(tablero.suficientes).toBe(true);
    expect(tablero.slots).toHaveLength(6);
    expect(tablero.slots[0].candidato?.notaPrensaId).toBe('a');
  });

  it('obtenerTablero: sin config activa lanza NotFoundException', async () => {
    configFindOne.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue(null) }));

    await expect(service.obtenerTablero(String(paginaId))).rejects.toThrow(NotFoundException);
  });

  it('fijar una nota candidata hace upsert del borrador con posicion/nota/origen manual', async () => {
    // Ids reales: al fijar sobre un espacio ocupado ahora se intercambia, así
    // que el id de la nota desplazada también se persiste (y se castea a
    // ObjectId). Con los ids de juguete de antes ('a'/'b') el cast reventaba.
    candidatos = [
      candidato({ notaPrensaId: String(new Types.ObjectId()), cobertura: 5 }),
      candidato({ notaPrensaId: String(new Types.ObjectId()), cobertura: 3 }),
    ];
    const notaId = new Types.ObjectId();
    candidatos.push(candidato({ notaPrensaId: String(notaId), cobertura: 1 }));

    await service.aplicarAccion(String(paginaId), {
      accion: 'fijar',
      posicion: 2,
      nota_prensa_id: String(notaId),
    } as any);

    expect(borradorFindOneAndUpdate).toHaveBeenCalledTimes(1);
    const llamada = borradorFindOneAndUpdate.mock.calls[0];
    expect(llamada[0]).toEqual({ pagina_id: paginaId, fecha: expect.any(String) });
    expect(llamada[2]).toEqual(expect.objectContaining({ upsert: true }));
    const entrada = llamada[1].$set.slots_fijados.find((s: any) => s.posicion === 2);
    expect(entrada.origen).toBe('manual');
    expect(String(entrada.nota_prensa_id)).toBe(String(notaId));
  });

  // Nota: el caso "fijar sobre una posición ocupada por una flag" ya NO es un
  // 409 cuando la nota entrante ocupa otro espacio — se intercambian. Los dos
  // casos (con hueco → intercambio, sin hueco → 409) están cubiertos más
  // abajo, junto al resto de las pruebas de intercambio.

  it('mover un slot auto crea una entrada manual en la posicion_destino', async () => {
    const notaAId = new Types.ObjectId();
    candidatos = [
      candidato({ notaPrensaId: String(notaAId), cobertura: 5 }),
      candidato({ notaPrensaId: String(new Types.ObjectId()), cobertura: 3 }),
      candidato({ notaPrensaId: String(new Types.ObjectId()), cobertura: 1 }),
    ];

    await service.aplicarAccion(String(paginaId), {
      accion: 'mover',
      posicion_origen: 1,
      posicion_destino: 4,
    } as any);

    const llamada = borradorFindOneAndUpdate.mock.calls[0];
    const entrada = llamada[1].$set.slots_fijados.find((s: any) => s.posicion === 4);
    expect(entrada).toBeDefined();
    expect(entrada.origen).toBe('manual');
    expect(String(entrada.nota_prensa_id)).toBe(String(notaAId));
  });

  it('liberar una posición con entrada la elimina del borrador', async () => {
    const notaCId = new Types.ObjectId();
    candidatos = [
      candidato({ notaPrensaId: 'a', cobertura: 5 }),
      candidato({ notaPrensaId: String(notaCId), cobertura: 1 }),
    ];
    borradorActual = {
      slots_fijados: [{ posicion: 3, nota_prensa_id: notaCId, origen: 'manual' }],
    };

    await service.aplicarAccion(String(paginaId), { accion: 'liberar', posicion: 3 } as any);

    const llamada = borradorFindOneAndUpdate.mock.calls[0];
    const entrada = llamada[1].$set.slots_fijados.find((s: any) => s.posicion === 3);
    expect(entrada).toBeUndefined();
  });

  it('mover una flag colocada automáticamente (sin entrada previa en el borrador) conserva el origen "flag"', async () => {
    const flagId = new Types.ObjectId();
    candidatos = [
      candidato({ notaPrensaId: String(new Types.ObjectId()), cobertura: 9 }), // ocupa el slot 1 (auto)
      candidato({ notaPrensaId: String(flagId), cobertura: 1 }),
    ];
    // La flag nunca pasó por el borrador: armarSlots la coloca sola en su
    // posicionPreferida (fijada_flag) — este es justo el caso que rompía
    // antes del fix (se buscaba en `fijados`, que está vacío acá).
    flags = [{ notaPrensaId: String(flagId), posicionPreferida: 3, fecha: new Date() }];

    const tablero = await service.aplicarAccion(String(paginaId), {
      accion: 'mover',
      posicion_origen: 3,
      posicion_destino: 5,
    } as any);

    const llamada = borradorFindOneAndUpdate.mock.calls[0];
    const entrada = llamada[1].$set.slots_fijados.find((s: any) => s.posicion === 5);
    expect(entrada.origen).toBe('flag');

    // El tablero recalculado después del move debe reportar la flag en su
    // nuevo destino como fijada_flag, no como manual (perdería la
    // protección 409 de "movible, no removible" si quedara manual).
    expect(tablero.slots[4]).toMatchObject({ origen: 'fijada_flag' });
    expect(tablero.slots[4].candidato?.notaPrensaId).toBe(String(flagId));
  });

  // Reportado en prod (2026-08-11): "el bloqueo y la liberación tienen mucho
  // retraso, parece que no hace nada y el usuario hace clic varias veces".
  // Cada acción cambia el pool libre → cambia el hash del cache de la
  // asignación semántica → una llamada a OpenAI (timeout de 60s) por clic, y
  // dos contando la del tablero que se devuelve.
  describe('una acción del tablero no puede esperar a OpenAI', () => {
    beforeEach(() => {
      resolver.mockImplementation(() => ({
        meta: { ...metaConFotoEnUno, editor_ia: { identidad: 'x' } },
        hbs: '<html></html>',
      }));
      borradorActual = {
        asignacion_ia: [{ posicion: 2, nota_prensa_id: new Types.ObjectId() }],
        asignacion_ia_pool_hash: 'hash-viejo',
      };
    });

    it('no llama al asignador IA al aplicar una acción', async () => {
      candidatos = [
        candidato({ notaPrensaId: 'a', cobertura: 5 }),
        candidato({ notaPrensaId: 'b', cobertura: 3 }),
      ];

      await service.aplicarAccion(String(paginaId), { accion: 'liberar', posicion: 1 } as any);

      expect(asignar).not.toHaveBeenCalled();
    });

    it('al ABRIR el tablero sí la calcula: ese es el momento donde se puede esperar', async () => {
      // Ids reales: para pedir la asignación se resuelven las categorías de
      // los candidatos libres, y eso castea los ids a ObjectId.
      candidatos = [
        candidato({ notaPrensaId: String(new Types.ObjectId()), cobertura: 5 }),
        candidato({ notaPrensaId: String(new Types.ObjectId()), cobertura: 3 }),
      ];

      await service.obtenerTablero(String(paginaId));

      expect(asignar).toHaveBeenCalled();
    });
  });

  // Bug real reportado en prod (2026-08-10): con flags en los primeros
  // espacios, arrastrar cualquier nota encima devolvía 409 ("movela primero")
  // y reordenar era imposible. Soltar sobre un espacio ocupado INTERCAMBIA:
  // la flag no se saca de la portada (sigue siendo "movible, no removible"),
  // solo cambia de lugar.
  it('mover sobre un espacio ocupado por una flag intercambia, no tira 409', async () => {
    const flagId = new Types.ObjectId();
    const notaId = new Types.ObjectId();
    candidatos = [
      candidato({ notaPrensaId: String(flagId), cobertura: 9 }),
      candidato({ notaPrensaId: String(notaId), cobertura: 5 }),
      candidato({ notaPrensaId: String(new Types.ObjectId()), cobertura: 1 }),
    ];
    flags = [{ notaPrensaId: String(flagId), posicionPreferida: 1, fecha: new Date() }];

    const tablero = await service.aplicarAccion(String(paginaId), {
      accion: 'mover',
      posicion_origen: 2,
      posicion_destino: 1,
    } as any);

    // La arrastrada queda en el destino; la flag baja al hueco que dejó,
    // conservando su origen 'flag'.
    expect(tablero.slots[0].candidato?.notaPrensaId).toBe(String(notaId));
    expect(tablero.slots[1].candidato?.notaPrensaId).toBe(String(flagId));
    expect(tablero.slots[1]).toMatchObject({ origen: 'fijada_flag' });
  });

  it('mover sobre un espacio ocupado por una nota auto la fija en el hueco de origen', async () => {
    const notaA = new Types.ObjectId();
    const notaB = new Types.ObjectId();
    candidatos = [
      candidato({ notaPrensaId: String(notaA), cobertura: 9 }),
      candidato({ notaPrensaId: String(notaB), cobertura: 5 }),
      candidato({ notaPrensaId: String(new Types.ObjectId()), cobertura: 1 }),
    ];

    const tablero = await service.aplicarAccion(String(paginaId), {
      accion: 'mover',
      posicion_origen: 2,
      posicion_destino: 1,
    } as any);

    expect(tablero.slots[0].candidato?.notaPrensaId).toBe(String(notaB));
    // Se fija explícitamente: si quedara 'auto', el recálculo la volvería a
    // poner donde diga el ranking y el intercambio no se vería.
    expect(tablero.slots[1]).toMatchObject({ origen: 'fijada_manual' });
    expect(tablero.slots[1].candidato?.notaPrensaId).toBe(String(notaA));
  });

  // El caso de uso real: "esta nota, en este espacio, no me la muevas esta
  // noche". Fijar la nota que YA está en ese espacio la deja bloqueada sin
  // moverla — es lo que tiene que llamar el botón de bloquear del front.
  it('fijar la nota que ya está en ese espacio la bloquea sin moverla', async () => {
    const notaA = new Types.ObjectId();
    const notaB = new Types.ObjectId();
    candidatos = [
      candidato({ notaPrensaId: String(notaA), cobertura: 9 }),
      candidato({ notaPrensaId: String(notaB), cobertura: 5 }),
    ];

    const tablero = await service.aplicarAccion(String(paginaId), {
      accion: 'fijar',
      posicion: 1,
      nota_prensa_id: String(notaA),
    } as any);

    expect(tablero.slots[0].candidato?.notaPrensaId).toBe(String(notaA));
    expect(tablero.slots[0]).toMatchObject({ origen: 'fijada_manual' });
    // La otra no se movió ni se duplicó.
    expect(tablero.slots[1].candidato?.notaPrensaId).toBe(String(notaB));
    const fijados = borradorFindOneAndUpdate.mock.calls[0][1].$set.slots_fijados;
    expect(fijados).toHaveLength(1);
  });

  it('mover a un espacio VACÍO no inventa una entrada en el origen', async () => {
    const notaA = new Types.ObjectId();
    candidatos = [candidato({ notaPrensaId: String(notaA), cobertura: 9 })];

    await service.aplicarAccion(String(paginaId), {
      accion: 'mover',
      posicion_origen: 1,
      posicion_destino: 5,
    } as any);

    const fijados = borradorFindOneAndUpdate.mock.calls[0][1].$set.slots_fijados;
    expect(fijados.find((s: any) => s.posicion === 5)).toBeDefined();
    expect(fijados.find((s: any) => s.posicion === 1)).toBeUndefined();
  });

  it('fijar una nota que ya está en otro espacio sobre una flag también intercambia', async () => {
    const flagId = new Types.ObjectId();
    const notaId = new Types.ObjectId();
    candidatos = [
      candidato({ notaPrensaId: String(flagId), cobertura: 9 }),
      candidato({ notaPrensaId: String(notaId), cobertura: 5 }),
    ];
    flags = [{ notaPrensaId: String(flagId), posicionPreferida: 1, fecha: new Date() }];

    const tablero = await service.aplicarAccion(String(paginaId), {
      accion: 'fijar',
      posicion: 1,
      nota_prensa_id: String(notaId),
    } as any);

    expect(tablero.slots[0].candidato?.notaPrensaId).toBe(String(notaId));
    expect(tablero.slots[1].candidato?.notaPrensaId).toBe(String(flagId));
  });

  it('fijar una nota que NO está en ningún espacio sobre una flag sigue dando 409', async () => {
    const flagId = new Types.ObjectId();
    const suelta = new Types.ObjectId();
    // El template tiene 6 espacios: con 7 candidatos, el de menor cobertura
    // queda en el pool del día SIN ocupar ninguno. No hay hueco adonde mandar
    // la flag, y sacarla de la portada no está permitido.
    candidatos = [candidato({ notaPrensaId: String(flagId), cobertura: 9 })];
    for (let i = 0; i < 5; i += 1) {
      candidatos.push(candidato({ notaPrensaId: String(new Types.ObjectId()), cobertura: 5 - i * 0.1 }));
    }
    candidatos.push(candidato({ notaPrensaId: String(suelta), cobertura: 0 }));
    flags = [{ notaPrensaId: String(flagId), posicionPreferida: 1, fecha: new Date() }];

    await expect(
      service.aplicarAccion(String(paginaId), {
        accion: 'fijar',
        posicion: 1,
        nota_prensa_id: String(suelta),
      } as any),
    ).rejects.toThrow(ConflictException);
  });

  it('fijar con una posicion fuera de rango lanza BadRequestException sin tocar el borrador', async () => {
    candidatos = [candidato({ notaPrensaId: 'a', cobertura: 5 })];

    await expect(
      service.aplicarAccion(String(paginaId), {
        accion: 'fijar',
        posicion: 99,
        nota_prensa_id: 'a',
      } as any),
    ).rejects.toThrow(BadRequestException);
    expect(borradorFindOneAndUpdate).not.toHaveBeenCalled();
  });

  it('mover con una posicion_destino fuera de rango lanza BadRequestException sin tocar el borrador', async () => {
    candidatos = [
      candidato({ notaPrensaId: 'a', cobertura: 5 }),
      candidato({ notaPrensaId: 'b', cobertura: 3 }),
    ];

    await expect(
      service.aplicarAccion(String(paginaId), {
        accion: 'mover',
        posicion_origen: 1,
        posicion_destino: 0,
      } as any),
    ).rejects.toThrow(BadRequestException);
    expect(borradorFindOneAndUpdate).not.toHaveBeenCalled();
  });

  // Desde el corte de las 21:00 (portadas se arman la noche anterior), lo que
  // se cura durante el día alimenta la edición de MAÑANA. Que la de hoy ya
  // haya salido a las 06:00 no puede bloquear el tablero: si lo hace, el
  // tablero queda de solo lectura de las 06:00 a medianoche, o sea todo el día
  // de trabajo (bug real reportado: 409 al reordenar).
  it('la edición de hoy ya enviada NO bloquea el tablero: lo que se cura ahora es la de mañana', async () => {
    portadaEnviada = { estado: 'enviada' };
    candidatos = [
      candidato({ notaPrensaId: 'a', cobertura: 5 }),
      candidato({ notaPrensaId: 'b', cobertura: 3 }),
    ];

    await service.aplicarAccion(String(paginaId), { accion: 'liberar', posicion: 1 } as any);

    expect(borradorFindOneAndUpdate).toHaveBeenCalled();
  });

  // "Se debe poder cambiar hasta el último minuto" (pedido del usuario,
  // 2026-08-10): que la corrida de las 21:00 ya haya armado la edición de
  // mañana NO cierra el tablero — la imagen se rearma con los cambios antes
  // del envío de las 06:00 (rearmado.service.ts).
  it('la edición de mañana ya ARMADA (sin enviar) deja el tablero editable', async () => {
    portadaManana = { estado: 'generada' };
    candidatos = [
      candidato({ notaPrensaId: 'a', cobertura: 5 }),
      candidato({ notaPrensaId: 'b', cobertura: 3 }),
    ];

    await service.aplicarAccion(String(paginaId), { accion: 'liberar', posicion: 1 } as any);

    expect(borradorFindOneAndUpdate).toHaveBeenCalled();
  });

  // Ya no hay estado en que el tablero se cierre: la edición en preparación
  // es, por definición, una que todavía no salió. Cuando sale, EdicionService
  // devuelve la fecha de la siguiente y el tablero arranca limpio sobre otro
  // borrador — que es lo que el usuario pidió: "una vez enviado se repite el
  // proceso".
  it('con la edición del día ya enviada se cura la siguiente, sin bloquear', async () => {
    portadaEnviada = { estado: 'enviada' };
    candidatos = [candidato({ notaPrensaId: 'a', cobertura: 5 })];

    await service.aplicarAccion(String(paginaId), { accion: 'liberar', posicion: 1 } as any);

    expect(borradorFindOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ fecha: FECHA_EDICION }),
      expect.anything(),
      expect.anything(),
    );
  });

  // Una generación nocturna que quedó en 'error' la rearma el cron de la
  // mañana desde el tablero — así que ahí curar todavía sirve.
  it('una edición de mañana en error deja el tablero editable', async () => {
    portadaManana = { estado: 'error' };
    candidatos = [candidato({ notaPrensaId: 'a', cobertura: 5 })];

    await service.aplicarAccion(String(paginaId), { accion: 'liberar', posicion: 1 } as any);

    expect(borradorFindOneAndUpdate).toHaveBeenCalled();
  });

  // `enviada_hoy` es informativo (cartel + botón de reenvío); `bloqueado`
  // sobrevive en el contrato del front pero ya no cierra nada.
  it('obtenerTablero informa que la edición de hoy salió, sin bloquear el tablero', async () => {
    candidatos = [
      candidato({ notaPrensaId: 'a' }),
      candidato({ notaPrensaId: 'b' }),
      candidato({ notaPrensaId: 'c' }),
    ];
    portadaEnviada = { estado: 'enviada' };

    const tablero = await service.obtenerTablero(String(paginaId));

    expect(tablero.enviada_hoy).toBe(true);
    expect(tablero.bloqueado).toBe(false);
    expect(tablero.fecha).toBe(FECHA_EDICION);
  });

  // El bug del 2026-08-11: se curó de 22:16 a 23:50, se siguió pasada la
  // medianoche y el tablero abrió un borrador nuevo y vacío. La edición en
  // preparación no había cambiado (salía a las 06:00), solo el calendario.
  it('lee y escribe el borrador de la EDICIÓN, no el del día de curación', async () => {
    const notaId = String(new Types.ObjectId());
    candidatos = [candidato({ notaPrensaId: notaId, cobertura: 5 })];
    enPreparacion.mockResolvedValue('2026-08-12');

    await service.obtenerTablero(String(paginaId));
    expect(borradorFindOne).toHaveBeenCalledWith(
      expect.objectContaining({ fecha: '2026-08-12' }),
    );

    await service.aplicarAccion(String(paginaId), {
      accion: 'fijar',
      nota_prensa_id: notaId,
      posicion: 2,
    } as any);
    expect(borradorFindOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ fecha: '2026-08-12' }),
      expect.anything(),
      expect.anything(),
    );
  });

  // Pedir 20 tableros para pintar un listado recalculaba 20 selecciones de
  // notas por visita — y `enviada_hoy` solo vivía adentro del tablero.
  describe('resumen', () => {
    beforeEach(() => {
      configFind.mockReturnValue({
        lean: () => ({ exec: async () => [{ pagina_id: paginaId, template_slug: 'clasico', activa: true }] }),
      });
      paginaFindMuchas.mockReturnValue({ exec: async () => [pagina] });
      portadaFind.mockReturnValue({
        select: () => ({ lean: () => ({ exec: async () => [] }) }),
      });
    });

    it('una fila por medio activo, con nombre, template y si ya se envió hoy', async () => {
      candidatos = [
        candidato({ notaPrensaId: 'a' }),
        candidato({ notaPrensaId: 'b' }),
        candidato({ notaPrensaId: 'c' }),
      ];

      const resumen = await service.resumen();

      expect(resumen).toEqual([
        {
          pagina_id: String(paginaId),
          nombre_pagina: 'Radar Illimani',
          template_slug: 'clasico',
          enviada_hoy: false,
          suficientes: true,
        },
      ]);
    });

    it('marca suficientes: false con menos notas que el mínimo', async () => {
      candidatos = [candidato({ notaPrensaId: 'a' }), candidato({ notaPrensaId: 'b' })];

      expect((await service.resumen())[0].suficientes).toBe(false);
    });

    it('NO pasa por el asignador IA: el listado no puede pagar 20 asignaciones', async () => {
      candidatos = [candidato({ notaPrensaId: 'a' }), candidato({ notaPrensaId: 'b' }), candidato({ notaPrensaId: 'c' })];

      await service.resumen();

      expect(asignar).not.toHaveBeenCalled();
    });

    it('marca enviada_hoy cuando ya hay portada de hoy para ese medio', async () => {
      candidatos = [candidato({ notaPrensaId: 'a' }), candidato({ notaPrensaId: 'b' }), candidato({ notaPrensaId: 'c' })];
      portadaFind.mockReturnValue({
        select: () => ({ lean: () => ({ exec: async () => [{ pagina_id: paginaId }] }) }),
      });

      expect((await service.resumen())[0].enviada_hoy).toBe(true);
    });

    it('saltea una config cuya página ya no existe, sin romper el listado', async () => {
      paginaFindMuchas.mockReturnValue({ exec: async () => [] });

      expect(await service.resumen()).toEqual([]);
    });
  });

  // Sin esto el buscador del tablero no funciona: la acción `fijar` no tiene
  // de dónde sacar el nota_prensa_id (pregunta abierta 9.3 del brief).
  describe('buscarCandidatos', () => {
    // ObjectIds reales: `fijar` los persiste como tales en el borrador.
    const idA = new Types.ObjectId().toString();
    const idB = new Types.ObjectId().toString();
    const idC = new Types.ObjectId().toString();

    beforeEach(() => {
      candidatos = [
        candidato({ notaPrensaId: idA, titulo: 'Feria productiva en Potosí' }),
        candidato({ notaPrensaId: idB, titulo: 'Corte de agua en la zona sur' }),
        candidato({ notaPrensaId: idC, titulo: 'Otra cosa', extracto: 'pasó en potosi el lunes' }),
      ];
    });

    it('sin q devuelve el pool completo del día', async () => {
      const resultado = await service.buscarCandidatos(String(pagina._id));

      expect(resultado.map((c) => c.notaPrensaId)).toEqual([idA, idB, idC]);
    });

    it('filtra por título y extracto, sin distinguir mayúsculas ni tildes', async () => {
      const resultado = await service.buscarCandidatos(String(pagina._id), 'POTOSI');

      expect(resultado.map((c) => c.notaPrensaId)).toEqual([idA, idC]);
    });

    it('devuelve el mismo universo que acepta `fijar` (el pool, no toda la base)', async () => {
      const resultado = await service.buscarCandidatos(String(pagina._id), 'zona sur');

      expect(resultado).toHaveLength(1);
      // Fijar esa nota tiene que funcionar, no tirar 404.
      await expect(
        service.aplicarAccion(String(pagina._id), {
          accion: 'fijar',
          posicion: 1,
          nota_prensa_id: resultado[0].notaPrensaId,
        } as never),
      ).resolves.toBeDefined();
    });
  });

  describe('asignación semántica IA (Task 23)', () => {
    const metaConEditorIa = {
      ...metaConFotoEnUno,
      editor_ia: { identidad: 'Medio paceño urbano', tono: 'directo' },
    };
    // Ids con forma real de ObjectId: a diferencia del resto del spec,
    // estos candidatos atraviesan categoriasDe(), que construye
    // Types.ObjectId con cada notaPrensaId — 'a'/'b' literales revientan.
    const idA = new Types.ObjectId().toHexString();
    const idB = new Types.ObjectId().toHexString();
    const idC = new Types.ObjectId().toHexString();

    beforeEach(() => {
      resolver.mockImplementation(() => ({ meta: metaConEditorIa, hbs: '<html></html>' }));
    });

    it('sin editor_ia en el template no llama al asignador ni escribe el borrador', async () => {
      resolver.mockImplementation(() => ({ meta: metaConFotoEnUno, hbs: '<html></html>' }));
      candidatos = [candidato({ notaPrensaId: idA }), candidato({ notaPrensaId: idB })];

      await service.obtenerTablero(String(paginaId));

      expect(asignar).not.toHaveBeenCalled();
      expect(borradorFindOneAndUpdate).not.toHaveBeenCalled();
    });

    it('una asignación válida del asignador se aplica a las posiciones libres con origen auto', async () => {
      candidatos = [
        candidato({ notaPrensaId: idA, cobertura: 9 }),
        candidato({ notaPrensaId: idB, cobertura: 1 }),
      ];
      // El ranking determinista pondría idA en 1 y idB en 2 — la IA lo da
      // vuelta: idB a la posición 1, idA a la 2.
      asignar.mockResolvedValue(
        new Map([
          [1, idB],
          [2, idA],
        ]),
      );

      const tablero = await service.obtenerTablero(String(paginaId));

      expect(tablero.slots[0].candidato?.notaPrensaId).toBe(idB);
      expect(tablero.slots[0].origen).toBe('auto');
      expect(tablero.slots[1].candidato?.notaPrensaId).toBe(idA);
      // Se cachea en el borrador junto con el hash del pool libre.
      const upsert = borradorFindOneAndUpdate.mock.calls[0][1].$set;
      expect(upsert.asignacion_ia).toHaveLength(2);
      expect(upsert.asignacion_ia_pool_hash).toEqual(expect.any(String));
    });

    it('las fijadas del borrador quedan intactas: la IA solo recibe posiciones y notas libres', async () => {
      const fijadaId = new Types.ObjectId();
      candidatos = [
        candidato({ notaPrensaId: String(fijadaId), cobertura: 1 }),
        candidato({ notaPrensaId: idA, cobertura: 5 }),
      ];
      borradorActual = {
        slots_fijados: [{ posicion: 2, nota_prensa_id: fijadaId, origen: 'manual' }],
      };
      asignar.mockResolvedValue(null);

      const tablero = await service.obtenerTablero(String(paginaId));

      const [candidatosLibres, posicionesLibres] = asignar.mock.calls[0];
      expect(candidatosLibres.map((c: any) => c.id)).toEqual([idA]);
      expect(posicionesLibres).not.toContain(2);
      expect(tablero.slots[1].candidato?.notaPrensaId).toBe(String(fijadaId));
      expect(tablero.slots[1].origen).toBe('fijada_manual');
    });

    it('con el hash del pool sin cambios reusa la asignación cacheada del borrador sin re-llamar', async () => {
      candidatos = [
        candidato({ notaPrensaId: idA, cobertura: 9 }),
        candidato({ notaPrensaId: idB, cobertura: 1 }),
      ];
      asignar.mockResolvedValue(
        new Map([
          [1, idB],
          [2, idA],
        ]),
      );

      await service.obtenerTablero(String(paginaId));
      const tablero = await service.obtenerTablero(String(paginaId));

      expect(asignar).toHaveBeenCalledTimes(1);
      // El segundo GET aplica lo cacheado, no el ranking determinista.
      expect(tablero.slots[0].candidato?.notaPrensaId).toBe(idB);
    });

    it('si cambia el pool libre (nota nueva) el hash no matchea y se re-llama al asignador', async () => {
      candidatos = [candidato({ notaPrensaId: idA }), candidato({ notaPrensaId: idB })];
      asignar.mockResolvedValue(null);

      await service.obtenerTablero(String(paginaId));
      candidatos = [...candidatos, candidato({ notaPrensaId: idC })];
      await service.obtenerTablero(String(paginaId));

      expect(asignar).toHaveBeenCalledTimes(2);
    });

    it('fallback null del asignador deja el ranking determinista y cachea el resultado vacío', async () => {
      candidatos = [
        candidato({ notaPrensaId: idA, cobertura: 9 }),
        candidato({ notaPrensaId: idB, cobertura: 1 }),
      ];
      asignar.mockResolvedValue(null);

      const tablero = await service.obtenerTablero(String(paginaId));

      expect(tablero.slots[0].candidato?.notaPrensaId).toBe(idA);
      const upsert = borradorFindOneAndUpdate.mock.calls[0][1].$set;
      expect(upsert.asignacion_ia).toEqual([]);
      // El fallback también se cachea: el próximo GET con el mismo pool no
      // vuelve a pagar la llamada fallida.
      await service.obtenerTablero(String(paginaId));
      expect(asignar).toHaveBeenCalledTimes(1);
    });
  });

  // Una nota marcada "va en portada" (destacar_portada) es movible pero no
  // removible: liberar solo borra la entrada del borrador y el flag la vuelve
  // a plantar en el armado siguiente. Sin una acción propia no había NINGUNA
  // forma de sacarla desde el tablero, y el flag tampoco muere con la edición
  // que lo usó — vale 24h contadas desde que se creó la nota, así que se
  // arrastra a la edición siguiente (bug real, 2026-08-18: nota marcada un día
  // para la portada del siguiente, imposible de sacar de la posterior).
  // El veto vive en el borrador: es por edición y por medio, y muere cuando la
  // edición sale, igual que todo lo que se fija.
  describe('quitar: sacar de esta portada una nota marcada para portada', () => {
    // Ids reales: `flags_vetadas` se persiste como ObjectId[], igual que
    // `slots_fijados.nota_prensa_id`.
    const idFlag = new Types.ObjectId().toString();
    const idA = new Types.ObjectId().toString();
    const idB = new Types.ObjectId().toString();

    beforeEach(() => {
      candidatos = [
        candidato({ notaPrensaId: idFlag, cobertura: 1 }),
        candidato({ notaPrensaId: idA, cobertura: 5 }),
        candidato({ notaPrensaId: idB, cobertura: 3 }),
      ];
      flags = [{ notaPrensaId: idFlag, posicionPreferida: 1, fecha: new Date() }];
    });

    it('persiste la nota en flags_vetadas y la saca del tablero devuelto', async () => {
      const tablero = await service.aplicarAccion(String(paginaId), {
        accion: 'quitar',
        posicion: 1,
      } as any);

      const { $set } = borradorFindOneAndUpdate.mock.calls.at(-1)![1];
      expect($set.flags_vetadas.map(String)).toEqual([idFlag]);
      expect(tablero.slots.map((s) => s.candidato?.notaPrensaId)).not.toContain(idFlag);
      // El espacio no queda vacío: lo toma el ranking.
      expect(tablero.slots[0].candidato?.notaPrensaId).toBe(idA);
    });

    // Si el veto solo sacara la flag, la nota seguiría en `candidatos` (una
    // flag que no venía del pool propio entra igual como candidato, ver
    // extraFlags en candidatos.service.ts) y el ranking la devolvería como
    // 'auto': el botón parecería no haber hecho nada.
    it('la nota vetada no vuelve como auto al recargar el tablero', async () => {
      borradorActual = { slots_fijados: [], flags_vetadas: [new Types.ObjectId(idFlag)] };

      const tablero = await service.obtenerTablero(String(paginaId));

      expect(tablero.slots.map((s) => s.candidato?.notaPrensaId)).not.toContain(idFlag);
    });

    // El veto es de ESTA edición: el borrador de la siguiente nace vacío, así
    // que la nota vuelve a aparecer si el flag sigue vigente. Es deliberado —
    // vetar no desmarca la nota, que puede seguir yendo en otros medios.
    it('el veto no se arrastra a una edición cuyo borrador no lo tiene', async () => {
      borradorActual = null;

      const tablero = await service.obtenerTablero(String(paginaId));

      expect(tablero.slots[0].candidato?.notaPrensaId).toBe(idFlag);
      expect(tablero.slots[0].origen).toBe('fijada_flag');
    });

    // Volver a fijarla es la única forma de deshacer: el buscador de
    // candidatos NO filtra las vetadas (el filtro vive en el armado, no en el
    // pool), así que la nota sigue siendo elegible desde "Cambiar".
    it('fijar una nota vetada levanta el veto', async () => {
      borradorActual = { slots_fijados: [], flags_vetadas: [new Types.ObjectId(idFlag)] };

      await service.aplicarAccion(String(paginaId), {
        accion: 'fijar',
        posicion: 2,
        nota_prensa_id: idFlag,
      } as any);

      const { $set } = borradorFindOneAndUpdate.mock.calls.at(-1)![1];
      expect($set.flags_vetadas).toEqual([]);
    });

    it('vetar una flag que había sido movida borra también su entrada del borrador', async () => {
      borradorActual = {
        slots_fijados: [
          { posicion: 3, nota_prensa_id: new Types.ObjectId(idFlag), origen: 'flag' },
          { posicion: 5, nota_prensa_id: new Types.ObjectId(idA), origen: 'manual' },
        ],
      };

      await service.aplicarAccion(String(paginaId), { accion: 'quitar', posicion: 3 } as any);

      const { $set } = borradorFindOneAndUpdate.mock.calls.at(-1)![1];
      expect($set.flags_vetadas.map(String)).toEqual([idFlag]);
      // La fijada manual de otra posición sobrevive intacta.
      expect($set.slots_fijados).toEqual([
        expect.objectContaining({ posicion: 5, origen: 'manual' }),
      ]);
    });

    it('quitar un espacio que decide el sistema (auto) es 400: para eso no hay nada que quitar', async () => {
      flags = [];

      await expect(
        service.aplicarAccion(String(paginaId), { accion: 'quitar', posicion: 1 } as any),
      ).rejects.toThrow(BadRequestException);
    });

    it('quitar una fijada manual es 400: esa se libera, no se veta', async () => {
      flags = [];
      borradorActual = {
        slots_fijados: [{ posicion: 2, nota_prensa_id: new Types.ObjectId(idB), origen: 'manual' }],
      };

      await expect(
        service.aplicarAccion(String(paginaId), { accion: 'quitar', posicion: 2 } as any),
      ).rejects.toThrow(BadRequestException);
    });

    it('quitar un espacio vacío es 404', async () => {
      candidatos = [];
      flags = [];

      await expect(
        service.aplicarAccion(String(paginaId), { accion: 'quitar', posicion: 4 } as any),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // Task 3: la edición manual (textos-editados.ts, Task 1) sigue a la NOTA, no
  // al espacio. aplicarAccion reconcilia contra el tablero FINAL (ya recién
  // recalculado) y solo entonces hace la escritura chica del `updateOne` — la
  // aserción va contra ESE argumento, no contra el `findOneAndUpdate` de
  // slots_fijados/flags_vetadas, que es un `$set` distinto.
  describe('textos editados', () => {
    it('cambiar la nota de un espacio descarta su texto editado', async () => {
      const notaAId = new Types.ObjectId();
      const notaBId = new Types.ObjectId();
      // notaA ya no está en el pool de candidatos de hoy (se despublicó, salió
      // de la ventana, lo que sea) pero su edición de la posición 1 sigue
      // colgando en el borrador de una acción anterior.
      candidatos = [candidato({ notaPrensaId: String(notaBId), cobertura: 5 })];
      borradorActual = {
        slots_fijados: [],
        textos_editados: [
          { posicion: 1, nota_prensa_id: notaAId, campos: { titulo: 'Texto editado de A' } },
        ],
      };

      await service.aplicarAccion(String(paginaId), {
        accion: 'fijar',
        posicion: 1,
        nota_prensa_id: String(notaBId),
      } as any);

      expect(borradorUpdateOne).toHaveBeenCalledTimes(1);
      const [filtro, update] = borradorUpdateOne.mock.calls[0];
      expect(filtro).toEqual({ pagina_id: paginaId, fecha: expect.any(String) });
      // notaA ya no ocupa ningún espacio del tablero final: su edición se cae
      // en vez de quedar huérfana apuntando a una posición que ahora es de
      // notaB.
      expect(update.$set.textos_editados).toEqual([]);
    });

    it('un intercambio de dos espacios conserva los dos textos y les actualiza la posición', async () => {
      const notaAId = new Types.ObjectId();
      const notaBId = new Types.ObjectId();
      // cobertura descendente: notaA cae en la posición 1 y notaB en la 2 al
      // armar el tablero, así que "mover 1 -> 2" es un intercambio real.
      candidatos = [
        candidato({ notaPrensaId: String(notaAId), cobertura: 9 }),
        candidato({ notaPrensaId: String(notaBId), cobertura: 5 }),
      ];
      borradorActual = {
        slots_fijados: [],
        textos_editados: [
          { posicion: 1, nota_prensa_id: notaAId, campos: { titulo: 'Texto de A' } },
          { posicion: 2, nota_prensa_id: notaBId, campos: { titulo: 'Texto de B' } },
        ],
      };

      await service.aplicarAccion(String(paginaId), {
        accion: 'mover',
        posicion_origen: 1,
        posicion_destino: 2,
      } as any);

      expect(borradorUpdateOne).toHaveBeenCalledTimes(1);
      const [, update] = borradorUpdateOne.mock.calls[0];
      const vigentes = update.$set.textos_editados as any[];
      expect(vigentes).toHaveLength(2);

      const deA = vigentes.find((t) => String(t.nota_prensa_id) === String(notaAId));
      const deB = vigentes.find((t) => String(t.nota_prensa_id) === String(notaBId));
      // Las notas se intercambiaron de posición — sus textos las acompañan.
      expect(deA).toMatchObject({ posicion: 2, campos: { titulo: 'Texto de A' } });
      expect(deB).toMatchObject({ posicion: 1, campos: { titulo: 'Texto de B' } });
    });
  });
});
