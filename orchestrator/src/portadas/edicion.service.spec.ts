import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { ConfigService } from '@nestjs/config';
import { Types } from 'mongoose';
import { EdicionService } from './edicion.service';
import { Portada } from './portada.schema';

// Fechas ancladas: 2026-08-11 22:30 y 2026-08-12 00:48 en America/La_Paz
// (UTC-4) son el mismo turno de trabajo — el bug real que motivó este
// servicio fue que la segunda abría un tablero vacío.
const ANOCHE = new Date('2026-08-12T02:30:00Z');
const PASADA_MEDIANOCHE = new Date('2026-08-12T04:48:00Z');
const MANANA_TEMPRANO = new Date('2026-08-12T11:30:00Z'); // 07:30 en La Paz

describe('EdicionService', () => {
  let service: EdicionService;

  const portadaFindOne = jest.fn();
  const portadaSort = jest.fn();
  const paginaId = new Types.ObjectId();
  let portadaDelDia: Record<string, unknown> | null;

  beforeEach(async () => {
    jest.clearAllMocks();
    portadaDelDia = null;
    portadaFindOne.mockImplementation(() => ({ sort: portadaSort }));
    portadaSort.mockImplementation(() => ({
      exec: jest.fn().mockImplementation(() => Promise.resolve(portadaDelDia)),
    }));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EdicionService,
        {
          provide: ConfigService,
          useValue: {
            get: (k: string) =>
              k === 'PORTADAS_CRON_HORA' ? '06:00' : undefined,
          },
        },
        {
          provide: getModelToken(Portada.name),
          useValue: { findOne: portadaFindOne },
        },
      ],
    }).compile();

    service = module.get(EdicionService);
  });

  it('con la edición de hoy ya enviada, se prepara la de mañana', async () => {
    portadaDelDia = { estado: 'enviada' };

    expect(await service.enPreparacion(String(paginaId), ANOCHE)).toBe(
      '2026-08-12',
    );
  });

  // El bug: a las 00:48 la edición del 12 ya estaba armada y todavía no había
  // salido (sale 06:00). Es la MISMA que se venía curando a las 23:50.
  it('pasada la medianoche sigue siendo la misma edición mientras no salga', async () => {
    portadaDelDia = { estado: 'generada' };

    expect(
      await service.enPreparacion(String(paginaId), PASADA_MEDIANOCHE),
    ).toBe('2026-08-12');
  });

  it('una edición en error (falló el envío) sigue siendo la que se cura', async () => {
    portadaDelDia = { estado: 'error' };

    expect(await service.enPreparacion(String(paginaId), MANANA_TEMPRANO)).toBe(
      '2026-08-12',
    );
  });

  it('enviada a la mañana → el ciclo se reinicia sobre la edición siguiente', async () => {
    portadaDelDia = { estado: 'enviada' };

    expect(await service.enPreparacion(String(paginaId), MANANA_TEMPRANO)).toBe(
      '2026-08-13',
    );
  });

  // Sin portada del día no hay estado que mirar (la corrida nocturna falló, o
  // el medio se activó después): ahí sí decide el reloj contra la hora de
  // envío.
  it('sin portada del día: antes de la hora de envío se prepara la de hoy', async () => {
    expect(
      await service.enPreparacion(String(paginaId), PASADA_MEDIANOCHE),
    ).toBe('2026-08-12');
  });

  it('sin portada del día: pasada la hora de envío se prepara la de mañana', async () => {
    expect(await service.enPreparacion(String(paginaId), MANANA_TEMPRANO)).toBe(
      '2026-08-13',
    );
  });

  // Un envío forzado crea una SEGUNDA portada del mismo día; lo que dice si el
  // ciclo cerró es la última, no la primera.
  it('mira la última edición del día, no la primera', async () => {
    portadaDelDia = { estado: 'enviada' };

    await service.enPreparacion(String(paginaId), ANOCHE);

    expect(portadaFindOne).toHaveBeenCalledWith(
      expect.objectContaining({ fecha: '2026-08-11' }),
    );
    expect(portadaSort).toHaveBeenCalledWith({ numero_edicion: -1 });
  });
});
