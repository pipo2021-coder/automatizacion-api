import { Logger } from '@nestjs/common';
import { Types } from 'mongoose';
import { RenderEventsGateway } from './render-events.gateway';

describe('RenderEventsGateway', () => {
  let gateway: RenderEventsGateway;
  let loggerErrorSpy: jest.SpyInstance;
  const toMock = jest.fn();
  const emitMock = jest.fn();
  const joinMock = jest.fn();
  const disconnectMock = jest.fn();
  const emitClientMock = jest.fn();
  const verifyAsyncMock = jest.fn();
  const trabajoFindByIdExecMock = jest.fn();
  const trabajoFindExecMock = jest.fn();
  const renderJobCountDocumentsExecMock = jest.fn();
  const renderJobFindExecMock = jest.fn();
  const renderJobSelectMock = jest.fn(() => ({ exec: renderJobFindExecMock }));
  const renderJobFindMock = jest.fn(() => ({ select: renderJobSelectMock }));
  const destinoCountDocumentsExecMock = jest.fn();
  const destinoAggregateMock = jest.fn();

  const jwtServiceMock = { verifyAsync: verifyAsyncMock } as any;
  const trabajoModelMock = {
    findById: jest.fn(() => ({ exec: trabajoFindByIdExecMock })),
    find: jest.fn(() => ({ exec: trabajoFindExecMock })),
  } as any;
  const renderJobModelMock = {
    countDocuments: jest.fn(() => ({
      exec: renderJobCountDocumentsExecMock,
    })),
    find: renderJobFindMock,
  } as any;
  const destinoModelMock = {
    countDocuments: jest.fn(() => ({ exec: destinoCountDocumentsExecMock })),
    aggregate: destinoAggregateMock,
  } as any;

  beforeEach(() => {
    gateway = new RenderEventsGateway(
      jwtServiceMock,
      trabajoModelMock,
      renderJobModelMock,
      destinoModelMock,
    );
    gateway.server = { to: toMock } as any;
    toMock.mockReturnValue({ emit: emitMock });
    joinMock.mockClear();
    emitMock.mockClear();
    emitClientMock.mockClear();
    toMock.mockClear();
    disconnectMock.mockClear();
    verifyAsyncMock.mockReset();
    trabajoModelMock.findById.mockClear();
    trabajoFindByIdExecMock.mockReset();
    trabajoFindExecMock.mockReset().mockResolvedValue([]);
    renderJobModelMock.countDocuments.mockClear();
    renderJobCountDocumentsExecMock.mockReset();
    renderJobFindExecMock.mockReset().mockResolvedValue([]);
    renderJobFindMock.mockClear();
    renderJobSelectMock.mockClear();
    destinoCountDocumentsExecMock.mockReset();
    destinoAggregateMock.mockReset().mockResolvedValue([]);
    loggerErrorSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    loggerErrorSpy.mockRestore();
  });

  function client(overrides: Record<string, unknown> = {}) {
    return {
      handshake: { query: { trabajoId: 'trabajo-1' }, auth: {} },
      join: joinMock,
      disconnect: disconnectMock,
      emit: emitClientMock,
      ...overrides,
    } as any;
  }

  it('connects and joins the trabajo room when the token is valid and the usuario owns the trabajo', async () => {
    const usuarioId = new Types.ObjectId();
    verifyAsyncMock.mockResolvedValue({
      sub: usuarioId.toString(),
      email: 'a@b.com',
      rol: 'regular',
    });
    trabajoFindByIdExecMock.mockResolvedValue({ usuario_id: usuarioId });

    await gateway.handleConnection(
      client({
        handshake: {
          query: { trabajoId: 'trabajo-1' },
          auth: { token: 'valid-token' },
        },
      }),
    );

    expect(joinMock).toHaveBeenCalledWith('trabajo:trabajo-1');
    expect(disconnectMock).not.toHaveBeenCalled();
  });

  it('falls back to the query token for simple test clients', async () => {
    const usuarioId = new Types.ObjectId();
    verifyAsyncMock.mockResolvedValue({
      sub: usuarioId.toString(),
      email: 'a@b.com',
      rol: 'regular',
    });
    trabajoFindByIdExecMock.mockResolvedValue({ usuario_id: usuarioId });

    await gateway.handleConnection(
      client({
        handshake: { query: { trabajoId: 'trabajo-1', token: 'valid-token' } },
      }),
    );

    expect(joinMock).toHaveBeenCalledWith('trabajo:trabajo-1');
    expect(disconnectMock).not.toHaveBeenCalled();
  });

  it('disconnects without joining when no token is present', async () => {
    await gateway.handleConnection(client());

    expect(joinMock).not.toHaveBeenCalled();
    expect(disconnectMock).toHaveBeenCalled();
    expect(verifyAsyncMock).not.toHaveBeenCalled();
  });

  it('disconnects without joining when the token is invalid', async () => {
    verifyAsyncMock.mockRejectedValue(new Error('invalid token'));

    await gateway.handleConnection(
      client({
        handshake: {
          query: { trabajoId: 'trabajo-1' },
          auth: { token: 'bad-token' },
        },
      }),
    );

    expect(joinMock).not.toHaveBeenCalled();
    expect(disconnectMock).toHaveBeenCalled();
  });

  it('disconnects without joining when the trabajo does not exist', async () => {
    verifyAsyncMock.mockResolvedValue({
      sub: 'usuario-1',
      email: 'a@b.com',
      rol: 'regular',
    });
    trabajoFindByIdExecMock.mockResolvedValue(null);

    await gateway.handleConnection(
      client({
        handshake: {
          query: { trabajoId: 'trabajo-1' },
          auth: { token: 'valid-token' },
        },
      }),
    );

    expect(joinMock).not.toHaveBeenCalled();
    expect(disconnectMock).toHaveBeenCalled();
  });

  it('disconnects without joining when a regular usuario does not own the trabajo', async () => {
    verifyAsyncMock.mockResolvedValue({
      sub: 'usuario-1',
      email: 'a@b.com',
      rol: 'regular',
    });
    trabajoFindByIdExecMock.mockResolvedValue({
      usuario_id: new Types.ObjectId(),
    });

    await gateway.handleConnection(
      client({
        handshake: {
          query: { trabajoId: 'trabajo-1' },
          auth: { token: 'valid-token' },
        },
      }),
    );

    expect(joinMock).not.toHaveBeenCalled();
    expect(disconnectMock).toHaveBeenCalled();
  });

  it('lets an admin join regardless of ownership', async () => {
    verifyAsyncMock.mockResolvedValue({
      sub: 'admin-1',
      email: 'admin@b.com',
      rol: 'admin',
    });
    trabajoFindByIdExecMock.mockResolvedValue({
      usuario_id: new Types.ObjectId(),
    });

    await gateway.handleConnection(
      client({
        handshake: {
          query: { trabajoId: 'trabajo-1' },
          auth: { token: 'valid-token' },
        },
      }),
    );

    expect(joinMock).toHaveBeenCalledWith('trabajo:trabajo-1');
    expect(disconnectMock).not.toHaveBeenCalled();
  });

  it('joins usuario:<sub> when a regular usuario connects without trabajoId (modo lista)', async () => {
    const usuarioId = new Types.ObjectId();
    verifyAsyncMock.mockResolvedValue({
      sub: usuarioId.toString(),
      email: 'a@b.com',
      rol: 'regular',
    });

    await gateway.handleConnection(
      client({ handshake: { query: {}, auth: { token: 'valid-token' } } }),
    );

    expect(joinMock).toHaveBeenCalledWith(`usuario:${usuarioId.toString()}`);
    expect(joinMock).not.toHaveBeenCalledWith('admin:progreso');
    expect(disconnectMock).not.toHaveBeenCalled();
  });

  it('joins only admin:progreso (not usuario:<sub>) when an admin connects without trabajoId (modo lista)', async () => {
    verifyAsyncMock.mockResolvedValue({
      sub: 'admin-1',
      email: 'admin@b.com',
      rol: 'admin',
    });

    await gateway.handleConnection(
      client({ handshake: { query: {}, auth: { token: 'valid-token' } } }),
    );

    expect(joinMock).toHaveBeenCalledWith('admin:progreso');
    expect(joinMock).not.toHaveBeenCalledWith('usuario:admin-1');
    expect(disconnectMock).not.toHaveBeenCalled();
  });

  it('disconnects without joining when there is no token, even without trabajoId', async () => {
    await gateway.handleConnection(
      client({ handshake: { query: {}, auth: {} } }),
    );

    expect(joinMock).not.toHaveBeenCalled();
    expect(disconnectMock).toHaveBeenCalled();
    expect(verifyAsyncMock).not.toHaveBeenCalled();
  });

  it('emits a progresoTrabajo snapshot for each procesando trabajo owned by a regular usuario on connect', async () => {
    const usuarioId = new Types.ObjectId();
    verifyAsyncMock.mockResolvedValue({
      sub: usuarioId.toString(),
      email: 'a@b.com',
      rol: 'regular',
    });
    const trabajoId = new Types.ObjectId();
    trabajoFindExecMock.mockResolvedValue([
      {
        id: trabajoId.toString(),
        _id: trabajoId,
        usuario_id: usuarioId,
        estado_general: 'procesando',
        paginas_ids: ['p1', 'p2', 'p3'],
      },
    ]);
    renderJobCountDocumentsExecMock
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(1);

    await gateway.handleConnection(
      client({ handshake: { query: {}, auth: { token: 'valid-token' } } }),
    );

    expect(trabajoModelMock.find).toHaveBeenCalledWith({
      estado_general: { $in: ['generando_textos', 'procesando', 'descargando'] },
      usuario_id: usuarioId,
    });
    expect(emitClientMock).toHaveBeenCalledWith('progresoTrabajo', {
      trabajoId: trabajoId.toString(),
      completados: 1,
      total: 3,
      estadoGeneral: 'procesando',
    });
  });

  it('includes generando_textos trabajos in the initial snapshot, alongside procesando ones', async () => {
    const usuarioId = new Types.ObjectId();
    verifyAsyncMock.mockResolvedValue({
      sub: usuarioId.toString(),
      email: 'a@b.com',
      rol: 'regular',
    });
    const trabajoId = new Types.ObjectId();
    trabajoFindExecMock.mockResolvedValue([
      {
        id: trabajoId.toString(),
        _id: trabajoId,
        usuario_id: usuarioId,
        estado_general: 'generando_textos',
        paginas_ids: ['p1', 'p2'],
      },
    ]);

    await gateway.handleConnection(
      client({ handshake: { query: {}, auth: { token: 'valid-token' } } }),
    );

    expect(trabajoModelMock.find).toHaveBeenCalledWith({
      estado_general: { $in: ['generando_textos', 'procesando', 'descargando'] },
      usuario_id: usuarioId,
    });
    expect(emitClientMock).toHaveBeenCalledWith('progresoTrabajo', {
      trabajoId: trabajoId.toString(),
      completados: 0,
      total: 0,
      estadoGeneral: 'generando_textos',
    });
  });

  it('scopes the snapshot to all procesando trabajos when the usuario is admin', async () => {
    verifyAsyncMock.mockResolvedValue({
      sub: 'admin-1',
      email: 'admin@b.com',
      rol: 'admin',
    });
    trabajoFindExecMock.mockResolvedValue([]);

    await gateway.handleConnection(
      client({ handshake: { query: {}, auth: { token: 'valid-token' } } }),
    );

    expect(trabajoModelMock.find).toHaveBeenCalledWith({
      estado_general: { $in: ['generando_textos', 'procesando', 'descargando'] },
    });
    expect(emitClientMock).not.toHaveBeenCalled();
  });

  it('marks estadoGeneral as completo in the snapshot when completados equals total', async () => {
    const usuarioId = new Types.ObjectId();
    verifyAsyncMock.mockResolvedValue({
      sub: usuarioId.toString(),
      email: 'a@b.com',
      rol: 'regular',
    });
    const trabajoId = new Types.ObjectId();
    trabajoFindExecMock.mockResolvedValue([
      {
        id: trabajoId.toString(),
        _id: trabajoId,
        usuario_id: usuarioId,
        estado_general: 'procesando',
        paginas_ids: ['p1', 'p2'],
      },
    ]);
    renderJobCountDocumentsExecMock
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(2);

    await gateway.handleConnection(
      client({ handshake: { query: {}, auth: { token: 'valid-token' } } }),
    );

    expect(emitClientMock).toHaveBeenCalledWith(
      'progresoTrabajo',
      expect.objectContaining({ estadoGeneral: 'completo' }),
    );
  });

  it('logs and stays connected when the snapshot query fails, without emitting', async () => {
    verifyAsyncMock.mockResolvedValue({
      sub: new Types.ObjectId().toString(),
      email: 'a@b.com',
      rol: 'regular',
    });
    trabajoFindExecMock.mockRejectedValue(new Error('mongo down'));

    await gateway.handleConnection(
      client({ handshake: { query: {}, auth: { token: 'valid-token' } } }),
    );

    expect(emitClientMock).not.toHaveBeenCalled();
    expect(disconnectMock).not.toHaveBeenCalled();
    expect(loggerErrorSpy).toHaveBeenCalled();
  });

  it('emits renderActualizado to the trabajo room', () => {
    gateway.emitirCambioEstado({
      trabajoId: 'trabajo-1',
      renderId: 'render-1',
      estado: 'listo',
    });

    expect(toMock).toHaveBeenCalledWith('trabajo:trabajo-1');
    expect(emitMock).toHaveBeenCalledWith('renderActualizado', {
      trabajoId: 'trabajo-1',
      renderId: 'render-1',
      estado: 'listo',
    });
  });

  it('reports error_generando_textos with the error mensaje, without querying RenderJob counts', async () => {
    const usuarioId = new Types.ObjectId();
    const trabajoId = new Types.ObjectId();
    trabajoFindByIdExecMock.mockResolvedValue({
      id: trabajoId.toString(),
      _id: trabajoId,
      usuario_id: usuarioId,
      estado_general: 'error_generando_textos',
      error_mensaje: 'OpenAI no respondió a tiempo',
    });

    await gateway.emitirCambioEstado({
      trabajoId: trabajoId.toString(),
      renderId: 'render-1',
      estado: 'error',
    });

    expect(emitMock).toHaveBeenCalledWith('progresoTrabajo', {
      trabajoId: trabajoId.toString(),
      completados: 0,
      total: 0,
      estadoGeneral: 'error_generando_textos',
      errorMensaje: 'OpenAI no respondió a tiempo',
    });
    expect(renderJobModelMock.countDocuments).not.toHaveBeenCalled();
  });

  it('reports descargando as in-progress (not completo), without querying RenderJob counts — regression: 0 RenderJobs used to make completados===total===0 read as completo', async () => {
    const usuarioId = new Types.ObjectId();
    const trabajoId = new Types.ObjectId();
    trabajoFindByIdExecMock.mockResolvedValue({
      id: trabajoId.toString(),
      _id: trabajoId,
      usuario_id: usuarioId,
      estado_general: 'descargando',
    });

    await gateway.emitirCambioEstado({
      trabajoId: trabajoId.toString(),
      renderId: '',
      estado: 'descargando',
    });

    expect(emitMock).toHaveBeenCalledWith('progresoTrabajo', {
      trabajoId: trabajoId.toString(),
      completados: 0,
      total: 0,
      estadoGeneral: 'descargando',
    });
    expect(renderJobModelMock.countDocuments).not.toHaveBeenCalled();
  });

  it('reports error_descarga with the error mensaje, without querying RenderJob counts', async () => {
    const usuarioId = new Types.ObjectId();
    const trabajoId = new Types.ObjectId();
    trabajoFindByIdExecMock.mockResolvedValue({
      id: trabajoId.toString(),
      _id: trabajoId,
      usuario_id: usuarioId,
      estado_general: 'error_descarga',
      error_mensaje: 'yt-dlp: video privado',
    });

    await gateway.emitirCambioEstado({
      trabajoId: trabajoId.toString(),
      renderId: '',
      estado: 'error_descarga',
    });

    expect(emitMock).toHaveBeenCalledWith('progresoTrabajo', {
      trabajoId: trabajoId.toString(),
      completados: 0,
      total: 0,
      estadoGeneral: 'error_descarga',
      errorMensaje: 'yt-dlp: video privado',
    });
    expect(renderJobModelMock.countDocuments).not.toHaveBeenCalled();
  });

  it('includes descargando trabajos in the initial snapshot filter, so a reconnecting client sees an in-flight download', async () => {
    const usuarioId = new Types.ObjectId();
    verifyAsyncMock.mockResolvedValue({
      sub: usuarioId.toString(),
      email: 'a@b.com',
      rol: 'regular',
    });
    const trabajoId = new Types.ObjectId();
    trabajoFindExecMock.mockResolvedValue([
      {
        id: trabajoId.toString(),
        _id: trabajoId,
        usuario_id: usuarioId,
        estado_general: 'descargando',
      },
    ]);

    await gateway.handleConnection(
      client({ handshake: { query: {}, auth: { token: 'valid-token' } } }),
    );

    expect(trabajoModelMock.find).toHaveBeenCalledWith({
      estado_general: { $in: ['generando_textos', 'procesando', 'descargando'] },
      usuario_id: usuarioId,
    });
    expect(emitClientMock).toHaveBeenCalledWith('progresoTrabajo', {
      trabajoId: trabajoId.toString(),
      completados: 0,
      total: 0,
      estadoGeneral: 'descargando',
    });
  });

  it('computes total from the real RenderJob count (not paginas_ids.length) once past the IA phase', async () => {
    const usuarioId = new Types.ObjectId();
    const trabajoId = new Types.ObjectId();
    trabajoFindByIdExecMock.mockResolvedValue({
      id: trabajoId.toString(),
      _id: trabajoId,
      usuario_id: usuarioId,
      estado_general: 'procesando',
      // 2 páginas elegidas, pero una tiene Facebook+Instagram → 3 RenderJob reales.
      paginas_ids: ['p1', 'p2'],
    });
    renderJobCountDocumentsExecMock
      .mockResolvedValueOnce(3) // total
      .mockResolvedValueOnce(1); // completados

    await gateway.emitirCambioEstado({
      trabajoId: trabajoId.toString(),
      renderId: 'render-1',
      estado: 'renderizando',
    });

    expect(emitMock).toHaveBeenCalledWith(
      'progresoTrabajo',
      expect.objectContaining({ completados: 1, total: 3, estadoGeneral: 'procesando' }),
    );
  });

  it('recalculates and broadcasts progresoTrabajo to trabajo/usuario/admin rooms when emitirCambioEstado runs', async () => {
    const usuarioId = new Types.ObjectId();
    const trabajoId = new Types.ObjectId();
    trabajoFindByIdExecMock.mockResolvedValue({
      id: trabajoId.toString(),
      _id: trabajoId,
      usuario_id: usuarioId,
      estado_general: 'procesando',
      paginas_ids: ['p1', 'p2', 'p3'],
    });
    renderJobCountDocumentsExecMock
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(1);

    await gateway.emitirCambioEstado({
      trabajoId: trabajoId.toString(),
      renderId: 'render-1',
      estado: 'renderizando',
    });

    const progresoEsperado = {
      trabajoId: trabajoId.toString(),
      completados: 1,
      total: 3,
      estadoGeneral: 'procesando',
    };
    expect(toMock).toHaveBeenCalledWith(`trabajo:${trabajoId.toString()}`);
    expect(toMock).toHaveBeenCalledWith(`usuario:${usuarioId.toString()}`);
    expect(toMock).toHaveBeenCalledWith('admin:progreso');
    expect(emitMock).toHaveBeenCalledWith(
      'progresoTrabajo',
      progresoEsperado,
    );
  });

  it('marks estadoGeneral as completo in the progresoTrabajo broadcast when completados equals total', async () => {
    const usuarioId = new Types.ObjectId();
    const trabajoId = new Types.ObjectId();
    trabajoFindByIdExecMock.mockResolvedValue({
      id: trabajoId.toString(),
      _id: trabajoId,
      usuario_id: usuarioId,
      estado_general: 'procesando',
      paginas_ids: ['p1', 'p2'],
    });
    renderJobCountDocumentsExecMock
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(2);

    await gateway.emitirCambioEstado({
      trabajoId: trabajoId.toString(),
      renderId: 'render-1',
      estado: 'listo',
    });

    expect(emitMock).toHaveBeenCalledWith(
      'progresoTrabajo',
      expect.objectContaining({ estadoGeneral: 'completo' }),
    );
  });

  it('does not broadcast progresoTrabajo when the trabajo for the cambio no longer exists', async () => {
    trabajoFindByIdExecMock.mockResolvedValue(null);

    await gateway.emitirCambioEstado({
      trabajoId: 'trabajo-inexistente',
      renderId: 'render-1',
      estado: 'error',
    });

    expect(emitMock).toHaveBeenCalledWith(
      'renderActualizado',
      expect.anything(),
    );
    expect(emitMock).not.toHaveBeenCalledWith(
      'progresoTrabajo',
      expect.anything(),
    );
  });

  it('logs and does not throw when computing progreso fails after emitting renderActualizado', async () => {
    trabajoFindByIdExecMock.mockRejectedValue(new Error('mongo down'));

    await expect(
      gateway.emitirCambioEstado({
        trabajoId: 'trabajo-1',
        renderId: 'render-1',
        estado: 'error',
      }),
    ).resolves.toBeUndefined();

    expect(emitMock).toHaveBeenCalledWith(
      'renderActualizado',
      expect.anything(),
    );
    expect(loggerErrorSpy).toHaveBeenCalled();
  });

  it('broadcasts progresoTrabajo to usuario:<adminId> and admin:progreso when an admin owns the trabajo (paired with the modo-lista join test above: an admin only ever joins admin:progreso, never usuario:<their-id>, so this broadcast does not double-deliver to them)', async () => {
    const adminId = new Types.ObjectId();
    const trabajoId = new Types.ObjectId();
    trabajoFindByIdExecMock.mockResolvedValue({
      id: trabajoId.toString(),
      _id: trabajoId,
      usuario_id: adminId,
      estado_general: 'procesando',
      paginas_ids: ['p1', 'p2'],
    });
    renderJobCountDocumentsExecMock
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1);

    await gateway.emitirCambioEstado({
      trabajoId: trabajoId.toString(),
      renderId: 'render-1',
      estado: 'renderizando',
    });

    const progresoEsperado = {
      trabajoId: trabajoId.toString(),
      completados: 1,
      total: 2,
      estadoGeneral: 'procesando',
    };
    expect(toMock).toHaveBeenCalledWith(`trabajo:${trabajoId.toString()}`);
    expect(toMock).toHaveBeenCalledWith(`usuario:${adminId.toString()}`);
    expect(toMock).toHaveBeenCalledWith('admin:progreso');
    expect(emitMock).toHaveBeenCalledWith(
      'progresoTrabajo',
      progresoEsperado,
    );
  });

  it('emits publicacionActualizada to trabajo/usuario/admin rooms', async () => {
    await gateway.emitirCambioPublicacion({
      trabajoId: 'trabajo-1',
      destinoId: 'destino-1',
      renderId: 'render-1',
      paginaId: 'pagina-1',
      plataforma: 'facebook',
      estado: 'publicado',
      externalPostId: 'post-123',
    });

    expect(toMock).toHaveBeenCalledWith('trabajo:trabajo-1');
    expect(emitMock).toHaveBeenCalledWith('publicacionActualizada', {
      trabajoId: 'trabajo-1',
      destinoId: 'destino-1',
      renderId: 'render-1',
      paginaId: 'pagina-1',
      plataforma: 'facebook',
      estado: 'publicado',
      externalPostId: 'post-123',
    });
  });

  it('emits publicacionActualizada to the trabajo owner room, keyed by the given usuarioId', async () => {
    await gateway.emitirCambioPublicacion({
      trabajoId: 'trabajo-1',
      destinoId: 'destino-1',
      renderId: 'render-1',
      paginaId: 'pagina-1',
      plataforma: 'instagram',
      estado: 'error',
      errorMessage: 'timeout',
      usuarioId: 'usuario-7',
    });

    expect(toMock).toHaveBeenCalledWith('usuario:usuario-7');
    expect(toMock).toHaveBeenCalledWith('admin:progreso');
  });

  it('recalculates and broadcasts progresoPublicaciones after publicacionActualizada when trabajoId is set', async () => {
    const usuarioId = new Types.ObjectId();
    const trabajoId = new Types.ObjectId();
    trabajoFindByIdExecMock.mockResolvedValue({
      id: trabajoId.toString(),
      _id: trabajoId,
      usuario_id: usuarioId,
      contexto: 'RONALDO',
    });
    renderJobFindExecMock.mockResolvedValue([{ _id: new Types.ObjectId() }]);
    destinoCountDocumentsExecMock.mockResolvedValue(2);

    await gateway.emitirCambioPublicacion({
      trabajoId: trabajoId.toString(),
      destinoId: 'destino-1',
      renderId: 'render-1',
      paginaId: 'pagina-1',
      plataforma: 'facebook',
      estado: 'publicando',
    });

    const progresoEsperado = {
      trabajoId: trabajoId.toString(),
      contexto: 'RONALDO',
      publicando: 2,
    };
    expect(toMock).toHaveBeenCalledWith(`usuario:${usuarioId.toString()}`);
    expect(toMock).toHaveBeenCalledWith('admin:progreso');
    expect(emitMock).toHaveBeenCalledWith(
      'progresoPublicaciones',
      progresoEsperado,
    );
  });

  it('emits progresoPublicaciones with publicando: 0 so the frontend can drop the trabajo from its map', async () => {
    const usuarioId = new Types.ObjectId();
    const trabajoId = new Types.ObjectId();
    trabajoFindByIdExecMock.mockResolvedValue({
      id: trabajoId.toString(),
      _id: trabajoId,
      usuario_id: usuarioId,
      contexto: 'RONALDO',
    });
    renderJobFindExecMock.mockResolvedValue([{ _id: new Types.ObjectId() }]);
    destinoCountDocumentsExecMock.mockResolvedValue(0);

    await gateway.emitirCambioPublicacion({
      trabajoId: trabajoId.toString(),
      destinoId: 'destino-1',
      renderId: 'render-1',
      paginaId: 'pagina-1',
      plataforma: 'facebook',
      estado: 'publicado',
    });

    expect(emitMock).toHaveBeenCalledWith(
      'progresoPublicaciones',
      expect.objectContaining({ publicando: 0 }),
    );
  });

  it('does not attempt to recompute progresoPublicaciones when trabajoId is empty', async () => {
    await gateway.emitirCambioPublicacion({
      trabajoId: '',
      destinoId: 'destino-1',
      renderId: 'render-1',
      paginaId: 'pagina-1',
      plataforma: 'facebook',
      estado: 'error',
    });

    expect(trabajoModelMock.findById).not.toHaveBeenCalled();
    expect(emitMock).not.toHaveBeenCalledWith(
      'progresoPublicaciones',
      expect.anything(),
    );
  });

  it('logs and does not throw when recomputing progresoPublicaciones fails', async () => {
    trabajoFindByIdExecMock.mockRejectedValue(new Error('mongo down'));

    await expect(
      gateway.emitirCambioPublicacion({
        trabajoId: 'trabajo-1',
        destinoId: 'destino-1',
        renderId: 'render-1',
        paginaId: 'pagina-1',
        plataforma: 'facebook',
        estado: 'error',
      }),
    ).resolves.toBeUndefined();

    expect(emitMock).toHaveBeenCalledWith(
      'publicacionActualizada',
      expect.anything(),
    );
    expect(loggerErrorSpy).toHaveBeenCalled();
  });

  it('does not broadcast progresoPublicaciones when the trabajo for the cambio no longer exists', async () => {
    trabajoFindByIdExecMock.mockResolvedValue(null);

    await gateway.emitirCambioPublicacion({
      trabajoId: 'trabajo-inexistente',
      destinoId: 'destino-1',
      renderId: 'render-1',
      paginaId: 'pagina-1',
      plataforma: 'facebook',
      estado: 'error',
    });

    expect(emitMock).not.toHaveBeenCalledWith(
      'progresoPublicaciones',
      expect.anything(),
    );
  });

  describe('obtenerPublicacionesEnProgreso', () => {
    it('aggregates destinos in publicando, joined through renders to trabajos, with no usuario filter for admin', async () => {
      const trabajoId = new Types.ObjectId();
      destinoAggregateMock.mockResolvedValue([
        { _id: trabajoId, contexto: 'RONALDO', publicando: 2 },
      ]);

      const resultado = await gateway.obtenerPublicacionesEnProgreso({
        sub: 'admin-1',
        email: 'admin@b.com',
        rol: 'admin',
      });

      expect(resultado).toEqual([
        { trabajoId: trabajoId.toString(), contexto: 'RONALDO', publicando: 2 },
      ]);
      const pipeline = destinoAggregateMock.mock.calls[0][0];
      expect(pipeline[0]).toEqual({ $match: { estado: 'publicando' } });
      expect(
        pipeline.some(
          (etapa: any) =>
            etapa.$match &&
            etapa.$match['trabajo.usuario_id'] !== undefined,
        ),
      ).toBe(false);
    });

    it('adds a trabajo.usuario_id match stage scoped to the caller for a regular usuario', async () => {
      const usuarioId = new Types.ObjectId();
      destinoAggregateMock.mockResolvedValue([]);

      await gateway.obtenerPublicacionesEnProgreso({
        sub: usuarioId.toString(),
        email: 'a@b.com',
        rol: 'regular',
      });

      const pipeline = destinoAggregateMock.mock.calls[0][0];
      const etapaVisibilidad = pipeline.find(
        (etapa: any) => etapa.$match && etapa.$match['trabajo.usuario_id'],
      );
      expect(etapaVisibilidad.$match['trabajo.usuario_id']).toEqual(usuarioId);
    });

    it('returns an empty array when nothing is publicando', async () => {
      destinoAggregateMock.mockResolvedValue([]);

      const resultado = await gateway.obtenerPublicacionesEnProgreso({
        sub: new Types.ObjectId().toString(),
        email: 'a@b.com',
        rol: 'regular',
      });

      expect(resultado).toEqual([]);
    });
  });

  it('emits a progresoPublicaciones snapshot for each trabajo with publicando > 0 visible to the connecting usuario', async () => {
    const usuarioId = new Types.ObjectId();
    verifyAsyncMock.mockResolvedValue({
      sub: usuarioId.toString(),
      email: 'a@b.com',
      rol: 'regular',
    });
    const trabajoId = new Types.ObjectId();
    destinoAggregateMock.mockResolvedValue([
      { _id: trabajoId, contexto: 'RONALDO', publicando: 1 },
    ]);

    await gateway.handleConnection(
      client({ handshake: { query: {}, auth: { token: 'valid-token' } } }),
    );

    expect(emitClientMock).toHaveBeenCalledWith('progresoPublicaciones', {
      trabajoId: trabajoId.toString(),
      contexto: 'RONALDO',
      publicando: 1,
    });
  });

  it('logs and stays connected when the progresoPublicaciones snapshot query fails, without emitting', async () => {
    verifyAsyncMock.mockResolvedValue({
      sub: new Types.ObjectId().toString(),
      email: 'a@b.com',
      rol: 'regular',
    });
    destinoAggregateMock.mockRejectedValue(new Error('mongo down'));

    await gateway.handleConnection(
      client({ handshake: { query: {}, auth: { token: 'valid-token' } } }),
    );

    expect(emitClientMock).not.toHaveBeenCalledWith(
      'progresoPublicaciones',
      expect.anything(),
    );
    expect(disconnectMock).not.toHaveBeenCalled();
    expect(loggerErrorSpy).toHaveBeenCalled();
  });

  describe('emitirCambioNotaWordpress', () => {
    it('emite a la room del usuario y a la de admin', () => {
      gateway.emitirCambioNotaWordpress({
        notaId: 'nota-1',
        destinoId: 'destino-1',
        paginaId: 'pagina-1',
        estado: 'publicado',
        usuarioId: 'usuario-1',
        wpPostId: 42,
        wpPostUrl: 'http://localhost:8086/nota',
      });

      expect(toMock).toHaveBeenCalledWith('usuario:usuario-1');
      expect(toMock).toHaveBeenCalledWith('admin:progreso');
      expect(emitMock).toHaveBeenCalledWith(
        'notaWordpressActualizada',
        expect.objectContaining({ notaId: 'nota-1', estado: 'publicado' }),
      );
    });

    it('no emite a ninguna room de usuario si usuarioId no viene', () => {
      gateway.emitirCambioNotaWordpress({
        notaId: 'nota-1',
        destinoId: 'destino-1',
        paginaId: 'pagina-1',
        estado: 'pendiente',
      });

      expect(toMock).toHaveBeenCalledTimes(1);
      expect(toMock).toHaveBeenCalledWith('admin:progreso');
    });
  });
});
