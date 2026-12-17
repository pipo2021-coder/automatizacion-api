import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Job } from 'bullmq';
import { Types } from 'mongoose';
import { RenderEventsGateway } from '../events/render-events.gateway';
import { Pagina } from '../paginas/pagina.schema';
import { RenderJob } from '../trabajos/render-job.schema';
import { Trabajo } from '../trabajos/trabajo.schema';
import { Destino } from '../publicaciones/destino.schema';
import { PublicacionesService } from '../publicaciones/publicaciones.service';
import { MetaGraphClient, MetaGraphClientError } from './meta-graph-client';
import { PublishJobPayload } from './publish-queue.service';
import { PublishProcessor } from './publish.processor';

describe('PublishProcessor — facebook', () => {
  let processor: PublishProcessor;

  const destinoFindByIdExecMock = jest.fn();
  const renderJobFindByIdExecMock = jest.fn();
  const trabajoFindByIdExecMock = jest.fn();
  const paginaFindByIdExecMock = jest.fn();
  const obtenerTokenDePaginaMock = jest.fn();
  const publicarVideoFacebookMock = jest.fn();
  const publicarImagenFacebookMock = jest.fn();
  const iniciarReelFacebookMock = jest.fn();
  const subirArchivoReelFacebookMock = jest.fn();
  const finalizarReelFacebookMock = jest.fn();
  const emitirCambioPublicacionMock = jest.fn();
  const construirUrlPublicaMock = jest.fn();
  const crearContenedorInstagramMock = jest.fn();
  const consultarEstadoContenedorMock = jest.fn();
  const publicarContenedorInstagramMock = jest.fn();
  const obtenerPermalinkInstagramMock = jest.fn();

  let destinoSaveMock: jest.Mock;
  let destinoDoc: {
    id: string;
    render_id: Types.ObjectId;
    pagina_id: Types.ObjectId;
    plataforma: 'facebook' | 'instagram';
    estado: string;
    tipo_publicacion: 'post' | 'reel';
    caption: string;
    hashtags: string[];
    intentos: number;
    external_post_id?: string;
    post_url?: string;
    error_message?: string;
    save: jest.Mock;
  };

  beforeEach(async () => {
    destinoFindByIdExecMock.mockReset();
    renderJobFindByIdExecMock.mockReset();
    trabajoFindByIdExecMock.mockReset();
    paginaFindByIdExecMock.mockReset();
    obtenerTokenDePaginaMock.mockReset();
    publicarVideoFacebookMock.mockReset();
    publicarImagenFacebookMock.mockReset();
    iniciarReelFacebookMock.mockReset();
    subirArchivoReelFacebookMock.mockReset();
    finalizarReelFacebookMock.mockReset();
    emitirCambioPublicacionMock.mockReset();
    construirUrlPublicaMock.mockReset();
    crearContenedorInstagramMock.mockReset();
    consultarEstadoContenedorMock.mockReset();
    publicarContenedorInstagramMock.mockReset();
    obtenerPermalinkInstagramMock.mockReset();

    destinoSaveMock = jest.fn().mockResolvedValue(undefined);
    destinoDoc = {
      id: 'destino-1',
      render_id: new Types.ObjectId(),
      pagina_id: new Types.ObjectId(),
      plataforma: 'facebook',
      estado: 'pendiente',
      tipo_publicacion: 'post',
      caption: 'Un titular',
      hashtags: ['#Bolivia'],
      intentos: 0,
      save: destinoSaveMock,
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PublishProcessor,
        {
          provide: getModelToken(Destino.name),
          useValue: { findById: jest.fn(() => ({ exec: destinoFindByIdExecMock })) },
        },
        {
          provide: getModelToken(RenderJob.name),
          useValue: { findById: jest.fn(() => ({ exec: renderJobFindByIdExecMock })) },
        },
        {
          provide: getModelToken(Trabajo.name),
          useValue: { findById: jest.fn(() => ({ exec: trabajoFindByIdExecMock })) },
        },
        {
          provide: getModelToken(Pagina.name),
          useValue: { findById: jest.fn(() => ({ exec: paginaFindByIdExecMock })) },
        },
        {
          provide: MetaGraphClient,
          useValue: {
            obtenerTokenDePagina: obtenerTokenDePaginaMock,
            publicarVideoFacebook: publicarVideoFacebookMock,
            publicarImagenFacebook: publicarImagenFacebookMock,
            iniciarReelFacebook: iniciarReelFacebookMock,
            subirArchivoReelFacebook: subirArchivoReelFacebookMock,
            finalizarReelFacebook: finalizarReelFacebookMock,
            crearContenedorInstagram: crearContenedorInstagramMock,
            consultarEstadoContenedor: consultarEstadoContenedorMock,
            publicarContenedorInstagram: publicarContenedorInstagramMock,
            obtenerPermalinkInstagram: obtenerPermalinkInstagramMock,
          },
        },
        {
          provide: RenderEventsGateway,
          useValue: { emitirCambioPublicacion: emitirCambioPublicacionMock },
        },
        {
          provide: PublicacionesService,
          useValue: { construirUrlPublica: construirUrlPublicaMock },
        },
      ],
    }).compile();

    processor = module.get<PublishProcessor>(PublishProcessor);
    (processor as unknown as { pollIntervalMs: number }).pollIntervalMs = 5;
    (processor as unknown as { pollMaxIntentos: number }).pollMaxIntentos = 3;
  });

  function job(
    destinoId: string,
    opciones: { attemptsMade?: number; attempts?: number } = {},
  ): Job<PublishJobPayload> {
    return {
      data: { destinoId },
      attemptsMade: opciones.attemptsMade ?? 0,
      opts: { attempts: opciones.attempts ?? 1 },
    } as Job<PublishJobPayload>;
  }

  it('publishes a video to facebook and marks the destino publicado', async () => {
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    renderJobFindByIdExecMock.mockResolvedValue({
      trabajo_id: new Types.ObjectId(),
      output_path: 'rendered/1-pagina.mp4',
    });
    trabajoFindByIdExecMock.mockResolvedValue({
      tipo: 'video',
      usuario_id: new Types.ObjectId(),
    });
    paginaFindByIdExecMock.mockResolvedValue({ fb_page_id: 'fb-1' });
    obtenerTokenDePaginaMock.mockResolvedValue('page-token');
    publicarVideoFacebookMock.mockResolvedValue({ postId: 'post-123' });

    await processor.process(job('destino-1'));

    expect(destinoDoc.estado).toBe('publicado');
    expect(destinoDoc.external_post_id).toBe('post-123');
    expect(destinoDoc.post_url).toBe('https://www.facebook.com/fb-1/videos/post-123');
    expect(publicarVideoFacebookMock).toHaveBeenCalledWith(
      'fb-1',
      'page-token',
      expect.stringContaining('1-pagina.mp4'),
      'Un titular\n\n#Bolivia',
    );
    expect(destinoSaveMock).toHaveBeenCalled();
  });

  it('prefixes stored hashtags with # in the published message when missing, without doubling an existing #', async () => {
    destinoDoc.hashtags = ['fwc26', '#Bolivia'];
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    renderJobFindByIdExecMock.mockResolvedValue({
      trabajo_id: new Types.ObjectId(),
      output_path: 'rendered/1-pagina.mp4',
    });
    trabajoFindByIdExecMock.mockResolvedValue({
      tipo: 'video',
      usuario_id: new Types.ObjectId(),
    });
    paginaFindByIdExecMock.mockResolvedValue({ fb_page_id: 'fb-1' });
    obtenerTokenDePaginaMock.mockResolvedValue('page-token');
    publicarVideoFacebookMock.mockResolvedValue({ postId: 'post-123' });

    await processor.process(job('destino-1'));

    expect(publicarVideoFacebookMock).toHaveBeenCalledWith(
      'fb-1',
      'page-token',
      expect.stringContaining('1-pagina.mp4'),
      'Un titular\n\n#fwc26 #Bolivia',
    );
  });

  it('publishes an image to facebook using publicarImagenFacebook', async () => {
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    renderJobFindByIdExecMock.mockResolvedValue({
      trabajo_id: new Types.ObjectId(),
      output_path: 'rendered/1-pagina.jpg',
    });
    trabajoFindByIdExecMock.mockResolvedValue({
      tipo: 'imagen',
      usuario_id: new Types.ObjectId(),
    });
    paginaFindByIdExecMock.mockResolvedValue({ fb_page_id: 'fb-1' });
    obtenerTokenDePaginaMock.mockResolvedValue('page-token');
    publicarImagenFacebookMock.mockResolvedValue({ postId: 'post-456' });

    await processor.process(job('destino-1'));

    expect(publicarImagenFacebookMock).toHaveBeenCalledWith(
      'fb-1',
      'page-token',
      expect.stringContaining('1-pagina.jpg'),
      'Un titular\n\n#Bolivia',
    );
    expect(publicarVideoFacebookMock).not.toHaveBeenCalled();
    expect(destinoDoc.estado).toBe('publicado');
    // post_id de /photos ya viene como "{page_id}_{postId}" — resoluble
    // directo, sin agregar fb-1 de nuevo en la ruta.
    expect(destinoDoc.post_url).toBe('https://www.facebook.com/post-456');
  });

  it('marks the destino publicando before attempting the publish', async () => {
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    renderJobFindByIdExecMock.mockResolvedValue({
      trabajo_id: new Types.ObjectId(),
      output_path: 'rendered/1-pagina.mp4',
    });
    trabajoFindByIdExecMock.mockResolvedValue({
      tipo: 'video',
      usuario_id: new Types.ObjectId(),
    });
    paginaFindByIdExecMock.mockResolvedValue({ fb_page_id: 'fb-1' });
    obtenerTokenDePaginaMock.mockResolvedValue('page-token');
    publicarVideoFacebookMock.mockResolvedValue({ postId: 'post-123' });

    await processor.process(job('destino-1'));

    expect(destinoSaveMock.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('marks the destino error and increments intentos when the Graph API call fails', async () => {
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    renderJobFindByIdExecMock.mockResolvedValue({
      trabajo_id: new Types.ObjectId(),
      output_path: 'rendered/1-pagina.mp4',
    });
    trabajoFindByIdExecMock.mockResolvedValue({
      tipo: 'video',
      usuario_id: new Types.ObjectId(),
    });
    paginaFindByIdExecMock.mockResolvedValue({ fb_page_id: 'fb-1' });
    obtenerTokenDePaginaMock.mockResolvedValue('page-token');
    publicarVideoFacebookMock.mockRejectedValue(
      new MetaGraphClientError('Invalid OAuth access token', 400, 190),
    );

    await processor.process(job('destino-1'));

    expect(destinoDoc.estado).toBe('error');
    expect(destinoDoc.error_message).toBe('Invalid OAuth access token');
    expect(destinoDoc.intentos).toBe(1);
  });

  it('marks the destino error with a clear actionable message when Instagram\'s per-account content publishing limit is hit, without burning retries', async () => {
    destinoDoc.plataforma = 'instagram';
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    renderJobFindByIdExecMock.mockResolvedValue({
      trabajo_id: new Types.ObjectId(),
      output_path: 'rendered/1-pagina.mp4',
    });
    trabajoFindByIdExecMock.mockResolvedValue({
      tipo: 'video',
      usuario_id: new Types.ObjectId(),
    });
    paginaFindByIdExecMock.mockResolvedValue({ fb_page_id: 'fb-1', ig_business_id: 'ig-1' });
    obtenerTokenDePaginaMock.mockResolvedValue('page-token');
    construirUrlPublicaMock.mockReturnValue('https://public.example.com/media');
    crearContenedorInstagramMock.mockRejectedValue(
      new MetaGraphClientError(
        'The account has reached its content publishing limit',
        400,
        9,
        2207042,
      ),
    );

    await processor.process(job('destino-1', { attemptsMade: 0, attempts: 3 }));

    expect(destinoDoc.estado).toBe('error');
    expect(destinoDoc.intentos).toBe(1);
    expect(destinoDoc.error_message).toContain('límite de Instagram de 100 publicaciones por API en 24 horas');
  });

  it('marks the destino error with a clear actionable message on the app-level request limit (code 4), without burning retries', async () => {
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    renderJobFindByIdExecMock.mockResolvedValue({
      trabajo_id: new Types.ObjectId(),
      output_path: 'rendered/1-pagina.mp4',
    });
    trabajoFindByIdExecMock.mockResolvedValue({
      tipo: 'video',
      usuario_id: new Types.ObjectId(),
    });
    paginaFindByIdExecMock.mockResolvedValue({ fb_page_id: 'fb-1' });
    obtenerTokenDePaginaMock.mockResolvedValue('page-token');
    publicarVideoFacebookMock.mockRejectedValue(
      new MetaGraphClientError('Application request limit reached', 403, 4),
    );

    await processor.process(job('destino-1', { attemptsMade: 0, attempts: 3 }));

    expect(destinoDoc.estado).toBe('error');
    expect(destinoDoc.intentos).toBe(1);
    expect(destinoDoc.error_message).toContain('límite por hora');
  });

  it('rethrows a transient Graph API error so BullMQ can retry, without marking the destino terminally errored', async () => {
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    renderJobFindByIdExecMock.mockResolvedValue({
      trabajo_id: new Types.ObjectId(),
      output_path: 'rendered/1-pagina.mp4',
    });
    trabajoFindByIdExecMock.mockResolvedValue({
      tipo: 'video',
      usuario_id: new Types.ObjectId(),
    });
    paginaFindByIdExecMock.mockResolvedValue({ fb_page_id: 'fb-1' });
    obtenerTokenDePaginaMock.mockResolvedValue('page-token');
    publicarVideoFacebookMock.mockRejectedValue(
      new MetaGraphClientError('Custom rate limit triggered', 400, 613),
    );

    await expect(
      processor.process(job('destino-1', { attemptsMade: 0, attempts: 3 })),
    ).rejects.toThrow('Custom rate limit triggered');

    expect(destinoDoc.estado).toBe('publicando');
    expect(destinoDoc.intentos).toBe(1);
    expect(destinoDoc.error_message).toBe('Custom rate limit triggered');
  });

  it('marks the destino error on a transient failure once BullMQ attempts are exhausted', async () => {
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    renderJobFindByIdExecMock.mockResolvedValue({
      trabajo_id: new Types.ObjectId(),
      output_path: 'rendered/1-pagina.mp4',
    });
    trabajoFindByIdExecMock.mockResolvedValue({
      tipo: 'video',
      usuario_id: new Types.ObjectId(),
    });
    paginaFindByIdExecMock.mockResolvedValue({ fb_page_id: 'fb-1' });
    obtenerTokenDePaginaMock.mockResolvedValue('page-token');
    publicarVideoFacebookMock.mockRejectedValue(
      new MetaGraphClientError('Custom rate limit triggered', 400, 613),
    );

    await processor.process(job('destino-1', { attemptsMade: 2, attempts: 3 }));

    expect(destinoDoc.estado).toBe('error');
    expect(destinoDoc.intentos).toBe(1);
  });

  it('emits publicacionActualizada with the trabajo owner as usuarioId', async () => {
    const usuarioId = new Types.ObjectId();
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    renderJobFindByIdExecMock.mockResolvedValue({
      trabajo_id: new Types.ObjectId(),
      output_path: 'rendered/1-pagina.mp4',
    });
    trabajoFindByIdExecMock.mockResolvedValue({ tipo: 'video', usuario_id: usuarioId });
    paginaFindByIdExecMock.mockResolvedValue({ fb_page_id: 'fb-1' });
    obtenerTokenDePaginaMock.mockResolvedValue('page-token');
    publicarVideoFacebookMock.mockResolvedValue({ postId: 'post-123' });

    await processor.process(job('destino-1'));

    expect(emitirCambioPublicacionMock).toHaveBeenCalledWith(
      expect.objectContaining({
        usuarioId: usuarioId.toString(),
        plataforma: 'facebook',
        estado: 'publicado',
      }),
    );
  });

  it('marks the destino error and increments intentos when the renderJob is not found', async () => {
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    renderJobFindByIdExecMock.mockResolvedValue(null);

    await processor.process(job('destino-1'));

    expect(destinoDoc.estado).toBe('error');
    expect(destinoDoc.intentos).toBe(1);
    expect(destinoSaveMock).toHaveBeenCalled();
    expect(trabajoFindByIdExecMock).not.toHaveBeenCalled();
    expect(emitirCambioPublicacionMock).toHaveBeenCalledWith(
      expect.objectContaining({
        trabajoId: '',
        destinoId: 'destino-1',
        renderId: destinoDoc.render_id.toString(),
        paginaId: destinoDoc.pagina_id.toString(),
        plataforma: 'facebook',
        estado: 'error',
        usuarioId: undefined,
      }),
    );
  });

  it('marks the destino error and increments intentos when the trabajo is not found', async () => {
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    renderJobFindByIdExecMock.mockResolvedValue({
      trabajo_id: new Types.ObjectId(),
      output_path: 'rendered/1-pagina.mp4',
    });
    trabajoFindByIdExecMock.mockResolvedValue(null);
    paginaFindByIdExecMock.mockResolvedValue({ fb_page_id: 'fb-1' });

    await processor.process(job('destino-1'));

    expect(destinoDoc.estado).toBe('error');
    expect(destinoDoc.intentos).toBe(1);
    expect(destinoSaveMock).toHaveBeenCalled();
    expect(emitirCambioPublicacionMock).toHaveBeenCalledWith(
      expect.objectContaining({ trabajoId: '', estado: 'error' }),
    );
  });

  it('marks the destino error and increments intentos when the pagina is not found', async () => {
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    renderJobFindByIdExecMock.mockResolvedValue({
      trabajo_id: new Types.ObjectId(),
      output_path: 'rendered/1-pagina.mp4',
    });
    trabajoFindByIdExecMock.mockResolvedValue({
      tipo: 'video',
      usuario_id: new Types.ObjectId(),
    });
    paginaFindByIdExecMock.mockResolvedValue(null);

    await processor.process(job('destino-1'));

    expect(destinoDoc.estado).toBe('error');
    expect(destinoDoc.intentos).toBe(1);
    expect(destinoSaveMock).toHaveBeenCalled();
    expect(emitirCambioPublicacionMock).toHaveBeenCalledWith(
      expect.objectContaining({ estado: 'error' }),
    );
  });

  it('does nothing and logs when the destino no longer exists', async () => {
    destinoFindByIdExecMock.mockResolvedValue(null);

    await processor.process(job('destino-inexistente'));

    expect(obtenerTokenDePaginaMock).not.toHaveBeenCalled();
  });

  it('publishes to instagram: creates the container, polls until FINISHED, then publishes it', async () => {
    destinoDoc.plataforma = 'instagram';
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    renderJobFindByIdExecMock.mockResolvedValue({
      trabajo_id: new Types.ObjectId(),
      output_path: 'rendered/1-pagina.mp4',
    });
    trabajoFindByIdExecMock.mockResolvedValue({
      tipo: 'video',
      usuario_id: new Types.ObjectId(),
    });
    paginaFindByIdExecMock.mockResolvedValue({
      fb_page_id: 'fb-1',
      ig_business_id: 'ig-1',
    });
    obtenerTokenDePaginaMock.mockResolvedValue('page-token');
    construirUrlPublicaMock.mockReturnValue('https://public.example.com/media');
    crearContenedorInstagramMock.mockResolvedValue({ containerId: 'container-1' });
    consultarEstadoContenedorMock
      .mockResolvedValueOnce({ status: 'IN_PROGRESS' })
      .mockResolvedValueOnce({ status: 'FINISHED' });
    publicarContenedorInstagramMock.mockResolvedValue({ postId: 'ig-post-1' });

    await processor.process(job('destino-1'));

    expect(crearContenedorInstagramMock).toHaveBeenCalledWith(
      'ig-1',
      'page-token',
      'https://public.example.com/media',
      'Un titular\n\n#Bolivia',
      'video',
      'post',
    );
    expect(publicarContenedorInstagramMock).toHaveBeenCalledWith(
      'ig-1',
      'page-token',
      'container-1',
    );
    expect(destinoDoc.estado).toBe('publicado');
    expect(destinoDoc.external_post_id).toBe('ig-post-1');
  });

  it('fetches and stores the real Instagram permalink after publishing, since the media id alone is not a navigable URL', async () => {
    destinoDoc.plataforma = 'instagram';
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    renderJobFindByIdExecMock.mockResolvedValue({
      trabajo_id: new Types.ObjectId(),
      output_path: 'rendered/1-pagina.mp4',
    });
    trabajoFindByIdExecMock.mockResolvedValue({
      tipo: 'video',
      usuario_id: new Types.ObjectId(),
    });
    paginaFindByIdExecMock.mockResolvedValue({
      fb_page_id: 'fb-1',
      ig_business_id: 'ig-1',
    });
    obtenerTokenDePaginaMock.mockResolvedValue('page-token');
    construirUrlPublicaMock.mockReturnValue('https://public.example.com/media');
    crearContenedorInstagramMock.mockResolvedValue({ containerId: 'container-1' });
    consultarEstadoContenedorMock.mockResolvedValue({ status: 'FINISHED' });
    publicarContenedorInstagramMock.mockResolvedValue({ postId: 'ig-post-1' });
    obtenerPermalinkInstagramMock.mockResolvedValue(
      'https://www.instagram.com/p/abc123/',
    );

    await processor.process(job('destino-1'));

    expect(obtenerPermalinkInstagramMock).toHaveBeenCalledWith(
      'ig-post-1',
      'page-token',
    );
    expect(destinoDoc.post_url).toBe('https://www.instagram.com/p/abc123/');
  });

  it('still marks the destino publicado when the permalink fetch fails, since the post already succeeded — the link is best-effort', async () => {
    destinoDoc.plataforma = 'instagram';
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    renderJobFindByIdExecMock.mockResolvedValue({
      trabajo_id: new Types.ObjectId(),
      output_path: 'rendered/1-pagina.mp4',
    });
    trabajoFindByIdExecMock.mockResolvedValue({
      tipo: 'video',
      usuario_id: new Types.ObjectId(),
    });
    paginaFindByIdExecMock.mockResolvedValue({
      fb_page_id: 'fb-1',
      ig_business_id: 'ig-1',
    });
    obtenerTokenDePaginaMock.mockResolvedValue('page-token');
    construirUrlPublicaMock.mockReturnValue('https://public.example.com/media');
    crearContenedorInstagramMock.mockResolvedValue({ containerId: 'container-1' });
    consultarEstadoContenedorMock.mockResolvedValue({ status: 'FINISHED' });
    publicarContenedorInstagramMock.mockResolvedValue({ postId: 'ig-post-1' });
    obtenerPermalinkInstagramMock.mockRejectedValue(
      new MetaGraphClientError('rate limited', 429),
    );

    await processor.process(job('destino-1'));

    expect(destinoDoc.estado).toBe('publicado');
    expect(destinoDoc.external_post_id).toBe('ig-post-1');
    expect(destinoDoc.post_url).toBeUndefined();
  });

  it('marks the destino error instead of calling the Graph API when the página has no ig_business_id configured', async () => {
    destinoDoc.plataforma = 'instagram';
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    renderJobFindByIdExecMock.mockResolvedValue({
      trabajo_id: new Types.ObjectId(),
      output_path: 'rendered/1-pagina.mp4',
    });
    trabajoFindByIdExecMock.mockResolvedValue({
      tipo: 'video',
      usuario_id: new Types.ObjectId(),
    });
    paginaFindByIdExecMock.mockResolvedValue({
      nombre: 'Página Solo Facebook',
      fb_page_id: 'fb-1',
      // ig_business_id is optional and absent here — prepararDestinos
      // should never create an 'instagram' Destino for this página, but
      // this is the runtime guard in case it somehow did anyway.
    });

    await processor.process(job('destino-1'));

    expect(crearContenedorInstagramMock).not.toHaveBeenCalled();
    expect(destinoDoc.estado).toBe('error');
    expect(destinoDoc.error_message).toContain('Instagram');
  });

  it('marks the destino error on timeout when the container never reaches FINISHED', async () => {
    destinoDoc.plataforma = 'instagram';
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    renderJobFindByIdExecMock.mockResolvedValue({
      trabajo_id: new Types.ObjectId(),
      output_path: 'rendered/1-pagina.mp4',
    });
    trabajoFindByIdExecMock.mockResolvedValue({
      tipo: 'video',
      usuario_id: new Types.ObjectId(),
    });
    paginaFindByIdExecMock.mockResolvedValue({
      fb_page_id: 'fb-1',
      ig_business_id: 'ig-1',
    });
    obtenerTokenDePaginaMock.mockResolvedValue('page-token');
    construirUrlPublicaMock.mockReturnValue('https://public.example.com/media');
    crearContenedorInstagramMock.mockResolvedValue({ containerId: 'container-1' });
    consultarEstadoContenedorMock.mockResolvedValue({ status: 'IN_PROGRESS' });

    await processor.process(job('destino-1'));

    expect(destinoDoc.estado).toBe('error');
    expect(destinoDoc.error_message).toMatch(/tiempo|timeout/i);
    expect(publicarContenedorInstagramMock).not.toHaveBeenCalled();
  }, 15000);

  it('marks the destino error when the container reaches ERROR status', async () => {
    destinoDoc.plataforma = 'instagram';
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    renderJobFindByIdExecMock.mockResolvedValue({
      trabajo_id: new Types.ObjectId(),
      output_path: 'rendered/1-pagina.jpg',
    });
    trabajoFindByIdExecMock.mockResolvedValue({
      tipo: 'imagen',
      usuario_id: new Types.ObjectId(),
    });
    paginaFindByIdExecMock.mockResolvedValue({
      fb_page_id: 'fb-1',
      ig_business_id: 'ig-1',
    });
    obtenerTokenDePaginaMock.mockResolvedValue('page-token');
    construirUrlPublicaMock.mockReturnValue('https://public.example.com/media');
    crearContenedorInstagramMock.mockResolvedValue({ containerId: 'container-1' });
    consultarEstadoContenedorMock.mockResolvedValue({ status: 'ERROR' });

    await processor.process(job('destino-1'));

    expect(destinoDoc.estado).toBe('error');
    expect(publicarContenedorInstagramMock).not.toHaveBeenCalled();
  });

  it('publishes a facebook reel using the 3-step upload session flow', async () => {
    destinoDoc.tipo_publicacion = 'reel';
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    renderJobFindByIdExecMock.mockResolvedValue({
      trabajo_id: new Types.ObjectId(),
      output_path: 'rendered/1-pagina.mp4',
    });
    trabajoFindByIdExecMock.mockResolvedValue({
      tipo: 'video',
      usuario_id: new Types.ObjectId(),
    });
    paginaFindByIdExecMock.mockResolvedValue({ fb_page_id: 'fb-1' });
    obtenerTokenDePaginaMock.mockResolvedValue('page-token');
    iniciarReelFacebookMock.mockResolvedValue({
      videoId: 'video-1',
      uploadUrl: 'https://rupload.facebook.com/x',
    });
    subirArchivoReelFacebookMock.mockResolvedValue(undefined);
    finalizarReelFacebookMock.mockResolvedValue({ postId: 'video-1' });

    await processor.process(job('destino-1'));

    expect(iniciarReelFacebookMock).toHaveBeenCalledWith('fb-1', 'page-token');
    expect(subirArchivoReelFacebookMock).toHaveBeenCalledWith(
      'https://rupload.facebook.com/x',
      'page-token',
      expect.stringContaining('1-pagina.mp4'),
    );
    expect(finalizarReelFacebookMock).toHaveBeenCalledWith(
      'fb-1',
      'video-1',
      'page-token',
      'Un titular\n\n#Bolivia',
    );
    expect(publicarVideoFacebookMock).not.toHaveBeenCalled();
    expect(destinoDoc.estado).toBe('publicado');
    expect(destinoDoc.external_post_id).toBe('video-1');
    // Regresión real que este campo existe para arreglar: un reel vive en
    // /reel/{id}, no en /{page}/videos/{id} — la URL genérica de video no
    // llevaba a ningún lado para un reel.
    expect(destinoDoc.post_url).toBe('https://www.facebook.com/reel/video-1');
  });

  it('marks the destino error when the reel upload session fails to start', async () => {
    destinoDoc.tipo_publicacion = 'reel';
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    renderJobFindByIdExecMock.mockResolvedValue({
      trabajo_id: new Types.ObjectId(),
      output_path: 'rendered/1-pagina.mp4',
    });
    trabajoFindByIdExecMock.mockResolvedValue({
      tipo: 'video',
      usuario_id: new Types.ObjectId(),
    });
    paginaFindByIdExecMock.mockResolvedValue({ fb_page_id: 'fb-1' });
    obtenerTokenDePaginaMock.mockResolvedValue('page-token');
    iniciarReelFacebookMock.mockRejectedValue(
      new MetaGraphClientError('No se pudo iniciar el reel', 400, 100),
    );

    await processor.process(job('destino-1'));

    expect(destinoDoc.estado).toBe('error');
    expect(subirArchivoReelFacebookMock).not.toHaveBeenCalled();
  });
});
