import { DownloadProcessor } from './download.processor';
import { YtDlpError } from './yt-dlp-client';

interface TrabajoDocMock {
  id: string;
  modo: 'linea_grafica' | 'directo';
  paginas_ids?: string[];
  input_path?: string;
  tipo?: string;
  estado_general?: string;
  error_mensaje?: string;
  save: jest.Mock;
}

function crearMocks(trabajo: Omit<TrabajoDocMock, 'save'>) {
  const save = jest.fn().mockResolvedValue(undefined);
  const doc: TrabajoDocMock = { ...trabajo, save };
  const trabajoModel = { findById: jest.fn(() => ({ exec: () => doc })) };
  const renderJobModel = {
    insertMany: jest.fn().mockResolvedValue([{ id: 'r1' }]),
  };
  const ytDlpClient = { descargar: jest.fn() };
  const textosQueueService = { enqueue: jest.fn().mockResolvedValue(undefined) };
  const publicacionesService = {
    prepararYPublicarDirecto: jest.fn().mockResolvedValue(undefined),
  };
  const gateway = { emitirCambioEstado: jest.fn().mockResolvedValue(undefined) };
  const processor = new DownloadProcessor(
    trabajoModel as never,
    renderJobModel as never,
    ytDlpClient as never,
    textosQueueService as never,
    publicacionesService as never,
    gateway as never,
  );
  return { doc, trabajoModel, renderJobModel, ytDlpClient, textosQueueService, publicacionesService, gateway, processor };
}

describe('DownloadProcessor', () => {
  it('línea gráfica OK: setea input_path/tipo, pasa a generando_textos y encola textos', async () => {
    const m = crearMocks({ id: 't1', modo: 'linea_grafica' });
    m.ytDlpClient.descargar.mockResolvedValue({ outputPath: '/up/x.mp4' });
    await m.processor.process({
      data: { trabajoId: 't1', url: 'u', modo: 'linea_grafica' },
    } as never);
    expect(m.doc.input_path).toBe('/up/x.mp4');
    expect(m.doc.tipo).toBe('video');
    expect(m.doc.estado_general).toBe('generando_textos');
    expect(m.textosQueueService.enqueue).toHaveBeenCalledWith('t1');
    expect(m.gateway.emitirCambioEstado).toHaveBeenCalled();
  });

  it('directo OK: crea renders con output_path y publica', async () => {
    const m = crearMocks({ id: 't1', modo: 'directo', paginas_ids: ['p1'] });
    m.ytDlpClient.descargar.mockResolvedValue({ outputPath: '/up/y.mp4' });
    await m.processor.process({
      data: {
        trabajoId: 't1',
        url: 'u',
        modo: 'directo',
        captionCompartido: 'hola',
        hashtagsCompartidos: ['#a'],
      },
    } as never);
    expect(m.doc.input_path).toBe('/up/y.mp4');
    // 'completo', no 'procesando': en directo no se encola ningún render, y el
    // único lugar que mueve estado_general a 'completo' es el processor de
    // render — con 'procesando' el trabajo quedaba atascado para siempre.
    expect(m.doc.estado_general).toBe('completo');
    expect(m.renderJobModel.insertMany).toHaveBeenCalledWith([
      expect.objectContaining({ estado: 'aceptado', output_path: '/up/y.mp4' }),
    ]);
    expect(m.publicacionesService.prepararYPublicarDirecto).toHaveBeenCalled();
  });

  it('directo con programación: pasa la ventana y el instante del pedido como fechas', async () => {
    const m = crearMocks({ id: 't1', modo: 'directo', paginas_ids: ['p1'] });
    m.ytDlpClient.descargar.mockResolvedValue({ outputPath: '/up/y.mp4' });
    await m.processor.process({
      data: {
        trabajoId: 't1',
        url: 'u',
        modo: 'directo',
        captionCompartido: 'hola',
        hashtagsCompartidos: ['#a'],
        programacion: {
          inicio: '2026-10-01T22:00:00.000Z',
          fin: '2026-10-02T01:00:00.000Z',
          solicitadaEn: '2026-10-01T21:00:00.000Z',
        },
      },
    } as never);

    const args = m.publicacionesService.prepararYPublicarDirecto.mock.calls[0];
    expect(args[5]).toEqual({
      ventana: {
        inicio: new Date('2026-10-01T22:00:00.000Z'),
        fin: new Date('2026-10-02T01:00:00.000Z'),
      },
      solicitadaEn: new Date('2026-10-01T21:00:00.000Z'),
    });
  });

  it('directo sin programación: publica como siempre, sin ventana', async () => {
    const m = crearMocks({ id: 't1', modo: 'directo', paginas_ids: ['p1'] });
    m.ytDlpClient.descargar.mockResolvedValue({ outputPath: '/up/y.mp4' });
    await m.processor.process({
      data: { trabajoId: 't1', url: 'u', modo: 'directo', captionCompartido: 'hola' },
    } as never);

    expect(m.publicacionesService.prepararYPublicarDirecto.mock.calls[0][5]).toBeUndefined();
  });

  it('fallo permanente: marca error_descarga con el mensaje, no relanza', async () => {
    const m = crearMocks({ id: 't1', modo: 'linea_grafica' });
    m.ytDlpClient.descargar.mockRejectedValue(
      new YtDlpError('privado', 'permanente'),
    );
    await expect(
      m.processor.process({
        data: { trabajoId: 't1', url: 'u', modo: 'linea_grafica' },
      } as never),
    ).resolves.toBeUndefined();
    expect(m.doc.estado_general).toBe('error_descarga');
    expect(m.doc.error_mensaje).toBe('privado');
  });

  it('fallo transitorio: marca error_descarga y RELANZA para que BullMQ reintente', async () => {
    const m = crearMocks({ id: 't1', modo: 'linea_grafica' });
    m.ytDlpClient.descargar.mockRejectedValue(
      new YtDlpError('red', 'transitorio'),
    );
    await expect(
      m.processor.process({
        data: { trabajoId: 't1', url: 'u', modo: 'linea_grafica' },
      } as never),
    ).rejects.toThrow('red');
    expect(m.doc.estado_general).toBe('error_descarga');
  });

  it('transitorio CON reintentos restantes: NO pisa el estado (sin flash de error en la UI), guarda el aviso y relanza', async () => {
    const m = crearMocks({ id: 't1', modo: 'linea_grafica', estado_general: 'descargando' });
    m.ytDlpClient.descargar.mockRejectedValue(
      new YtDlpError('TikTok no devolvió los datos, se reintentará.', 'transitorio'),
    );
    await expect(
      m.processor.process({
        data: { trabajoId: 't1', url: 'u', modo: 'linea_grafica' },
        opts: { attempts: 5 },
        attemptsMade: 0,
      } as never),
    ).rejects.toThrow();
    expect(m.doc.estado_general).toBe('descargando');
    expect(m.doc.error_mensaje).toBe('TikTok no devolvió los datos, se reintentará.');
    expect(m.doc.save).toHaveBeenCalled();
    expect(m.gateway.emitirCambioEstado).toHaveBeenCalled();
  });

  it('transitorio en el ÚLTIMO intento: recién ahí marca error_descarga', async () => {
    const m = crearMocks({ id: 't1', modo: 'linea_grafica', estado_general: 'descargando' });
    m.ytDlpClient.descargar.mockRejectedValue(new YtDlpError('red', 'transitorio'));
    await expect(
      m.processor.process({
        data: { trabajoId: 't1', url: 'u', modo: 'linea_grafica' },
        opts: { attempts: 5 },
        attemptsMade: 4,
      } as never),
    ).rejects.toThrow('red');
    expect(m.doc.estado_general).toBe('error_descarga');
  });

  it('éxito tras reintentos: limpia el aviso viejo (error_mensaje)', async () => {
    const m = crearMocks({
      id: 't1',
      modo: 'linea_grafica',
      error_mensaje: 'TikTok no devolvió los datos, se reintentará.',
    });
    m.ytDlpClient.descargar.mockResolvedValue({ outputPath: '/up/x.mp4' });
    await m.processor.process({
      data: { trabajoId: 't1', url: 'u', modo: 'linea_grafica' },
    } as never);
    expect(m.doc.error_mensaje).toBeUndefined();
    expect(m.doc.estado_general).toBe('generando_textos');
  });

  it('directo: fallo en la continuación (prepararYPublicarDirecto) NO reintenta ni re-descarga, y marca error_descarga', async () => {
    const m = crearMocks({ id: 't1', modo: 'directo', paginas_ids: ['p1'] });
    m.ytDlpClient.descargar.mockResolvedValue({ outputPath: '/up/y.mp4' });
    m.publicacionesService.prepararYPublicarDirecto.mockRejectedValue(
      new Error('mongo caído'),
    );

    await expect(
      m.processor.process({
        data: {
          trabajoId: 't1',
          url: 'u',
          modo: 'directo',
          captionCompartido: 'hola',
          hashtagsCompartidos: ['#a'],
        },
      } as never),
    ).resolves.toBeUndefined();

    expect(m.doc.estado_general).toBe('error_descarga');
    expect(m.doc.error_mensaje).toBe(
      'No se pudo continuar el trabajo tras descargar el video.',
    );
    // La descarga ya fue exitosa: reintentar la volvería a bajar y, para
    // 'directo', volvería a insertMany un segundo set de RenderJobs con
    // nuevos _id — el índice único (render_id, plataforma) de destinos no
    // dedupea eso, y el video terminaría publicado 2 veces en Meta.
    expect(m.ytDlpClient.descargar).toHaveBeenCalledTimes(1);
    expect(m.renderJobModel.insertMany).toHaveBeenCalledTimes(1);
  });

  it('linea_grafica: fallo en la continuación (textosQueueService.enqueue) NO reintenta ni re-descarga, y marca error_descarga', async () => {
    const m = crearMocks({ id: 't1', modo: 'linea_grafica' });
    m.ytDlpClient.descargar.mockResolvedValue({ outputPath: '/up/x.mp4' });
    m.textosQueueService.enqueue.mockRejectedValue(new Error('redis caído'));

    await expect(
      m.processor.process({
        data: { trabajoId: 't1', url: 'u', modo: 'linea_grafica' },
      } as never),
    ).resolves.toBeUndefined();

    expect(m.doc.estado_general).toBe('error_descarga');
    expect(m.doc.error_mensaje).toBe(
      'No se pudo continuar el trabajo tras descargar el video.',
    );
    expect(m.ytDlpClient.descargar).toHaveBeenCalledTimes(1);
    expect(m.renderJobModel.insertMany).not.toHaveBeenCalled();
  });
});
