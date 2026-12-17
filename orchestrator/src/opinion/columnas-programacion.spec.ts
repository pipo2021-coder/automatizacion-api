import { BadRequestException, ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { RenderEventsGateway } from '../events/render-events.gateway';
import { OpinionPublishQueueService } from '../opinion-publish/opinion-publish-queue.service';
import { Pagina } from '../paginas/pagina.schema';
import { WordpressClient } from '../wordpress-publish/wordpress-client';
import { Columna } from './columna.schema';
import { Columnista } from './columnista.schema';
import { ColumnasService } from './columnas.service';
import { DestinoColumna } from './destino-columna.schema';
import { cifrar } from '../paginas/wordpress-credenciales.util';

const enHoras = (h: number) => new Date(Date.now() + h * 3_600_000);

describe('ColumnasService — programación', () => {
  let service: ColumnasService;
  const enqueue = jest.fn();
  const emitir = jest.fn();
  const paginas = [0, 1].map(() => ({ _id: new Types.ObjectId(), nombre: 'M', wordpress_url: 'https://x.bo' }));
  const columna = { _id: new Types.ObjectId(), id: 'c1', usuario_id: new Types.ObjectId() };
  const destinoCreate = jest.fn();
  const columnaCreate = jest.fn(async (doc) => ({ ...doc, ...columna }));
  const destinoFindExec = jest.fn();
  const destinoFindOneAndUpdate = jest.fn();
  const destinoCountExec = jest.fn();
  const destinoCountDocuments = jest.fn(() => ({ exec: destinoCountExec }));
  const columnaUpdateOne = jest.fn(() => ({ exec: async () => undefined }));

  beforeEach(async () => {
    jest.clearAllMocks();
    // clearAllMocks no vacía las colas de mock*Once: sin esto un test que deja
    // una lectura sin consumir contamina al siguiente.
    destinoFindExec.mockReset();
    destinoCountExec.mockReset();
    destinoCreate.mockImplementation(async (doc) => ({ ...doc, id: new Types.ObjectId().toString() }));
    destinoFindOneAndUpdate.mockImplementation((filtro, update) => ({
      exec: async () => ({
        _id: filtro._id,
        id: String(filtro._id),
        pagina_id: new Types.ObjectId(),
        ...update.$set,
      }),
    }));
    const moduleRef = await Test.createTestingModule({
      providers: [
        ColumnasService,
        {
          provide: getModelToken(Columna.name),
          useValue: {
            create: columnaCreate,
            findById: jest.fn(() => ({ exec: async () => columna })),
            updateOne: columnaUpdateOne,
          },
        },
        {
          provide: getModelToken(DestinoColumna.name),
          useValue: {
            create: destinoCreate,
            find: jest.fn(() => ({
              exec: destinoFindExec,
              select: () => ({ lean: () => ({ exec: destinoFindExec }) }),
            })),
            findOneAndUpdate: destinoFindOneAndUpdate,
            countDocuments: destinoCountDocuments,
          },
        },
        { provide: getModelToken(Pagina.name), useValue: { find: jest.fn(() => ({ exec: async () => paginas })) } },
        {
          provide: getModelToken(Columnista.name),
          useValue: {
            findById: jest.fn(() => ({ exec: async () => ({ _id: new Types.ObjectId(), activo: true, nombre: 'Ana' }) })),
          },
        },
        { provide: OpinionPublishQueueService, useValue: { enqueue } },
        { provide: WordpressClient, useValue: {} },
        { provide: ConfigService, useValue: { get: () => undefined } },
        { provide: RenderEventsGateway, useValue: { emitirCambioColumna: emitir } },
      ],
    }).compile();
    service = moduleRef.get(ColumnasService);
  });

  const datos = () => ({
    usuarioId: new Types.ObjectId().toString(),
    columnistaId: new Types.ObjectId().toString(),
    titulo: 'Título',
    cuerpoHtml: '<p>Cuerpo</p>',
    paginasIds: paginas.map((p) => p._id.toString()),
  });

  it('con ventana, los destinos nacen programados y no se encolan', async () => {
    await service.crear({ ...datos(), ventana: { inicio: enHoras(1), fin: enHoras(2) } });

    expect(enqueue).not.toHaveBeenCalled();
    for (const [doc] of destinoCreate.mock.calls) {
      expect(doc.estado).toBe('programado');
      expect(doc.programado_para).toBeInstanceOf(Date);
    }
  });

  it('una ventana inválida es un 400 y no crea la columna', async () => {
    await expect(
      service.crear({ ...datos(), ventana: { inicio: enHoras(-1), fin: enHoras(1) } }),
    ).rejects.toThrow(BadRequestException);
    expect(destinoCreate).not.toHaveBeenCalled();
    expect(columnaCreate).not.toHaveBeenCalled();
  });

  it('reprogramar una columna sin programados es un 409', async () => {
    destinoFindExec.mockResolvedValue([]);
    await expect(service.programar(columna._id.toString(), { inicio: enHoras(3), fin: enHoras(4) })).rejects.toThrow(
      ConflictException,
    );
  });

  it('cancelar deja los programados en despublicado', async () => {
    destinoFindExec.mockResolvedValue([{ _id: new Types.ObjectId() }]);
    destinoCountExec.mockResolvedValue(0);
    const cancelados = await service.cancelarProgramacion(columna._id.toString());
    expect(cancelados[0].estado).toBe('despublicado');
    expect(emitir).toHaveBeenCalledTimes(1);
  });

  it('cancelar todo lo programado deja la columna completo', async () => {
    destinoFindExec.mockResolvedValue([{ _id: new Types.ObjectId() }]);
    destinoCountExec.mockResolvedValue(0);

    await service.cancelarProgramacion(columna._id.toString());

    expect(destinoCountDocuments).toHaveBeenCalledWith({
      columna_id: columna._id,
      estado: { $in: ['pendiente', 'publicando', 'programado'] },
    });
    expect(columnaUpdateOne).toHaveBeenCalledWith({ _id: columna._id }, { estado_general: 'completo' });
  });

  it('cancelar con un destino todavía pendiente deja la columna procesando', async () => {
    destinoFindExec.mockResolvedValue([{ _id: new Types.ObjectId() }]);
    destinoCountExec.mockResolvedValue(1);

    await service.cancelarProgramacion(columna._id.toString());

    expect(columnaUpdateOne).not.toHaveBeenCalled();
  });

  it('eliminar cancela los programados ANTES del primer borrado remoto', async () => {
    const programadoId = new Types.ObjectId();
    // 1ª lectura: candidatos a cancelar; 2ª: los destinos para el fan-out.
    destinoFindExec
      .mockResolvedValueOnce([{ _id: programadoId }])
      .mockResolvedValueOnce([{ _id: new Types.ObjectId(), pagina_id: paginas[0]._id, estado: 'publicado', wp_post_id: 42 }]);
    const interno = service as unknown as Record<string, Record<string, unknown>>;
    const clave = '0'.repeat(64);
    interno.configService.get = () => clave;
    interno.paginaModel.findById = jest.fn(() => ({
      exec: async () => ({
        wordpress_url: 'https://x.bo',
        wordpress_usuario: 'admin',
        wordpress_app_password_cifrado: cifrar('p', clave),
      }),
    }));
    const borrarPostDeTipo = jest.fn().mockResolvedValue(undefined);
    interno.wordpressClient.borrarPostDeTipo = borrarPostDeTipo;
    interno.destinoColumnaModel.deleteMany = jest.fn(() => ({ exec: async () => undefined }));
    interno.columnaModel.deleteOne = jest.fn(() => ({ exec: async () => undefined }));

    await service.eliminar(columna._id.toString());

    expect(destinoFindOneAndUpdate).toHaveBeenCalledWith(
      { _id: programadoId, estado: 'programado' },
      expect.objectContaining({ $set: { estado: 'despublicado' } }),
      { new: true },
    );
    expect(borrarPostDeTipo).toHaveBeenCalledTimes(1);
    expect(destinoFindOneAndUpdate.mock.invocationCallOrder[0]).toBeLessThan(
      borrarPostDeTipo.mock.invocationCallOrder[0],
    );
  });

  it('publicar ahora encola el reclamado; si ya no está programado, 409 sin encolar', async () => {
    const destinoId = new Types.ObjectId().toString();
    await service.publicarAhora(columna._id.toString(), destinoId);
    expect(enqueue).toHaveBeenCalledWith(destinoId);

    enqueue.mockClear();
    destinoFindOneAndUpdate.mockReturnValueOnce({ exec: async () => null });
    await expect(service.publicarAhora(columna._id.toString(), destinoId)).rejects.toThrow(ConflictException);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('emite programadoPara solo mientras el destino sigue programado', () => {
    const hora = new Date('2026-09-23T22:00:00Z');
    const emitirCambio = (service as unknown as {
      emitirCambioDestino: (d: unknown, e: unknown) => void;
    }).emitirCambioDestino.bind(service);
    const destinoEn = (estado: string) => ({
      id: 'd1',
      pagina_id: new Types.ObjectId(),
      estado,
      programado_para: hora,
    });

    emitirCambio(destinoEn('programado'), columna);
    emitirCambio(destinoEn('despublicado'), columna);

    expect(emitir.mock.calls[0][0].programadoPara).toBe(hora.toISOString());
    expect(emitir.mock.calls[1][0].programadoPara).toBeUndefined();
  });
});
