import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { ConfigService } from '@nestjs/config';
import { Types } from 'mongoose';
import { RearmadoService } from './rearmado.service';
import { EnvioService } from './envio.service';
import { EdicionService } from './edicion.service';
import { Portada } from './portada.schema';

describe('RearmadoService', () => {
  let service: RearmadoService;

  const rearmar = jest.fn();
  const portadaFindOne = jest.fn();
  const portadaUpdateOne = jest.fn();
  const enPreparacion = jest.fn();
  const paginaId = new Types.ObjectId();
  const portadaId = new Types.ObjectId();
  const FECHA_EDICION = '2026-08-12';
  let portadaDeManana: Record<string, unknown> | null;

  const DEMORA_MS = 1000;

  beforeEach(async () => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    portadaDeManana = { _id: portadaId, pagina_id: paginaId, estado: 'generada' };
    rearmar.mockResolvedValue({ estado: 'generada' });
    portadaFindOne.mockImplementation(() => ({
      exec: jest.fn().mockImplementation(async () => portadaDeManana),
    }));
    portadaUpdateOne.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue(undefined) }));
    enPreparacion.mockResolvedValue(FECHA_EDICION);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RearmadoService,
        { provide: EnvioService, useValue: { rearmar } },
        { provide: EdicionService, useValue: { enPreparacion } },
        {
          provide: ConfigService,
          useValue: { get: (k: string) => (k === 'PORTADAS_REARMADO_DEMORA_MS' ? String(DEMORA_MS) : undefined) },
        },
        {
          provide: getModelToken(Portada.name),
          useValue: { findOne: portadaFindOne, updateOne: portadaUpdateOne },
        },
      ],
    }).compile();

    service = module.get(RearmadoService);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  // El bug de la madrugada: pasada la medianoche la edición en preparación es
  // la de HOY (armada anoche, todavía sin salir). Buscando la de mañana no se
  // encontraba nada y los cambios no llegaban a la portada de las 06:00.
  it('busca la portada de la edición en preparación, no la de mañana', async () => {
    await service.programarSiHaceFalta(String(paginaId));

    expect(enPreparacion).toHaveBeenCalledWith(String(paginaId));
    expect(portadaFindOne).toHaveBeenCalledWith(
      expect.objectContaining({ fecha: FECHA_EDICION, estado: { $in: ['generada', 'error'] } }),
    );
  });

  it('sin edición de mañana armada no marca nada ni programa rearmado', async () => {
    portadaDeManana = null;

    await service.programarSiHaceFalta(String(paginaId));
    jest.advanceTimersByTime(DEMORA_MS * 3);

    expect(portadaUpdateOne).not.toHaveBeenCalled();
    expect(rearmar).not.toHaveBeenCalled();
  });

  it('con la edición ya armada marca requiere_rearmado y rearma tras la demora', async () => {
    await service.programarSiHaceFalta(String(paginaId));

    expect(portadaUpdateOne).toHaveBeenCalledWith(
      { _id: portadaId },
      { $set: { requiere_rearmado: true } },
    );
    // Todavía no: la demora existe justo para no rearmar en cada arrastre.
    expect(rearmar).not.toHaveBeenCalled();

    jest.advanceTimersByTime(DEMORA_MS);
    expect(rearmar).toHaveBeenCalledWith(String(portadaId));
  });

  // Curar una portada son varios movimientos seguidos; cada rearmado cuesta
  // una pasada completa de OpenAI + jsreport (~70s). Una sesión de edición
  // tiene que costar UNO.
  it('varios cambios seguidos disparan un solo rearmado', async () => {
    await service.programarSiHaceFalta(String(paginaId));
    jest.advanceTimersByTime(DEMORA_MS / 2);
    await service.programarSiHaceFalta(String(paginaId));
    jest.advanceTimersByTime(DEMORA_MS / 2);
    await service.programarSiHaceFalta(String(paginaId));
    jest.advanceTimersByTime(DEMORA_MS);

    expect(rearmar).toHaveBeenCalledTimes(1);
  });

  it('un fallo del rearmado no rompe nada (la marca queda para el log del cron)', async () => {
    rearmar.mockRejectedValue(new Error('jsreport caído'));

    await service.programarSiHaceFalta(String(paginaId));
    jest.advanceTimersByTime(DEMORA_MS);
    await Promise.resolve();

    expect(rearmar).toHaveBeenCalled();
  });
});
