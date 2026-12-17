import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';
import { RenderEventsGateway } from '../events/render-events.gateway';
import { cifrar } from '../paginas/wordpress-credenciales.util';
import { Pagina } from '../paginas/pagina.schema';
import { WordpressClient, WordpressClientError } from '../wordpress-publish/wordpress-client';
import { OpinionPublishQueueService } from '../opinion-publish/opinion-publish-queue.service';
import { Columna } from './columna.schema';
import { Columnista } from './columnista.schema';
import { DestinoColumna } from './destino-columna.schema';
import { ColumnasService } from './columnas.service';

describe('ColumnasService', () => {
  let service: ColumnasService;

  // Modelos como variables nombradas del scope de describe (no inline en
  // `providers`): Task 6 extiende este mismo spec y necesita manejarlos por
  // nombre.
  const columnaModel = {
    create: jest.fn(),
    find: jest.fn(),
    findById: jest.fn(),
    countDocuments: jest.fn(),
    deleteOne: jest.fn(),
  };
  const destinoModel = {
    create: jest.fn(),
    find: jest.fn(),
    findOne: jest.fn(),
    deleteMany: jest.fn(),
    aggregate: jest.fn(),
  };
  const paginaModel = {
    find: jest.fn(),
    findById: jest.fn(),
  };
  const columnistaModel = {
    findById: jest.fn(),
  };
  const enqueueMock = jest.fn();
  const borrarPostDeTipoMock = jest.fn();
  const emitirCambioColumnaMock = jest.fn();

  const paginaFindExecMock = jest.fn();

  const COLUMNISTA_ID = new Types.ObjectId();
  const PAGINA_ID = new Types.ObjectId();

  beforeEach(async () => {
    columnaModel.create
      .mockReset()
      .mockImplementation((doc) => ({ ...doc, _id: new Types.ObjectId() }));
    columnaModel.find.mockReset();
    columnaModel.findById.mockReset();
    columnaModel.countDocuments.mockReset();
    columnaModel.deleteOne.mockReset().mockReturnValue({ exec: jest.fn().mockResolvedValue(undefined) });

    destinoModel.create.mockReset().mockImplementation(() => ({ id: 'destino-1' }));
    destinoModel.find.mockReset();
    destinoModel.findOne.mockReset();
    destinoModel.deleteMany.mockReset().mockReturnValue({ exec: jest.fn().mockResolvedValue(undefined) });
    destinoModel.aggregate.mockReset().mockResolvedValue([]);

    paginaFindExecMock.mockReset().mockResolvedValue([
      { _id: PAGINA_ID, nombre: 'Altura Digital', wordpress_url: 'https://altura.bo' },
    ]);
    paginaModel.find.mockReset().mockImplementation(() => ({ exec: paginaFindExecMock }));
    paginaModel.findById.mockReset();

    columnistaModel.findById.mockReset().mockReturnValue({
      exec: jest.fn().mockResolvedValue({ _id: COLUMNISTA_ID, activo: true, nombre: 'Ana' }),
    });

    enqueueMock.mockReset().mockResolvedValue(undefined);
    borrarPostDeTipoMock.mockReset();
    emitirCambioColumnaMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ColumnasService,
        { provide: getModelToken(Columna.name), useValue: columnaModel },
        { provide: getModelToken(DestinoColumna.name), useValue: destinoModel },
        { provide: getModelToken(Pagina.name), useValue: paginaModel },
        { provide: getModelToken(Columnista.name), useValue: columnistaModel },
        { provide: OpinionPublishQueueService, useValue: { enqueue: enqueueMock } },
        { provide: WordpressClient, useValue: { borrarPostDeTipo: borrarPostDeTipoMock } },
        { provide: ConfigService, useValue: { get: jest.fn(() => '0'.repeat(64)) } },
        {
          provide: RenderEventsGateway,
          useValue: { emitirCambioColumna: emitirCambioColumnaMock },
        },
      ],
    }).compile();

    service = module.get(ColumnasService);
  });

  const datosBase = () => ({
    usuarioId: new Types.ObjectId().toString(),
    columnistaId: COLUMNISTA_ID.toString(),
    titulo: 'El Alto y lo que viene',
    cuerpoHtml: '<p>Uno</p>',
    paginasIds: [PAGINA_ID.toString()],
  });

  it('sanitiza el cuerpo antes de guardarlo y deriva el texto plano', async () => {
    await service.crear({ ...datosBase(), cuerpoHtml: '<p>Uno</p><script>alert(1)</script>' });
    expect(columnaModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ cuerpo_html: '<p>Uno</p>', cuerpo_texto: 'Uno' }),
    );
  });

  // El titular y la bajada NO pasan por la allowlist del cuerpo, y el tema de
  // cada sitio imprime el título sin escapar. Se limpian al guardar para que la
  // base quede en texto llano.
  it('deja el titular y la bajada en texto llano al crear', async () => {
    await service.crear({
      ...datosBase(),
      titulo: '<script>alert(1)</script>Titular',
      extracto: '<b>Bajada</b>',
    });
    expect(columnaModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ titulo: 'Titular', extracto: 'Bajada' }),
    );
  });

  it('crea un destino por página y lo encola', async () => {
    await service.crear(datosBase());
    expect(destinoModel.create).toHaveBeenCalledTimes(1);
    expect(enqueueMock).toHaveBeenCalledWith('destino-1');
  });

  // WordPress acepta un `opinion` sin columnista y lo publica SIN FIRMA. La
  // validación es nuestra, acá y de nuevo en el processor.
  it('404 si el columnista no existe', async () => {
    columnistaModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
    await expect(service.crear(datosBase())).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechaza un columnista dado de baja', async () => {
    columnistaModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ _id: COLUMNISTA_ID, activo: false }),
    });
    await expect(service.crear(datosBase())).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza páginas sin sitio WordPress configurado', async () => {
    paginaFindExecMock.mockResolvedValue([{ _id: PAGINA_ID, nombre: 'Sin WP' }]);
    await expect(service.crear(datosBase())).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza una columna sin páginas', async () => {
    await expect(service.crear({ ...datosBase(), paginasIds: [] })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rechaza un cuerpo que queda vacío después de sanitizar', async () => {
    await expect(
      service.crear({ ...datosBase(), cuerpoHtml: '<script>alert(1)</script>' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('ciclo de vida', () => {
    const COLUMNA_ID = new Types.ObjectId();
    const DESTINO_ID = new Types.ObjectId();

    function montarColumna(destinos: any[]) {
      const columna = {
        _id: COLUMNA_ID,
        id: COLUMNA_ID.toString(),
        usuario_id: new Types.ObjectId(),
        titulo: 'T',
        cuerpo_html: '<p>Uno</p>',
        cuerpo_texto: 'Uno',
        // Declarado aunque arranque vacío: `actualizar` lo escribe y un test lo lee.
        extracto: undefined as string | undefined,
        save: jest.fn(),
      };
      columnaModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(columna) });
      destinoModel.find.mockReturnValue({
        exec: jest.fn().mockResolvedValue(destinos),
        // eliminar() cancela primero los programados: en estos tests no hay.
        select: () => ({ lean: () => ({ exec: async () => [] }) }),
      });
      return columna;
    }

    it('editar sanitiza el HTML nuevo y re-encola solo los publicados', async () => {
      const publicado = { id: 'd1', estado: 'publicado', wp_post_id: 90 };
      const enError = { id: 'd2', estado: 'error' };
      const columna = montarColumna([publicado, enError]);

      await service.actualizar(COLUMNA_ID.toString(), {
        cuerpoHtml: '<p>Dos</p><script>x</script>',
      });

      expect(columna.cuerpo_html).toBe('<p>Dos</p>');
      expect(columna.cuerpo_texto).toBe('Dos');
      expect(enqueueMock).toHaveBeenCalledTimes(1);
      expect(enqueueMock).toHaveBeenCalledWith('d1');
    });

    it('editar deja el titular y la bajada en texto llano', async () => {
      const columna = montarColumna([]);

      await service.actualizar(COLUMNA_ID.toString(), {
        titulo: '<script>alert(1)</script>Otro',
        extracto: '<b>Otra bajada</b>',
      });

      expect(columna.titulo).toBe('Otro');
      expect(columna.extracto).toBe('Otra bajada');
    });

    it('editar falla si hay una publicación en curso', async () => {
      montarColumna([{ id: 'd1', estado: 'publicando' }]);
      await expect(
        service.actualizar(COLUMNA_ID.toString(), { titulo: 'Otro' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('reintentar pasa de error a pendiente y encola', async () => {
      montarColumna([]);
      const destino = { id: DESTINO_ID.toString(), estado: 'error', save: jest.fn() };
      destinoModel.findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(destino) });

      await service.reintentarDestino(COLUMNA_ID.toString(), DESTINO_ID.toString());

      expect(destino.estado).toBe('pendiente');
      expect(enqueueMock).toHaveBeenCalledWith(DESTINO_ID.toString());
    });

    it('reintentar rechaza un destino publicado', async () => {
      montarColumna([]);
      destinoModel.findOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ estado: 'publicado' }),
      });
      await expect(
        service.reintentarDestino(COLUMNA_ID.toString(), DESTINO_ID.toString()),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    // El post real se borra PRIMERO: si WordPress falla, el destino queda
    // intacto y se puede reintentar.
    it('despublicar borra el post real antes de tocar el destino', async () => {
      montarColumna([]);
      const destino = {
        id: DESTINO_ID.toString(),
        estado: 'publicado',
        wp_post_id: 90,
        pagina_id: PAGINA_ID,
        save: jest.fn(),
      };
      destinoModel.findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(destino) });
      paginaModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          _id: PAGINA_ID,
          wordpress_url: 'https://altura.bo',
          wordpress_usuario: 'u',
          wordpress_app_password_cifrado: cifrar('p', '0'.repeat(64)),
        }),
      });

      await service.despublicarDestino(COLUMNA_ID.toString(), DESTINO_ID.toString());

      // Contra la ruta del post type `opinion`, no la de `posts`: con `posts`
      // WordPress devuelve 404 y el destino nunca se puede despublicar.
      expect(borrarPostDeTipoMock).toHaveBeenCalledWith(expect.anything(), 'opinion', 90);
      expect(destino.estado).toBe('despublicado');
      expect(destino.wp_post_id).toBeUndefined();
      expect(emitirCambioColumnaMock).toHaveBeenCalled();
    });

    it('despublicar deja el destino intacto si WordPress falla', async () => {
      montarColumna([]);
      const destino = {
        id: DESTINO_ID.toString(),
        estado: 'publicado',
        wp_post_id: 90,
        pagina_id: PAGINA_ID,
        save: jest.fn(),
      };
      destinoModel.findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(destino) });
      paginaModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          _id: PAGINA_ID,
          wordpress_url: 'https://altura.bo',
          wordpress_usuario: 'u',
          wordpress_app_password_cifrado: cifrar('p', '0'.repeat(64)),
        }),
      });
      borrarPostDeTipoMock.mockRejectedValue(new WordpressClientError('no anda', 500));

      await expect(
        service.despublicarDestino(COLUMNA_ID.toString(), DESTINO_ID.toString()),
      ).rejects.toBeInstanceOf(BadGatewayException);
      expect(destino.estado).toBe('publicado');
    });

    it('eliminar borra los posts publicados y después la columna', async () => {
      montarColumna([
        { estado: 'publicado', wp_post_id: 90, pagina_id: PAGINA_ID },
        { estado: 'error', pagina_id: PAGINA_ID },
      ]);
      paginaModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          _id: PAGINA_ID,
          wordpress_url: 'https://altura.bo',
          wordpress_usuario: 'u',
          wordpress_app_password_cifrado: cifrar('p', '0'.repeat(64)),
        }),
      });

      const resultado = await service.eliminar(COLUMNA_ID.toString());

      expect(borrarPostDeTipoMock).toHaveBeenCalledTimes(1);
      expect(resultado.resultadosPorPagina).toHaveLength(1);
      expect(destinoModel.deleteMany).toHaveBeenCalledWith({ columna_id: COLUMNA_ID });
      expect(columnaModel.deleteOne).toHaveBeenCalledWith({ _id: COLUMNA_ID });
      expect(resultado.columnaEliminada).toBe(true);
      // El orden importa: borrar el post real siempre antes que cualquier
      // borrado local, tanto de destinos como de la columna.
      expect(borrarPostDeTipoMock.mock.invocationCallOrder[0]).toBeLessThan(
        destinoModel.deleteMany.mock.invocationCallOrder[0],
      );
      expect(destinoModel.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
        columnaModel.deleteOne.mock.invocationCallOrder[0],
      );
    });

    it('eliminar con fallo parcial conserva el destino fallido y la columna', async () => {
      const DESTINO_FALLIDO_ID = new Types.ObjectId();
      const DESTINO_OK_ID = new Types.ObjectId();
      montarColumna([
        { _id: DESTINO_FALLIDO_ID, estado: 'publicado', wp_post_id: 90, pagina_id: PAGINA_ID },
        { _id: DESTINO_OK_ID, estado: 'publicado', wp_post_id: 91, pagina_id: PAGINA_ID },
      ]);
      paginaModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          _id: PAGINA_ID,
          wordpress_url: 'https://altura.bo',
          wordpress_usuario: 'u',
          wordpress_app_password_cifrado: cifrar('p', '0'.repeat(64)),
        }),
      });
      borrarPostDeTipoMock
        .mockRejectedValueOnce(new WordpressClientError('no anda', 500))
        .mockResolvedValueOnce(undefined);

      const resultado = await service.eliminar(COLUMNA_ID.toString());

      expect(destinoModel.deleteMany).toHaveBeenCalledWith({
        columna_id: COLUMNA_ID,
        _id: { $nin: [DESTINO_FALLIDO_ID] },
      });
      expect(columnaModel.deleteOne).not.toHaveBeenCalled();
      expect(resultado.columnaEliminada).toBe(false);
    });

    // Si el post ya no está en WordPress, el objetivo del borrado YA se cumplió.
    // Tratar el 404 como fallo es lo que dejaba la columna trabada para siempre:
    // el primer intento borraba el post pero la respuesta no volvía (Cloudflare),
    // y todo reintento posterior recibía 404 y conservaba la columna.
    it('eliminar cuenta un post que ya no existe (404) como borrado', async () => {
      montarColumna([{ estado: 'publicado', wp_post_id: 90, pagina_id: PAGINA_ID }]);
      paginaModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          _id: PAGINA_ID,
          wordpress_url: 'https://altura.bo',
          wordpress_usuario: 'u',
          wordpress_app_password_cifrado: cifrar('p', '0'.repeat(64)),
        }),
      });
      borrarPostDeTipoMock.mockRejectedValue(
        new WordpressClientError('El ID de la entrada no es válido.', 404),
      );

      const resultado = await service.eliminar(COLUMNA_ID.toString());

      expect(resultado.resultadosPorPagina[0].borrado).toBe(true);
      expect(resultado.columnaEliminada).toBe(true);
      expect(columnaModel.deleteOne).toHaveBeenCalled();
    });

    it('despublicar cuenta un post que ya no existe (404) como despublicado', async () => {
      montarColumna([]);
      const destino = {
        id: DESTINO_ID.toString(),
        estado: 'publicado',
        wp_post_id: 90,
        pagina_id: PAGINA_ID,
        save: jest.fn(),
      };
      destinoModel.findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(destino) });
      paginaModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          _id: PAGINA_ID,
          wordpress_url: 'https://altura.bo',
          wordpress_usuario: 'u',
          wordpress_app_password_cifrado: cifrar('p', '0'.repeat(64)),
        }),
      });
      borrarPostDeTipoMock.mockRejectedValue(
        new WordpressClientError('El ID de la entrada no es válido.', 404),
      );

      await service.despublicarDestino(COLUMNA_ID.toString(), DESTINO_ID.toString());

      expect(destino.estado).toBe('despublicado');
    });

    // El fan-out secuencial hacía que el total fuera la SUMA de ~20 sitios, y con
    // un sitio lento el DELETE se pasaba de los 300s de nginx (504 en el browser,
    // aunque el backend siguiera trabajando).
    it('eliminar borra los medios en paralelo, no de a uno', async () => {
      montarColumna([
        { _id: new Types.ObjectId(), estado: 'publicado', wp_post_id: 90, pagina_id: PAGINA_ID },
        { _id: new Types.ObjectId(), estado: 'publicado', wp_post_id: 91, pagina_id: PAGINA_ID },
        { _id: new Types.ObjectId(), estado: 'publicado', wp_post_id: 92, pagina_id: PAGINA_ID },
      ]);
      paginaModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          _id: PAGINA_ID,
          wordpress_url: 'https://altura.bo',
          wordpress_usuario: 'u',
          wordpress_app_password_cifrado: cifrar('p', '0'.repeat(64)),
        }),
      });
      let enVuelo = 0;
      let maxEnVuelo = 0;
      borrarPostDeTipoMock.mockImplementation(async () => {
        enVuelo += 1;
        maxEnVuelo = Math.max(maxEnVuelo, enVuelo);
        await new Promise((resolve) => setImmediate(resolve));
        enVuelo -= 1;
      });

      await service.eliminar(COLUMNA_ID.toString());

      expect(borrarPostDeTipoMock).toHaveBeenCalledTimes(3);
      expect(maxEnVuelo).toBeGreaterThan(1);
    });

    it('eliminar trata "página no encontrada" como fallo: no borra destino ni columna', async () => {
      const DESTINO_ID_SIN_PAGINA = new Types.ObjectId();
      montarColumna([
        {
          _id: DESTINO_ID_SIN_PAGINA,
          estado: 'publicado',
          wp_post_id: 90,
          pagina_id: PAGINA_ID,
        },
      ]);
      paginaModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });

      const resultado = await service.eliminar(COLUMNA_ID.toString());

      expect(resultado.resultadosPorPagina).toEqual([
        { paginaId: PAGINA_ID.toString(), borrado: false, error: 'Página no encontrada' },
      ]);
      expect(destinoModel.deleteMany).toHaveBeenCalledWith({
        columna_id: COLUMNA_ID,
        _id: { $nin: [DESTINO_ID_SIN_PAGINA] },
      });
      expect(columnaModel.deleteOne).not.toHaveBeenCalled();
      expect(resultado.columnaEliminada).toBe(false);
    });
  });
});
