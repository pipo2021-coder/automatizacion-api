import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { RenderJob } from '../trabajos/render-job.schema';
import { Destino } from './destino.schema';
import { ProgramacionMetaService } from './programacion-meta.service';
import { PublicacionesService } from './publicaciones.service';

const usuario = { sub: 'u1', email: 'a@b.c', rol: 'regular' as const, permisos: ['render' as const] };
const enHoras = (h: number) => new Date(Date.now() + h * 3_600_000);

function destinoDoc(estado = 'borrador', incluido = true) {
  const _id = new Types.ObjectId();
  return { _id, id: _id.toString(), estado, incluido, pagina_id: new Types.ObjectId(), render_id: new Types.ObjectId() };
}

describe('ProgramacionMetaService', () => {
  let service: ProgramacionMetaService;
  const trabajo = { _id: new Types.ObjectId(), id: 't1' };
  const publicaciones = {
    verificarOwnership: jest.fn(),
    verificarOwnershipPorDestino: jest.fn(),
    emitirCambio: jest.fn(),
  };
  const destinoFindExec = jest.fn();
  const destinoFindOneAndUpdate = jest.fn();
  const destinoModel = {
    find: jest.fn(() => ({ exec: destinoFindExec, select: () => ({ lean: () => ({ exec: destinoFindExec }) }) })),
    findOneAndUpdate: destinoFindOneAndUpdate,
  };
  const renderJobModel = {
    find: jest.fn(() => ({ exec: async () => [{ _id: new Types.ObjectId() }] })),
    findById: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    publicaciones.verificarOwnership.mockResolvedValue(trabajo);
    // Devuelve el doc "actualizado" con los campos del $set, como haría Mongo.
    destinoFindOneAndUpdate.mockImplementation((filtro, update) => ({
      exec: async () => ({ _id: filtro._id, id: String(filtro._id), ...update.$set }),
    }));
    const moduleRef = await Test.createTestingModule({
      providers: [
        ProgramacionMetaService,
        { provide: PublicacionesService, useValue: publicaciones },
        { provide: getModelToken(Destino.name), useValue: destinoModel },
        { provide: getModelToken(RenderJob.name), useValue: renderJobModel },
        { provide: ConfigService, useValue: { get: () => undefined } },
      ],
    }).compile();
    service = moduleRef.get(ProgramacionMetaService);
  });

  it('programa todos los borradores incluidos del trabajo dentro de la ventana y emite cada cambio', async () => {
    const destinos = [destinoDoc(), destinoDoc(), destinoDoc('programado')];
    destinoFindExec.mockResolvedValue(destinos);
    const inicio = enHoras(1);
    const fin = enHoras(3);

    const programados = await service.programarTrabajo('t1', usuario, { inicio, fin });

    expect(destinoModel.find).toHaveBeenCalledWith(
      expect.objectContaining({ estado: { $in: ['borrador', 'programado'] }, incluido: true }),
    );
    expect(programados).toHaveLength(3);
    for (const d of programados as Array<{ programado_para: Date; estado: string }>) {
      expect(d.estado).toBe('programado');
      expect(d.programado_para.getTime()).toBeGreaterThanOrEqual(inicio.getTime());
      expect(d.programado_para.getTime()).toBeLessThanOrEqual(fin.getTime());
    }
    expect(publicaciones.emitirCambio).toHaveBeenCalledTimes(3);
  });

  it('sin destinos programables es un 409', async () => {
    destinoFindExec.mockResolvedValue([]);
    await expect(
      service.programarTrabajo('t1', usuario, { inicio: enHoras(1), fin: enHoras(2) }),
    ).rejects.toThrow(ConflictException);
  });

  it('una ventana inválida es un 400 y no toca ningún destino', async () => {
    destinoFindExec.mockResolvedValue([destinoDoc()]);
    await expect(
      service.programarTrabajo('t1', usuario, { inicio: new Date(Date.now() + 1000), fin: enHoras(1) }),
    ).rejects.toThrow(BadRequestException);
    expect(destinoFindOneAndUpdate).not.toHaveBeenCalled();
  });

  it('programar un destino a una hora exacta', async () => {
    const d = destinoDoc();
    publicaciones.verificarOwnershipPorDestino.mockResolvedValue({ destino: d, trabajo });
    const fecha = enHoras(2);

    const programado = (await service.programarDestino('t1', d.id, usuario, fecha)) as unknown as {
      programado_para: Date;
    };

    expect(programado.programado_para).toEqual(fecha);
  });

  it('programar un destino que ya salió (pendiente) es un 409', async () => {
    publicaciones.verificarOwnershipPorDestino.mockResolvedValue({
      destino: destinoDoc('pendiente'),
      trabajo,
    });
    await expect(service.programarDestino('t1', 'x', usuario, enHoras(1))).rejects.toThrow(
      ConflictException,
    );
  });

  it('programar un destino excluido es un 400', async () => {
    publicaciones.verificarOwnershipPorDestino.mockResolvedValue({
      destino: destinoDoc('borrador', false),
      trabajo,
    });
    await expect(service.programarDestino('t1', 'x', usuario, enHoras(1))).rejects.toThrow(
      BadRequestException,
    );
  });

  it('cancelar un destino lo devuelve a borrador', async () => {
    const d = destinoDoc('programado');
    publicaciones.verificarOwnershipPorDestino.mockResolvedValue({ destino: d, trabajo });
    destinoFindExec.mockResolvedValue([{ _id: d._id }]);

    const cancelado = await service.cancelarDestino('t1', d.id, usuario);

    expect((cancelado as unknown as { estado: string }).estado).toBe('borrador');
    expect(publicaciones.emitirCambio).toHaveBeenCalledTimes(1);
  });

  it('cancelar un destino que ya no está programado es un 409', async () => {
    const d = destinoDoc('pendiente');
    publicaciones.verificarOwnershipPorDestino.mockResolvedValue({ destino: d, trabajo });
    destinoFindExec.mockResolvedValue([]);
    await expect(service.cancelarDestino('t1', d.id, usuario)).rejects.toThrow(ConflictException);
  });

  it('programar un render de OTRO trabajo es un 404 y no toca destinos', async () => {
    const renderId = new Types.ObjectId();
    renderJobModel.findById.mockReturnValue({
      exec: async () => ({ _id: renderId, trabajo_id: new Types.ObjectId() }),
    });

    await expect(
      service.programarRender('t1', renderId.toString(), usuario, { inicio: enHoras(1), fin: enHoras(2) }),
    ).rejects.toThrow(NotFoundException);
    expect(destinoModel.find).not.toHaveBeenCalled();
    expect(destinoFindOneAndUpdate).not.toHaveBeenCalled();
  });

  it('cancelar el trabajo devuelve a borrador solo los programados de sus renders y emite los que ganó', async () => {
    const renderA = new Types.ObjectId();
    const renderB = new Types.ObjectId();
    renderJobModel.find.mockReturnValueOnce({ exec: async () => [{ _id: renderA }, { _id: renderB }] });
    const ganado = new Types.ObjectId();
    const perdido = new Types.ObjectId();
    destinoFindExec.mockResolvedValue([{ _id: ganado }, { _id: perdido }]);
    // El segundo ya lo soltó el liberador: el update condicionado no matchea.
    destinoFindOneAndUpdate
      .mockImplementationOnce((filtro, update) => ({
        exec: async () => ({ _id: filtro._id, id: String(filtro._id), ...update.$set }),
      }))
      .mockImplementationOnce(() => ({ exec: async () => null }));

    const cancelados = await service.cancelarTrabajo('t1', usuario);

    expect(renderJobModel.find).toHaveBeenCalledWith({ trabajo_id: trabajo._id });
    expect(destinoModel.find).toHaveBeenCalledWith({
      render_id: { $in: [renderA, renderB] },
      estado: 'programado',
    });
    expect(destinoFindOneAndUpdate).toHaveBeenCalledWith(
      { _id: ganado, estado: 'programado' },
      expect.objectContaining({ $set: { estado: 'borrador' } }),
      { new: true },
    );
    expect(cancelados).toHaveLength(1);
    expect((cancelados[0] as unknown as { estado: string }).estado).toBe('borrador');
    expect(publicaciones.emitirCambio).toHaveBeenCalledTimes(1);
    expect(publicaciones.emitirCambio).toHaveBeenCalledWith(cancelados[0], trabajo);
  });
});
