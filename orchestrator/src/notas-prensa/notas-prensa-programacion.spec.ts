import { BadRequestException, ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { RenderEventsGateway } from '../events/render-events.gateway';
import { Pagina } from '../paginas/pagina.schema';
import { WordpressClient } from '../wordpress-publish/wordpress-client';
import { WordpressPublishQueueService } from '../wordpress-publish/wordpress-publish-queue.service';
import { DestinoWordpress } from './destino-wordpress.schema';
import { NotaPrensa } from './nota-prensa.schema';
import { NotasPrensaService } from './notas-prensa.service';
import { cifrar } from '../paginas/wordpress-credenciales.util';

const usuario = { sub: 'u1', email: 'a@b.c', rol: 'regular' as const, permisos: ['prensa' as const] };
const enHoras = (h: number) => new Date(Date.now() + h * 3_600_000);

describe('NotasPrensaService — programación', () => {
  let service: NotasPrensaService;
  const enqueue = jest.fn();
  const emitir = jest.fn();
  const paginas = [0, 1, 2].map(() => ({
    _id: new Types.ObjectId(),
    nombre: 'Medio',
    wordpress_url: 'https://x.bo',
  }));
  const nota = { _id: new Types.ObjectId(), id: 'n1', usuario_id: new Types.ObjectId() };
  const destinoCreate = jest.fn();
  const notaCreate = jest.fn(async (doc) => ({ ...doc, ...nota }));
  const destinoFindExec = jest.fn();
  const destinoFindOneAndUpdate = jest.fn();
  const destinoCountExec = jest.fn();
  const destinoCountDocuments = jest.fn(() => ({ exec: destinoCountExec }));
  const notaUpdateOne = jest.fn(() => ({ exec: async () => undefined }));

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
        estado: update.$set.estado,
        programado_para: update.$set.programado_para,
      }),
    }));
    const moduleRef = await Test.createTestingModule({
      providers: [
        NotasPrensaService,
        {
          provide: getModelToken(NotaPrensa.name),
          useValue: {
            create: notaCreate,
            findById: jest.fn(() => ({ exec: async () => nota })),
            updateOne: notaUpdateOne,
          },
        },
        {
          provide: getModelToken(DestinoWordpress.name),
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
        {
          provide: getModelToken(Pagina.name),
          useValue: { find: jest.fn(() => ({ exec: async () => paginas })) },
        },
        { provide: WordpressPublishQueueService, useValue: { enqueue } },
        { provide: WordpressClient, useValue: {} },
        { provide: ConfigService, useValue: { get: () => undefined } },
        { provide: RenderEventsGateway, useValue: { emitirCambioNotaWordpress: emitir } },
      ],
    }).compile();
    service = moduleRef.get(NotasPrensaService);
  });

  const datosBase = () => ({
    usuarioId: new Types.ObjectId().toString(),
    titulo: 'T',
    cuerpo: 'C',
    imagenesPaths: ['/tmp/a.jpg'],
    categoriaSlug: 'noticias',
    paginasIds: paginas.map((p) => p._id.toString()),
  });

  it('con ventana, los destinos nacen programados dentro de ella y no se encolan', async () => {
    const inicio = enHoras(1);
    const fin = enHoras(2);

    await service.crear({ ...datosBase(), ventana: { inicio, fin } });

    expect(enqueue).not.toHaveBeenCalled();
    expect(destinoCreate).toHaveBeenCalledTimes(3);
    const ids = new Set<string>();
    for (const [doc] of destinoCreate.mock.calls) {
      expect(doc.estado).toBe('programado');
      expect(doc.programado_para.getTime()).toBeGreaterThanOrEqual(inicio.getTime());
      expect(doc.programado_para.getTime()).toBeLessThanOrEqual(fin.getTime());
      ids.add(doc.programacion_id);
    }
    expect(ids.size).toBe(1);
  });

  it('sin ventana se publica al instante como siempre', async () => {
    await service.crear(datosBase());

    expect(enqueue).toHaveBeenCalledTimes(3);
    expect(destinoCreate.mock.calls[0][0].estado).toBe('pendiente');
  });

  it('una ventana inválida es un 400 y no crea la nota', async () => {
    await expect(
      service.crear({ ...datosBase(), ventana: { inicio: enHoras(-1), fin: enHoras(1) } }),
    ).rejects.toThrow(BadRequestException);
    expect(destinoCreate).not.toHaveBeenCalled();
    expect(notaCreate).not.toHaveBeenCalled();
  });

  it('reprogramar mueve solo los que siguen programados', async () => {
    // ids reales: asignarHorarios los convierte con new Types.ObjectId(id).
    const ids = [new Types.ObjectId(), new Types.ObjectId()];
    destinoFindExec.mockResolvedValue([
      { _id: ids[0], id: ids[0].toString(), pagina_id: paginas[0]._id },
      { _id: ids[1], id: ids[1].toString(), pagina_id: paginas[1]._id },
    ]);

    const programados = await service.programar(nota._id.toString(), usuario, { inicio: enHoras(3), fin: enHoras(4) });

    expect(programados).toHaveLength(2);
    expect(destinoFindOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ estado: { $in: ['programado'] } }),
      expect.anything(),
      { new: true },
    );
    expect(emitir).toHaveBeenCalledTimes(2);
  });

  it('reprogramar una nota sin programados es un 409', async () => {
    destinoFindExec.mockResolvedValue([]);
    await expect(
      service.programar(nota._id.toString(), usuario, { inicio: enHoras(3), fin: enHoras(4) }),
    ).rejects.toThrow(ConflictException);
  });

  it('cancelar deja los programados en despublicado', async () => {
    destinoFindExec.mockResolvedValue([{ _id: new Types.ObjectId() }]);
    destinoCountExec.mockResolvedValue(0);

    const cancelados = await service.cancelarProgramacion(nota._id.toString(), usuario);

    expect(cancelados).toHaveLength(1);
    expect(cancelados[0].estado).toBe('despublicado');
  });

  it('cancelar todo lo programado deja la nota completo', async () => {
    destinoFindExec.mockResolvedValue([{ _id: new Types.ObjectId() }]);
    destinoCountExec.mockResolvedValue(0);

    await service.cancelarProgramacion(nota._id.toString(), usuario);

    expect(destinoCountDocuments).toHaveBeenCalledWith({
      nota_id: nota._id,
      estado: { $in: ['pendiente', 'publicando', 'programado'] },
    });
    expect(notaUpdateOne).toHaveBeenCalledWith({ _id: nota._id }, { estado_general: 'completo' });
  });

  it('cancelar con un destino todavía pendiente deja la nota procesando', async () => {
    destinoFindExec.mockResolvedValue([{ _id: new Types.ObjectId() }]);
    destinoCountExec.mockResolvedValue(1);

    await service.cancelarProgramacion(nota._id.toString(), usuario);

    expect(notaUpdateOne).not.toHaveBeenCalled();
  });

  it('eliminar cancela los programados ANTES del primer borrado remoto', async () => {
    const programadoId = new Types.ObjectId();
    // 1ª lectura: candidatos a cancelar; 2ª: los destinos para el fan-out.
    destinoFindExec
      .mockResolvedValueOnce([{ _id: programadoId }])
      .mockResolvedValueOnce([{ pagina_id: paginas[0]._id, estado: 'publicado', wp_post_id: 42 }]);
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
    const borrarPost = jest.fn().mockResolvedValue(undefined);
    interno.wordpressClient.borrarPost = borrarPost;
    interno.destinoWordpressModel.deleteMany = jest.fn(() => ({ exec: async () => undefined }));
    interno.notaPrensaModel.deleteOne = jest.fn(() => ({ exec: async () => undefined }));

    await service.eliminar(nota._id.toString(), usuario);

    expect(destinoFindOneAndUpdate).toHaveBeenCalledWith(
      { _id: programadoId, estado: 'programado' },
      expect.objectContaining({ $set: { estado: 'despublicado' } }),
      { new: true },
    );
    expect(borrarPost).toHaveBeenCalledTimes(1);
    expect(destinoFindOneAndUpdate.mock.invocationCallOrder[0]).toBeLessThan(
      borrarPost.mock.invocationCallOrder[0],
    );
  });

  it('publicar ahora encola el destino reclamado', async () => {
    const destinoId = new Types.ObjectId().toString();
    destinoFindOneAndUpdate.mockReturnValueOnce({
      exec: async () => ({ id: destinoId, estado: 'pendiente', pagina_id: new Types.ObjectId() }),
    });

    await service.publicarAhora(nota._id.toString(), destinoId, usuario);

    expect(enqueue).toHaveBeenCalledWith(destinoId);
  });

  it('publicar ahora un destino que ya no está programado es un 409', async () => {
    destinoFindOneAndUpdate.mockReturnValueOnce({ exec: async () => null });
    await expect(
      service.publicarAhora(nota._id.toString(), new Types.ObjectId().toString(), usuario),
    ).rejects.toThrow(ConflictException);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('editar una nota no adelanta los programados', async () => {
    // actualizar() lee los destinos y re-encola solo los publicados.
    const destinoModel = (service as unknown as { destinoWordpressModel: { find: jest.Mock; updateMany: jest.Mock } }).destinoWordpressModel;
    destinoModel.updateMany = jest.fn(() => ({ exec: async () => undefined }));
    destinoFindExec.mockResolvedValue([{ id: 'p1', estado: 'programado', save: jest.fn() }]);
    (nota as Record<string, unknown>).save = jest.fn();

    await service.actualizar(nota._id.toString(), usuario, { titulo: 'otro' });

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

    emitirCambio(destinoEn('programado'), nota);
    emitirCambio(destinoEn('despublicado'), nota);

    expect(emitir.mock.calls[0][0].programadoPara).toBe(hora.toISOString());
    expect(emitir.mock.calls[1][0].programadoPara).toBeUndefined();
  });
});
