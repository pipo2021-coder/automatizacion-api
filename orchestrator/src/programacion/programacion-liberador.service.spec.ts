import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { RenderEventsGateway } from '../events/render-events.gateway';
import { Columna } from '../opinion/columna.schema';
import { DestinoColumna } from '../opinion/destino-columna.schema';
import { OpinionPublishQueueService } from '../opinion-publish/opinion-publish-queue.service';
import { DestinoWordpress } from '../notas-prensa/destino-wordpress.schema';
import { NotaPrensa } from '../notas-prensa/nota-prensa.schema';
import { Destino } from '../publicaciones/destino.schema';
import { PublishQueueService } from '../publish-queue/publish-queue.service';
import { RenderJob } from '../trabajos/render-job.schema';
import { Trabajo } from '../trabajos/trabajo.schema';
import { WordpressPublishQueueService } from '../wordpress-publish/wordpress-publish-queue.service';
import { ProgramacionLiberadorService } from './programacion-liberador.service';

const AHORA = new Date('2026-09-23T22:00:00Z');

// Devuelve los docs de `cola` de a uno por llamada a findOneAndUpdate, y null al final.
function modeloCon(cola: unknown[]) {
  const pendientes = [...cola];
  return {
    findOneAndUpdate: jest.fn(() => ({ exec: jest.fn().mockResolvedValue(pendientes.shift() ?? null) })),
    updateOne: jest.fn(() => ({ exec: jest.fn().mockResolvedValue({}) })),
  };
}

function destino(minutosAtraso: number, extra: Record<string, unknown> = {}) {
  const _id = new Types.ObjectId();
  return {
    _id,
    id: _id.toString(),
    estado: 'pendiente',
    pagina_id: new Types.ObjectId(),
    programado_para: new Date(AHORA.getTime() - minutosAtraso * 60_000),
    ...extra,
  };
}

describe('ProgramacionLiberadorService', () => {
  let encolarMeta: jest.Mock;
  let encolarWp: jest.Mock;
  let encolarColumna: jest.Mock;
  let emitirPublicacion: jest.Mock;

  async function crear(meta: unknown[], wp: unknown[], columnas: unknown[]) {
    encolarMeta = jest.fn().mockResolvedValue(undefined);
    encolarWp = jest.fn().mockResolvedValue(undefined);
    encolarColumna = jest.fn().mockResolvedValue(undefined);
    emitirPublicacion = jest.fn().mockResolvedValue(undefined);
    const trabajoId = new Types.ObjectId();
    const modulos = {
      destino: modeloCon(meta),
      wp: modeloCon(wp),
      columna: modeloCon(columnas),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        ProgramacionLiberadorService,
        { provide: getModelToken(Destino.name), useValue: modulos.destino },
        { provide: getModelToken(DestinoWordpress.name), useValue: modulos.wp },
        { provide: getModelToken(DestinoColumna.name), useValue: modulos.columna },
        {
          provide: getModelToken(RenderJob.name),
          useValue: { findById: () => ({ exec: async () => ({ trabajo_id: trabajoId }) }) },
        },
        {
          provide: getModelToken(Trabajo.name),
          useValue: {
            findById: () => ({
              exec: async () => ({ id: trabajoId.toString(), usuario_id: new Types.ObjectId() }),
            }),
          },
        },
        {
          provide: getModelToken(NotaPrensa.name),
          useValue: { findById: () => ({ select: () => ({ exec: async () => null }) }) },
        },
        {
          provide: getModelToken(Columna.name),
          useValue: { findById: () => ({ select: () => ({ exec: async () => null }) }) },
        },
        { provide: PublishQueueService, useValue: { enqueue: encolarMeta } },
        { provide: WordpressPublishQueueService, useValue: { enqueue: encolarWp } },
        { provide: OpinionPublishQueueService, useValue: { enqueue: encolarColumna } },
        {
          provide: RenderEventsGateway,
          useValue: {
            emitirCambioPublicacion: emitirPublicacion,
            emitirCambioNotaWordpress: jest.fn(),
            emitirCambioColumna: jest.fn(),
          },
        },
        { provide: ConfigService, useValue: { get: () => '20000' } },
      ],
    }).compile();
    return { service: moduleRef.get(ProgramacionLiberadorService), modulos };
  }

  it('libera los vencidos de las tres colecciones, cada uno a su cola, sin delay si están a tiempo', async () => {
    const m = destino(0, { render_id: new Types.ObjectId(), plataforma: 'facebook' });
    const w = destino(0, { nota_id: new Types.ObjectId() });
    const c = destino(0, { columna_id: new Types.ObjectId() });
    const { service } = await crear([m], [w], [c]);

    expect(await service.liberarVencidos(AHORA)).toBe(3);
    expect(encolarMeta).toHaveBeenCalledWith(m.id, 0);
    expect(encolarWp).toHaveBeenCalledWith(w.id, 0);
    expect(encolarColumna).toHaveBeenCalledWith(c.id, 0);
    expect(emitirPublicacion).toHaveBeenCalledWith(
      expect.objectContaining({ destinoId: m.id, estado: 'pendiente' }),
    );
  });

  it('escalona los atrasados (servidor caído) en vez de soltarlos todos juntos', async () => {
    const atrasados = [destino(30), destino(30), destino(30)].map((d) => ({
      ...d,
      nota_id: new Types.ObjectId(),
    }));
    const { service } = await crear([], atrasados, []);

    await service.liberarVencidos(AHORA);

    const delays = encolarWp.mock.calls.map(([, delay]) => delay as number);
    expect(delays[1]).toBeGreaterThanOrEqual(20000);
    expect(delays[2]).toBeGreaterThanOrEqual(40000);
    expect(delays[0]).toBeLessThan(20000);
  });

  it('el escalonado de atrasados sigue entre ticks: el tick siguiente arranca después del último slot', async () => {
    // 60 atrasados: el primer tick suelta 50 (tope), el segundo los 10 restantes.
    const muchos = Array.from({ length: 60 }, () => ({ ...destino(30), nota_id: new Types.ObjectId() }));
    const { service } = await crear([], muchos, []);

    await service.liberarVencidos(AHORA);
    const primerTick = encolarWp.mock.calls.map(([, delay]) => delay as number);
    expect(primerTick).toHaveLength(50);
    // Último slot del primer tick, en tiempo absoluto: AHORA + 49 × 20s (+ jitter).
    const ultimoSlotAbs = AHORA.getTime() + 49 * 20000;

    encolarWp.mockClear();
    const unMinutoDespues = new Date(AHORA.getTime() + 60_000);
    await service.liberarVencidos(unMinutoDespues);
    const segundoTick = encolarWp.mock.calls.map(([, delay]) => delay as number);
    expect(segundoTick).toHaveLength(10);

    // El primero del segundo tick sale un espaciado después del último slot
    // del primero, no desde 0 (que sería una segunda racha en paralelo).
    const primeroSegundoAbs = unMinutoDespues.getTime() + segundoTick[0];
    expect(primeroSegundoAbs).toBeGreaterThanOrEqual(ultimoSlotAbs + 20000);
    for (let i = 1; i < segundoTick.length; i++) {
      expect(segundoTick[i] - segundoTick[i - 1]).toBeGreaterThanOrEqual(20000 - 10000);
    }
  });

  it('pasado el último slot, un atrasado nuevo arranca desde ahora (no acumula delay viejo)', async () => {
    const primeros = [destino(30), destino(30)].map((d) => ({ ...d, nota_id: new Types.ObjectId() }));
    const { service, modulos } = await crear([], primeros, []);
    await service.liberarVencidos(AHORA);

    const tarde = new Date(AHORA.getTime() + 60 * 60_000);
    const otro = { ...destino(30), programado_para: new Date(tarde.getTime() - 30 * 60_000), nota_id: new Types.ObjectId() };
    modulos.wp.findOneAndUpdate
      .mockReturnValueOnce({ exec: jest.fn().mockResolvedValue(otro) })
      .mockReturnValueOnce({ exec: jest.fn().mockResolvedValue(null) });
    encolarWp.mockClear();
    await service.liberarVencidos(tarde);

    expect(encolarWp.mock.calls[0][1]).toBeLessThan(20000);
  });

  it('si el enqueue falla, lo devuelve a programado y deja esa colección para el tick siguiente', async () => {
    const a = { ...destino(0), nota_id: new Types.ObjectId() };
    const b = { ...destino(0), nota_id: new Types.ObjectId() };
    const { service, modulos } = await crear([], [a, b], []);
    encolarWp.mockRejectedValueOnce(new Error('redis caído'));

    expect(await service.liberarVencidos(AHORA)).toBe(0);
    expect(modulos.wp.updateOne).toHaveBeenCalledWith(
      { _id: a._id, estado: 'pendiente' },
      { $set: { estado: 'programado' } },
    );
    expect(modulos.wp.findOneAndUpdate).toHaveBeenCalledTimes(1);
  });

  it('respeta el tope de 50 por colección y por tick', async () => {
    const muchos = Array.from({ length: 60 }, () => ({ ...destino(0), nota_id: new Types.ObjectId() }));
    const { service } = await crear([], muchos, []);

    expect(await service.liberarVencidos(AHORA)).toBe(50);
  });
});
