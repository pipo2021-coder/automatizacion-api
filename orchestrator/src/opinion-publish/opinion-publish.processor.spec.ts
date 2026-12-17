import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Job } from 'bullmq';
import { Types } from 'mongoose';
import { RenderEventsGateway } from '../events/render-events.gateway';
import { Pagina } from '../paginas/pagina.schema';
import { cifrar } from '../paginas/wordpress-credenciales.util';
import { WordpressClient, WordpressClientError } from '../wordpress-publish/wordpress-client';
import { Columna } from '../opinion/columna.schema';
import { Columnista } from '../opinion/columnista.schema';
import { DestinoColumna } from '../opinion/destino-columna.schema';
import { ColumnistaSyncService } from '../opinion/columnista-sync.service';
import { OpinionPublishProcessor } from './opinion-publish.processor';

const CLAVE_TEST = '0'.repeat(64);

describe('OpinionPublishProcessor', () => {
  let processor: OpinionPublishProcessor;

  const destinoFindByIdMock = jest.fn();
  const columnaFindByIdMock = jest.fn();
  const columnistaFindByIdMock = jest.fn();
  const paginaFindByIdMock = jest.fn();
  const destinoCountMock = jest.fn();
  const columnaUpdateOneMock = jest.fn();
  const resolverEnSitioMock = jest.fn();
  const crearPostDeTipoMock = jest.fn();
  const actualizarPostDeTipoMock = jest.fn();
  const emitirCambioColumnaMock = jest.fn();

  const COLUMNA_ID = new Types.ObjectId();
  const PAGINA_ID = new Types.ObjectId();
  const COLUMNISTA_ID = new Types.ObjectId();

  // Los tres campos opcionales van declarados aunque el destino arranque sin
  // ellos: el processor los ESCRIBE y los tests los leen después. Sin
  // declararlos, el tipo inferido del literal no los tiene y `tsc` rompe.
  type DestinoMock = {
    id: string;
    columna_id: Types.ObjectId;
    pagina_id: Types.ObjectId;
    estado: string;
    intentos: number;
    save: jest.Mock;
    wp_post_id?: number;
    wp_post_url?: string;
    error_message?: string;
  };

  function destinoDoc(extra: Partial<DestinoMock> = {}): DestinoMock {
    return {
      id: 'destino-1',
      columna_id: COLUMNA_ID,
      pagina_id: PAGINA_ID,
      estado: 'pendiente',
      intentos: 0,
      save: jest.fn(),
      ...extra,
    };
  }

  function job(data = { destinoColumnaId: 'destino-1' }, attemptsMade = 0, attempts = 3): Job<any> {
    return { data, attemptsMade, opts: { attempts } } as unknown as Job<any>;
  }

  beforeEach(async () => {
    destinoFindByIdMock.mockReset();
    columnaFindByIdMock.mockReset().mockReturnValue({
      exec: jest.fn().mockResolvedValue({
        _id: COLUMNA_ID,
        id: COLUMNA_ID.toString(),
        usuario_id: new Types.ObjectId(),
        columnista_id: COLUMNISTA_ID,
        titulo: 'El Alto y lo que viene',
        cuerpo_html: '<p>Uno</p>',
        extracto: 'Bajada',
      }),
    });
    columnistaFindByIdMock.mockReset().mockReturnValue({
      exec: jest.fn().mockResolvedValue({ _id: COLUMNISTA_ID, slug: 'ana', nombre: 'Ana' }),
    });
    paginaFindByIdMock.mockReset().mockReturnValue({
      exec: jest.fn().mockResolvedValue({
        _id: PAGINA_ID,
        nombre: 'Altura Digital',
        wordpress_url: 'https://altura.bo',
        wordpress_usuario: 'u',
        wordpress_app_password_cifrado: cifrar('p', CLAVE_TEST),
      }),
    });
    destinoCountMock.mockReset().mockReturnValue({ exec: jest.fn().mockResolvedValue(0) });
    columnaUpdateOneMock.mockReset().mockReturnValue({ exec: jest.fn().mockResolvedValue(undefined) });
    resolverEnSitioMock.mockReset().mockResolvedValue({ termId: 18, mediaId: 71 });
    crearPostDeTipoMock.mockReset().mockResolvedValue({ id: 90, link: 'https://altura.bo/opinion/x' });
    actualizarPostDeTipoMock.mockReset().mockResolvedValue({ id: 90, link: 'https://altura.bo/opinion/x' });
    emitirCambioColumnaMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OpinionPublishProcessor,
        { provide: getModelToken(DestinoColumna.name), useValue: { findById: destinoFindByIdMock, countDocuments: destinoCountMock } },
        { provide: getModelToken(Columna.name), useValue: { findById: columnaFindByIdMock, updateOne: columnaUpdateOneMock } },
        { provide: getModelToken(Columnista.name), useValue: { findById: columnistaFindByIdMock } },
        { provide: getModelToken(Pagina.name), useValue: { findById: paginaFindByIdMock } },
        { provide: WordpressClient, useValue: { crearPostDeTipo: crearPostDeTipoMock, actualizarPostDeTipo: actualizarPostDeTipoMock } },
        { provide: ColumnistaSyncService, useValue: { resolverEnSitio: resolverEnSitioMock } },
        { provide: RenderEventsGateway, useValue: { emitirCambioColumna: emitirCambioColumnaMock } },
        { provide: ConfigService, useValue: { get: jest.fn(() => CLAVE_TEST) } },
      ],
    }).compile();

    processor = module.get(OpinionPublishProcessor);
  });

  it('publica con el term del columnista y su foto como featured_media', async () => {
    const destino = destinoDoc();
    destinoFindByIdMock.mockReturnValue({ exec: jest.fn().mockResolvedValue(destino) });

    await processor.process(job());

    expect(crearPostDeTipoMock).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://altura.bo' }),
      'opinion',
      {
        title: 'El Alto y lo que viene',
        content: '<p>Uno</p>',
        excerpt: 'Bajada',
        featuredMedia: 71,
        taxonomias: { columnista: [18] },
      },
    );
    expect(destino.estado).toBe('publicado');
    expect(destino.wp_post_id).toBe(90);
    expect(destino.wp_post_url).toBe('https://altura.bo/opinion/x');
  });

  it('actualiza in place cuando el destino ya tiene wp_post_id', async () => {
    destinoFindByIdMock.mockReturnValue({
      exec: jest.fn().mockResolvedValue(destinoDoc({ wp_post_id: 90 })),
    });

    await processor.process(job());

    expect(actualizarPostDeTipoMock).toHaveBeenCalled();
    expect(crearPostDeTipoMock).not.toHaveBeenCalled();
  });

  // Guarda contra jobs viejos encolados ANTES de un despublicar manual.
  it('no hace nada si el destino está despublicado', async () => {
    destinoFindByIdMock.mockReturnValue({
      exec: jest.fn().mockResolvedValue(destinoDoc({ estado: 'despublicado' })),
    });

    await processor.process(job());

    expect(resolverEnSitioMock).not.toHaveBeenCalled();
    expect(crearPostDeTipoMock).not.toHaveBeenCalled();
  });

  // WordPress publicaría el artículo SIN FIRMA. Nunca llegamos a llamarlo.
  it('marca error sin publicar si no se pudo resolver el columnista', async () => {
    const destino = destinoDoc();
    destinoFindByIdMock.mockReturnValue({ exec: jest.fn().mockResolvedValue(destino) });
    columnistaFindByIdMock.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });

    await processor.process(job());

    expect(crearPostDeTipoMock).not.toHaveBeenCalled();
    expect(destino.estado).toBe('error');
    expect(destino.error_message).toContain('columnista');
  });

  // La página borrada es el caso donde la columna SÍ está: si sus datos no
  // llegan a marcarError, la columna queda en 'procesando' para siempre y
  // reintentar vuelve a caer acá.
  it('página faltante: marca la columna completa y emite con el usuario', async () => {
    const destino = destinoDoc();
    destinoFindByIdMock.mockReturnValue({ exec: jest.fn().mockResolvedValue(destino) });
    paginaFindByIdMock.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });

    await processor.process(job());

    expect(destino.estado).toBe('error');
    expect(destino.error_message).toContain('página');
    expect(columnaUpdateOneMock).toHaveBeenCalledWith(
      { _id: COLUMNA_ID },
      { estado_general: 'completo' },
    );
    expect(emitirCambioColumnaMock).toHaveBeenCalledWith(
      expect.objectContaining({ usuarioId: expect.any(String) }),
    );
  });

  it('relanza un error transitorio mientras queden intentos', async () => {
    const destino = destinoDoc();
    destinoFindByIdMock.mockReturnValue({ exec: jest.fn().mockResolvedValue(destino) });
    crearPostDeTipoMock.mockRejectedValue(new WordpressClientError('502', 502));

    await expect(processor.process(job({ destinoColumnaId: 'destino-1' }, 0, 3))).rejects.toBeInstanceOf(
      WordpressClientError,
    );
    expect(destino.estado).not.toBe('error');
  });

  it('marca error permanente en el último intento', async () => {
    const destino = destinoDoc();
    destinoFindByIdMock.mockReturnValue({ exec: jest.fn().mockResolvedValue(destino) });
    crearPostDeTipoMock.mockRejectedValue(new WordpressClientError('502', 502));

    await processor.process(job({ destinoColumnaId: 'destino-1' }, 2, 3));

    expect(destino.estado).toBe('error');
    expect(destino.intentos).toBe(1);
  });

  it('un 403 no se reintenta aunque queden intentos', async () => {
    const destino = destinoDoc();
    destinoFindByIdMock.mockReturnValue({ exec: jest.fn().mockResolvedValue(destino) });
    crearPostDeTipoMock.mockRejectedValue(new WordpressClientError('sin permiso', 403));

    await processor.process(job({ destinoColumnaId: 'destino-1' }, 0, 3));

    expect(destino.estado).toBe('error');
  });

  it('marca la columna completa cuando no quedan destinos en vuelo', async () => {
    destinoFindByIdMock.mockReturnValue({ exec: jest.fn().mockResolvedValue(destinoDoc()) });

    await processor.process(job());

    expect(columnaUpdateOneMock).toHaveBeenCalledWith(
      { _id: COLUMNA_ID },
      { estado_general: 'completo' },
    );
  });

  it('cuenta los destinos programados como en vuelo: la columna no se cierra con destinos esperando su hora', async () => {
    destinoFindByIdMock.mockReturnValue({ exec: jest.fn().mockResolvedValue(destinoDoc()) });

    await processor.process(job());

    expect(destinoCountMock).toHaveBeenCalledWith(
      expect.objectContaining({
        estado: { $in: ['pendiente', 'publicando', 'programado'] },
      }),
    );
  });
});
