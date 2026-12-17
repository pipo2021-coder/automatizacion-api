import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { TextosSlotService } from './textos-slot.service';
import { TableroService, TableroDia } from './tablero.service';
import { TemplateRegistry } from './template-registry';
import { AjustadorIaService } from './ajustador-ia.service';
import { EdicionService } from './edicion.service';
import { RearmadoService } from './rearmado.service';
import { PortadaBorrador } from './portada-borrador.schema';
import { NotaPrensa } from '../notas-prensa/nota-prensa.schema';
import { fechaDeManana } from './fecha.util';

// Misma convención que tablero.service.spec.ts: la edición que se está
// curando es la de mañana (EdicionService.enPreparacion mockeado), nunca el
// día de calendario de hoy.
const FECHA_EDICION = fechaDeManana();

describe('TextosSlotService', () => {
  let service: TextosSlotService;

  const obtenerTablero = jest.fn();
  const enPreparacion = jest.fn();
  const resolver = jest.fn();
  const ajustar = jest.fn();
  const ajustarSinIa = jest.fn();
  const programarSiHaceFalta = jest.fn();
  const borradorFindOne = jest.fn();
  const borradorFindOneAndUpdate = jest.fn();
  const notaFindById = jest.fn();

  const paginaId = String(new Types.ObjectId());
  const notaId = String(new Types.ObjectId());

  const metaBasica = {
    slug: 'clasico',
    titulo: 'Clásico',
    total_slots: 2,
    slots: [
      {
        posicion: 1,
        zona: 'principal',
        foto: false,
        presupuestos: { titulo: [54, 66] as [number, number] },
        estructuras: {
          cuerpo: { cantidad: 2, chars: [193, 215] as [number, number] },
        },
      },
      {
        posicion: 2,
        zona: 'secundaria',
        foto: false,
        presupuestos: { titulo: [10, 20] as [number, number] },
        estructuras: {},
      },
    ],
    reglas_globales: {},
  };

  function tableroBase(sobra: Partial<TableroDia> = {}): TableroDia {
    return {
      pagina_id: paginaId,
      nombre_pagina: 'Radar Illimani',
      redes: '',
      fecha: FECHA_EDICION,
      numero_edicion_siguiente: 6,
      template_slug: 'clasico',
      total_slots: 2,
      suficientes: true,
      enviada_hoy: false,
      bloqueado: false,
      slots: [
        {
          posicion: 1,
          origen: 'auto',
          candidato: {
            notaPrensaId: notaId,
            titulo: 'Titulo A',
            cobertura: 5,
            fecha: new Date('2026-08-20T10:00:00Z'),
            origenPool: 'propia',
          },
        },
        { posicion: 2, origen: 'auto', candidato: null },
      ],
      ...sobra,
    };
  }

  function notaDoc(id: string, sobra: Record<string, unknown> = {}) {
    return {
      _id: id,
      titulo: 'Titulo A',
      cuerpo: 'Cuerpo largo de la nota de prueba, con varias oraciones.',
      extracto: 'Extracto de la nota',
      categoria_slug: 'politica',
      ...sobra,
    };
  }

  function borradorDoc(
    campos: Record<string, string | string[]>,
    posicion = 1,
  ) {
    return {
      textos_editados: [{ posicion, nota_prensa_id: notaId, campos }],
    };
  }

  beforeEach(async () => {
    jest.clearAllMocks();

    obtenerTablero.mockResolvedValue(tableroBase());
    enPreparacion.mockResolvedValue(FECHA_EDICION);
    resolver.mockReturnValue({ meta: metaBasica, hbs: '<html></html>' });
    ajustarSinIa.mockResolvedValue({
      titulo: 'Titulo redactado por la IA',
      cuerpo: ['Párrafo IA 1', 'Párrafo IA 2'],
    });
    ajustar.mockResolvedValue({
      titulo: 'NUNCA debería llamarse',
      cuerpo: ['x', 'y'],
    });
    programarSiHaceFalta.mockResolvedValue(undefined);
    notaFindById.mockImplementation((id: string) => ({
      exec: jest.fn().mockResolvedValue(notaDoc(id)),
    }));
    borradorFindOne.mockImplementation(() => ({
      exec: jest.fn().mockResolvedValue(null),
    }));
    borradorFindOneAndUpdate.mockImplementation(() => ({
      exec: jest.fn().mockResolvedValue(undefined),
    }));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TextosSlotService,
        { provide: TableroService, useValue: { obtenerTablero } },
        { provide: EdicionService, useValue: { enPreparacion } },
        { provide: TemplateRegistry, useValue: { resolver } },
        { provide: AjustadorIaService, useValue: { ajustar, ajustarSinIa } },
        { provide: RearmadoService, useValue: { programarSiHaceFalta } },
        {
          provide: getModelToken(PortadaBorrador.name),
          useValue: {
            findOne: borradorFindOne,
            findOneAndUpdate: borradorFindOneAndUpdate,
          },
        },
        {
          provide: getModelToken(NotaPrensa.name),
          useValue: { findById: notaFindById },
        },
      ],
    }).compile();

    service = module.get(TextosSlotService);
  });

  describe('leer', () => {
    it('devuelve cada campo con su presupuesto y su origen', async () => {
      const resultado = await service.leer(paginaId, 1);

      expect(resultado.posicion).toBe(1);
      expect(resultado.zona).toBe('principal');
      expect(resultado.nota_prensa_id).toBe(notaId);
      expect(resultado.titulo_nota).toBe('Titulo A');
      expect(resultado.campos).toHaveLength(2);

      const titulo = resultado.campos.find((c) => c.clave === 'titulo');
      expect(titulo).toEqual({
        clave: 'titulo',
        tipo: 'texto',
        valor: 'Titulo redactado por la IA',
        min: 54,
        max: 66,
        origen: 'automatico',
      });

      const cuerpo = resultado.campos.find((c) => c.clave === 'cuerpo');
      expect(cuerpo).toEqual({
        clave: 'cuerpo',
        tipo: 'lista',
        valor: ['Párrafo IA 1', 'Párrafo IA 2'],
        cantidad: 2,
        min: 193,
        max: 215,
        origen: 'automatico',
      });
    });

    it('marca como manual el campo editado y devuelve su texto', async () => {
      borradorFindOne.mockImplementation(() => ({
        exec: jest
          .fn()
          .mockResolvedValue(
            borradorDoc({ titulo: 'Titular corregido a mano' }),
          ),
      }));

      const resultado = await service.leer(paginaId, 1);

      const titulo = resultado.campos.find((c) => c.clave === 'titulo');
      expect(titulo?.origen).toBe('manual');
      expect(titulo?.valor).toBe('Titular corregido a mano');

      // El campo no tocado por el editor sigue viniendo de la IA.
      const cuerpo = resultado.campos.find((c) => c.clave === 'cuerpo');
      expect(cuerpo?.origen).toBe('automatico');
      expect(cuerpo?.valor).toEqual(['Párrafo IA 1', 'Párrafo IA 2']);
    });

    it('NO llama a OpenAI', async () => {
      await service.leer(paginaId, 1);

      expect(ajustarSinIa).toHaveBeenCalledTimes(1);
      expect(ajustar).not.toHaveBeenCalled();
    });

    it('pide el tablero sin permitir una asignación IA nueva (permitirIa: false)', async () => {
      // Bug real ya arreglado una vez en TableroService.aplicarAccion: sin
      // esto, un clic de edición de texto puede gatillar una pasada real del
      // AsignadorIaService (timeout de 60s) cada vez que cambia el pool de
      // espacios libres — la misma llamada a OpenAI que este endpoint existe
      // para evitar, solo que del lado del asignador de notas.
      await service.leer(paginaId, 1);

      expect(obtenerTablero).toHaveBeenCalledWith(
        paginaId,
        expect.objectContaining({ permitirIa: false }),
      );
    });

    it('404 si la posición no existe en el template', async () => {
      await expect(service.leer(paginaId, 99)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('404 si el espacio no tiene nota asignada', async () => {
      await expect(service.leer(paginaId, 2)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('editar', () => {
    it('pide el tablero sin permitir una asignación IA nueva (permitirIa: false)', async () => {
      await service.editar(paginaId, 1, { titulo: 'Titular nuevo a mano' });

      expect(obtenerTablero).toHaveBeenCalledWith(
        paginaId,
        expect.objectContaining({ permitirIa: false }),
      );
    });

    it('guarda el campo y lo devuelve con origen manual', async () => {
      const resultado = await service.editar(paginaId, 1, {
        titulo: 'Titular nuevo a mano',
      });

      expect(borradorFindOneAndUpdate).toHaveBeenCalledTimes(1);
      const [filtro, update, opciones] = borradorFindOneAndUpdate.mock
        .calls[0] as [
        Record<string, unknown>,
        { $set: { textos_editados: unknown } },
        Record<string, unknown>,
      ];
      expect(filtro).toEqual({
        pagina_id: new Types.ObjectId(paginaId),
        fecha: FECHA_EDICION,
      });
      expect(update.$set.textos_editados).toEqual([
        {
          posicion: 1,
          nota_prensa_id: new Types.ObjectId(notaId),
          campos: { titulo: 'Titular nuevo a mano' },
        },
      ]);
      expect(opciones).toEqual({ upsert: true, setDefaultsOnInsert: true });

      const titulo = resultado.campos.find((c) => c.clave === 'titulo');
      expect(titulo).toEqual({
        clave: 'titulo',
        tipo: 'texto',
        valor: 'Titular nuevo a mano',
        min: 54,
        max: 66,
        origen: 'manual',
      });
    });

    it('400 con el largo y el máximo si el texto se pasa', async () => {
      const textoDemasiadoLargo = 'X'.repeat(67); // máximo del slot 1 es 66

      await expect(
        service.editar(paginaId, 1, { titulo: textoDemasiadoLargo }),
      ).rejects.toThrow(BadRequestException);
      try {
        await service.editar(paginaId, 1, { titulo: textoDemasiadoLargo });
      } catch (error) {
        expect((error as Error).message).toContain('67');
        expect((error as Error).message).toContain('66');
      }

      // La segunda mitad, la que se olvida: no se escribe nada en el borrador.
      expect(borradorFindOneAndUpdate).not.toHaveBeenCalled();
    });

    it('una clave ausente deja ese campo como estaba', async () => {
      borradorFindOne.mockImplementation(() => ({
        exec: jest.fn().mockResolvedValue(
          borradorDoc({
            titulo: 'Titular ya editado',
            cuerpo: ['Párrafo ya editado 1', 'Párrafo ya editado 2'],
          }),
        ),
      }));

      const resultado = await service.editar(paginaId, 1, {
        titulo: 'Titular corregido de nuevo',
      });

      const [, update] = borradorFindOneAndUpdate.mock.calls[0] as [
        unknown,
        { $set: { textos_editados: unknown } },
      ];
      expect(update.$set.textos_editados).toEqual([
        {
          posicion: 1,
          nota_prensa_id: new Types.ObjectId(notaId),
          campos: {
            titulo: 'Titular corregido de nuevo',
            cuerpo: ['Párrafo ya editado 1', 'Párrafo ya editado 2'],
          },
        },
      ]);

      const cuerpo = resultado.campos.find((c) => c.clave === 'cuerpo');
      expect(cuerpo?.origen).toBe('manual');
      expect(cuerpo?.valor).toEqual([
        'Párrafo ya editado 1',
        'Párrafo ya editado 2',
      ]);
    });

    it('null borra la edición de ese campo', async () => {
      // Único campo editado era "titulo": al borrarlo con null, la entrada
      // entera de la nota queda vacía y se elimina del array.
      borradorFindOne.mockImplementation(() => ({
        exec: jest
          .fn()
          .mockResolvedValue(borradorDoc({ titulo: 'Titular ya editado' })),
      }));

      const resultado = await service.editar(paginaId, 1, { titulo: null });

      const [, update] = borradorFindOneAndUpdate.mock.calls[0] as [
        unknown,
        { $set: { textos_editados: unknown } },
      ];
      expect(update.$set.textos_editados).toEqual([]);

      // Vuelve a la IA.
      const titulo = resultado.campos.find((c) => c.clave === 'titulo');
      expect(titulo?.origen).toBe('automatico');
      expect(titulo?.valor).toBe('Titulo redactado por la IA');
    });

    it('marca requiere_rearmado cuando la edición ya está armada', async () => {
      await service.editar(paginaId, 1, { titulo: 'Titular nuevo' });

      expect(programarSiHaceFalta).toHaveBeenCalledTimes(1);
      expect(programarSiHaceFalta).toHaveBeenCalledWith(paginaId);
    });
  });
});
