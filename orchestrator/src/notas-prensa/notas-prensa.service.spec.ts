import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';
import { RenderEventsGateway } from '../events/render-events.gateway';
import { Pagina } from '../paginas/pagina.schema';
import { cifrar } from '../paginas/wordpress-credenciales.util';
import { WordpressClient, WordpressClientError } from '../wordpress-publish/wordpress-client';
import { WordpressPublishQueueService } from '../wordpress-publish/wordpress-publish-queue.service';
import { DestinoWordpress } from './destino-wordpress.schema';
import { NotaPrensa } from './nota-prensa.schema';
import { NotasPrensaService } from './notas-prensa.service';

const CLAVE_TEST = '0'.repeat(64);

describe('NotasPrensaService', () => {
  let service: NotasPrensaService;

  const notaCreateMock = jest.fn();
  const destinoCreateMock = jest.fn();
  const paginaFindExecMock = jest.fn();
  const enqueueMock = jest.fn();
  const emitirCambioNotaWordpressMock = jest.fn();

  beforeEach(async () => {
    notaCreateMock.mockReset();
    destinoCreateMock.mockReset();
    paginaFindExecMock.mockReset();
    enqueueMock.mockReset().mockResolvedValue(undefined);
    emitirCambioNotaWordpressMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotasPrensaService,
        {
          provide: getModelToken(NotaPrensa.name),
          useValue: { create: notaCreateMock, find: jest.fn(), findById: jest.fn() },
        },
        {
          provide: getModelToken(DestinoWordpress.name),
          useValue: {
            create: destinoCreateMock,
            find: jest.fn(),
            findOne: jest.fn(),
            deleteMany: jest.fn(),
            updateMany: jest.fn(() => ({ exec: jest.fn().mockResolvedValue(undefined) })),
          },
        },
        {
          provide: getModelToken(Pagina.name),
          useValue: { find: jest.fn(() => ({ exec: paginaFindExecMock })), findById: jest.fn() },
        },
        {
          provide: WordpressPublishQueueService,
          useValue: { enqueue: enqueueMock },
        },
        {
          provide: WordpressClient,
          useValue: {},
        },
        {
          provide: ConfigService,
          useValue: { get: jest.fn(() => CLAVE_TEST) },
        },
        {
          provide: RenderEventsGateway,
          useValue: { emitirCambioNotaWordpress: emitirCambioNotaWordpressMock },
        },
      ],
    }).compile();

    service = module.get<NotasPrensaService>(NotasPrensaService);
  });

  describe('crear', () => {
    const paginaId1 = new Types.ObjectId();
    const paginaId2 = new Types.ObjectId();

    it('crea la nota, un DestinoWordpress por página, y encola cada uno', async () => {
      paginaFindExecMock.mockResolvedValue([
        { _id: paginaId1, nombre: 'Radar Illimani', wordpress_url: 'http://localhost:8086' },
        { _id: paginaId2, nombre: 'Soy Paceño', wordpress_url: 'http://localhost:8081' },
      ]);
      const notaCreada = { _id: new Types.ObjectId() };
      notaCreateMock.mockResolvedValue(notaCreada);
      destinoCreateMock
        .mockResolvedValueOnce({ id: 'destino-1' })
        .mockResolvedValueOnce({ id: 'destino-2' });

      const resultado = await service.crear({
        usuarioId: new Types.ObjectId().toString(),
        titulo: 'Un titular',
        cuerpo: 'Cuerpo',
        imagenesPaths: ['/uploads/imagen.jpg'],
        categoriaSlug: 'deportes',
        paginasIds: [paginaId1.toString(), paginaId2.toString()],
      });

      expect(resultado).toBe(notaCreada);
      expect(destinoCreateMock).toHaveBeenCalledTimes(2);
      expect(enqueueMock).toHaveBeenCalledWith('destino-1');
      expect(enqueueMock).toHaveBeenCalledWith('destino-2');
    });

    it('pasa el extracto a NotaPrensa.create cuando se manda', async () => {
      paginaFindExecMock.mockResolvedValue([
        { _id: paginaId1, nombre: 'Radar Illimani', wordpress_url: 'http://localhost:8086' },
      ]);
      notaCreateMock.mockResolvedValue({ _id: new Types.ObjectId() });
      destinoCreateMock.mockResolvedValue({ id: 'destino-1' });

      await service.crear({
        usuarioId: new Types.ObjectId().toString(),
        titulo: 'Un titular',
        cuerpo: 'Cuerpo',
        imagenesPaths: ['/uploads/imagen.jpg'],
        categoriaSlug: 'deportes',
        paginasIds: [paginaId1.toString()],
        extracto: 'Una bajada corta',
      });

      expect(notaCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({ extracto: 'Una bajada corta' }),
      );
    });

    it('rechaza con BadRequestException si alguna página no tiene WordPress configurado', async () => {
      paginaFindExecMock.mockResolvedValue([
        { _id: paginaId1, nombre: 'Radar Illimani', wordpress_url: 'http://localhost:8086' },
        { _id: paginaId2, nombre: 'Sin Sitio', wordpress_url: undefined },
      ]);

      await expect(
        service.crear({
          usuarioId: new Types.ObjectId().toString(),
          titulo: 't',
          cuerpo: 'c',
          imagenesPaths: ['/uploads/imagen.jpg'],
          categoriaSlug: 'deportes',
          paginasIds: [paginaId1.toString(), paginaId2.toString()],
        }),
      ).rejects.toThrow(/Sin Sitio/);
      expect(notaCreateMock).not.toHaveBeenCalled();
    });

    it('rechaza con NotFoundException si alguna página no existe', async () => {
      paginaFindExecMock.mockResolvedValue([
        { _id: paginaId1, nombre: 'Radar Illimani', wordpress_url: 'http://localhost:8086' },
      ]);

      await expect(
        service.crear({
          usuarioId: new Types.ObjectId().toString(),
          titulo: 't',
          cuerpo: 'c',
          imagenesPaths: ['/uploads/imagen.jpg'],
          categoriaSlug: 'deportes',
          paginasIds: [paginaId1.toString(), paginaId2.toString()],
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('rechaza con BadRequestException si no se eligió ninguna página', async () => {
      await expect(
        service.crear({
          usuarioId: new Types.ObjectId().toString(),
          titulo: 't',
          cuerpo: 'c',
          imagenesPaths: ['/uploads/imagen.jpg'],
          categoriaSlug: 'deportes',
          paginasIds: [],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('reparte las imágenes round-robin entre los destinos (2 imágenes, 3 páginas → la 3ra repite la 1ra)', async () => {
      const p1 = new Types.ObjectId();
      const p2 = new Types.ObjectId();
      const p3 = new Types.ObjectId();
      paginaFindExecMock.mockResolvedValue([
        { _id: p1, nombre: 'P1', wordpress_url: 'http://localhost:8081' },
        { _id: p2, nombre: 'P2', wordpress_url: 'http://localhost:8082' },
        { _id: p3, nombre: 'P3', wordpress_url: 'http://localhost:8083' },
      ]);
      notaCreateMock.mockResolvedValue({ _id: new Types.ObjectId() });
      destinoCreateMock.mockResolvedValue({ id: 'destino' });

      await service.crear({
        usuarioId: new Types.ObjectId().toString(),
        titulo: 't',
        cuerpo: 'c',
        imagenesPaths: ['/up/a.jpg', '/up/b.jpg'],
        categoriaSlug: 'deportes',
        paginasIds: [p1, p2, p3].map(String),
      });
      const imagenes = destinoCreateMock.mock.calls.map((c) => c[0].imagen_path);
      expect(imagenes).toEqual(['/up/a.jpg', '/up/b.jpg', '/up/a.jpg']);
    });

    it('guarda imagenes_paths completo, imagen_path = primera, y reescribir_ia según el flag', async () => {
      paginaFindExecMock.mockResolvedValue([
        { _id: paginaId1, nombre: 'Radar Illimani', wordpress_url: 'http://localhost:8086' },
      ]);
      notaCreateMock.mockResolvedValue({ _id: new Types.ObjectId() });
      destinoCreateMock.mockResolvedValue({ id: 'destino-1' });

      await service.crear({
        usuarioId: new Types.ObjectId().toString(),
        titulo: 't',
        cuerpo: 'c',
        imagenesPaths: ['/up/a.jpg', '/up/b.jpg'],
        categoriaSlug: 'deportes',
        paginasIds: [paginaId1].map(String),
        reescribirIa: true,
      });
      expect(notaCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          imagenes_paths: ['/up/a.jpg', '/up/b.jpg'],
          imagen_path: '/up/a.jpg',
          reescribir_ia: true,
        }),
      );
    });

    it('sin flag, reescribir_ia queda en false (notas del Módulo D)', async () => {
      paginaFindExecMock.mockResolvedValue([
        { _id: paginaId1, nombre: 'Radar Illimani', wordpress_url: 'http://localhost:8086' },
      ]);
      notaCreateMock.mockResolvedValue({ _id: new Types.ObjectId() });
      destinoCreateMock.mockResolvedValue({ id: 'destino-1' });

      await service.crear({
        usuarioId: new Types.ObjectId().toString(),
        titulo: 't',
        cuerpo: 'c',
        imagenesPaths: ['/up/a.jpg'],
        categoriaSlug: 'deportes',
        paginasIds: [paginaId1].map(String),
      });
      expect(notaCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({ reescribir_ia: false }),
      );
    });

    it('guarda el origen recibido, con default usuario si no viene', async () => {
      paginaFindExecMock.mockResolvedValue([
        { _id: paginaId1, nombre: 'Radar Illimani', wordpress_url: 'http://localhost:8086' },
      ]);
      notaCreateMock.mockResolvedValue({ _id: new Types.ObjectId() });
      destinoCreateMock.mockResolvedValue({ id: 'destino-1' });

      const base = {
        usuarioId: new Types.ObjectId().toString(),
        titulo: 't',
        cuerpo: 'c',
        imagenesPaths: ['/up/a.jpg'],
        categoriaSlug: 'deportes',
        paginasIds: [paginaId1].map(String),
      };

      await service.crear({ ...base, origen: 'scraper' });
      expect(notaCreateMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ origen: 'scraper' }),
      );

      await service.crear(base);
      expect(notaCreateMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ origen: 'usuario' }),
      );
    });

    it('crear() persiste destacar_portada y posicion_portada', async () => {
      paginaFindExecMock.mockResolvedValue([
        { _id: paginaId1, nombre: 'Radar Illimani', wordpress_url: 'http://localhost:8086' },
      ]);
      notaCreateMock.mockResolvedValue({ _id: new Types.ObjectId() });
      destinoCreateMock.mockResolvedValue({ id: 'destino-1' });

      await service.crear({
        usuarioId: new Types.ObjectId().toString(),
        titulo: 't',
        cuerpo: 'c',
        imagenesPaths: ['/up/a.jpg'],
        categoriaSlug: 'deportes',
        paginasIds: [paginaId1].map(String),
        destacarPortada: true,
        posicionPortada: 1,
      });
      expect(notaCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({ destacar_portada: true, posicion_portada: 1 }),
      );
    });

    it('crear() sin flag deja destacar_portada en false', async () => {
      paginaFindExecMock.mockResolvedValue([
        { _id: paginaId1, nombre: 'Radar Illimani', wordpress_url: 'http://localhost:8086' },
      ]);
      notaCreateMock.mockResolvedValue({ _id: new Types.ObjectId() });
      destinoCreateMock.mockResolvedValue({ id: 'destino-1' });

      await service.crear({
        usuarioId: new Types.ObjectId().toString(),
        titulo: 't',
        cuerpo: 'c',
        imagenesPaths: ['/up/a.jpg'],
        categoriaSlug: 'deportes',
        paginasIds: [paginaId1].map(String),
      });
      expect(notaCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({ destacar_portada: false }),
      );
    });

    it('rechaza crear sin ninguna imagen', async () => {
      await expect(
        service.crear({
          usuarioId: new Types.ObjectId().toString(),
          titulo: 't',
          cuerpo: 'c',
          imagenesPaths: [],
          categoriaSlug: 'deportes',
          paginasIds: [paginaId1].map(String),
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('persiste cuerpo_html y extracto_html cuando vienen', async () => {
      paginaFindExecMock.mockResolvedValue([
        { _id: paginaId1, nombre: 'Radar Illimani', wordpress_url: 'http://localhost:8086' },
      ]);
      notaCreateMock.mockResolvedValue({ _id: new Types.ObjectId() });
      destinoCreateMock.mockResolvedValue({ id: 'destino-1' });

      await service.crear({
        usuarioId: new Types.ObjectId().toString(),
        titulo: 'T',
        cuerpo: 'Texto plano.',
        cuerpoHtml: '<p>Texto plano.</p>',
        extracto: 'Bajada.',
        extractoHtml: '<strong>Bajada.</strong>',
        imagenesPaths: ['/up/a.jpg'],
        categoriaSlug: 'sociedad',
        paginasIds: [paginaId1.toString()],
      });

      expect(notaCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          cuerpo: 'Texto plano.',
          cuerpo_html: '<p>Texto plano.</p>',
          extracto_html: '<strong>Bajada.</strong>',
        }),
      );
    });
  });

  describe('listar', () => {
    // sort/select/skip/limit/lean devuelven la misma query; exec resuelve
    // con las notas dadas — cubre el camino plano y el paginado.
    function mockListado(notas: unknown[], total = notas.length) {
      const query: Record<string, unknown> = {
        exec: jest.fn().mockResolvedValue(notas),
      };
      for (const metodo of ['sort', 'select', 'skip', 'limit', 'lean']) {
        query[metodo] = jest.fn(() => query);
      }
      (service as any).notaPrensaModel.find = jest.fn(() => query);
      (service as any).notaPrensaModel.countDocuments = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue(total),
      }));
      (service as any).destinoWordpressModel.aggregate = jest
        .fn()
        .mockResolvedValue([]);
      return query;
    }

    it('listado compartido: un regular también ve todas las notas, proyectadas sin cuerpo', async () => {
      const usuarioId = new Types.ObjectId().toString();
      const notas = [{ _id: new Types.ObjectId(), titulo: 'Una nota' }];
      const query = mockListado(notas);

      const resultado = await service.listar({
        sub: usuarioId,
        email: 'a@a.com',
        rol: 'regular',
      });

      expect(resultado).toEqual([
        expect.objectContaining({
          titulo: 'Una nota',
          destinos_resumen: { programado: 0, pendiente: 0, publicando: 0, publicado: 0, error: 0, despublicado: 0 },
        }),
      ]);
      // Sin filtro por usuario_id (pedido de producto 2026-07-30): antes cada
      // regular veía solo las suyas.
      expect((service as any).notaPrensaModel.find).toHaveBeenCalledWith({});
      // La proyección es el fix principal: `cuerpo` era ~85% del payload.
      expect(query.select).toHaveBeenCalledWith(
        'titulo categoria_slug paginas_ids estado_general createdAt origen reescribir_ia',
      );
    });

    it('admin ve todas, igual que siempre', async () => {
      mockListado([]);

      await service.listar({ sub: 'u1', email: 'a@a.com', rol: 'admin' });

      expect((service as any).notaPrensaModel.find).toHaveBeenCalledWith({});
    });

    it('sin page devuelve array plano (retro-compatibilidad con el front deployado)', async () => {
      mockListado([]);

      const resultado = await service.listar({
        sub: 'u1',
        email: 'a@a.com',
        rol: 'admin',
      });

      expect(Array.isArray(resultado)).toBe(true);
    });

    it('con page devuelve { items, total, page, limit } y aplica skip/limit', async () => {
      const notas = [{ _id: new Types.ObjectId(), titulo: 'N' }];
      const query = mockListado(notas, 31);

      const resultado = await service.listar(
        { sub: 'u1', email: 'a@a.com', rol: 'admin' },
        { page: 2, limit: 15 },
      );

      expect(resultado).toEqual(
        expect.objectContaining({ total: 31, page: 2, limit: 15 }),
      );
      expect(query.skip).toHaveBeenCalledWith(15);
      expect(query.limit).toHaveBeenCalledWith(15);
    });

    it('suma los destinos por estado en destinos_resumen con un solo aggregate', async () => {
      const notaId = new Types.ObjectId();
      mockListado([{ _id: notaId, titulo: 'N' }]);
      (service as any).destinoWordpressModel.aggregate = jest.fn().mockResolvedValue([
        { _id: { nota_id: notaId, estado: 'publicado' }, n: 3 },
        { _id: { nota_id: notaId, estado: 'error' }, n: 1 },
      ]);

      const resultado = (await service.listar({
        sub: 'u1',
        email: 'a@a.com',
        rol: 'admin',
      })) as unknown as Array<{ destinos_resumen: Record<string, number> }>;

      expect(resultado[0].destinos_resumen).toEqual({
        programado: 0,
        pendiente: 0,
        publicando: 0,
        publicado: 3,
        error: 1,
        despublicado: 0,
      });
      expect(
        (service as any).destinoWordpressModel.aggregate,
      ).toHaveBeenCalledTimes(1);
    });

    it('expone origen en cada item, derivándolo de reescribir_ia en notas legacy sin el campo', async () => {
      mockListado([
        // Nota nueva: origen explícito manda, aunque reescribir_ia contradiga.
        { _id: new Types.ObjectId(), titulo: 'nueva', origen: 'scraper', reescribir_ia: true },
        // Legacy de la UI (reescribir_ia true) y legacy del scraper (false).
        { _id: new Types.ObjectId(), titulo: 'legacy equipo', reescribir_ia: true },
        { _id: new Types.ObjectId(), titulo: 'legacy scraper', reescribir_ia: false },
      ]);

      const resultado = (await service.listar({
        sub: 'u1',
        email: 'a@a.com',
        rol: 'admin',
      })) as unknown as Array<{ origen: string; reescribir_ia?: boolean }>;

      expect(resultado.map((n) => n.origen)).toEqual(['scraper', 'usuario', 'scraper']);
      // reescribir_ia es solo insumo del fallback — no viaja al front.
      expect(resultado.every((n) => !('reescribir_ia' in n))).toBe(true);
    });
  });

  describe('obtener', () => {
    it('devuelve la nota y sus destinos si el usuario es dueño', async () => {
      const notaId = new Types.ObjectId().toString();
      const nota = { _id: notaId, usuario_id: { toString: () => 'u1' } };
      (service as any).notaPrensaModel.findById = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue(nota),
      }));
      const destinos = [{ estado: 'publicado' }];
      (service as any).destinoWordpressModel.find = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue(destinos),
      }));

      const resultado = await service.obtener(notaId, {
        sub: 'u1',
        email: 'a@a.com',
        rol: 'regular',
      });

      expect(resultado).toEqual({ nota, destinos });
    });

    it('lanza NotFoundException si la nota no existe', async () => {
      (service as any).notaPrensaModel.findById = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue(null),
      }));

      await expect(
        service.obtener(new Types.ObjectId().toString(), {
          sub: 'u1',
          email: 'a@a.com',
          rol: 'regular',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('lectura compartida: un regular puede abrir una nota ajena', async () => {
      // Coherente con el listado compartido (2026-07-30) — si la lista muestra
      // todas, abrir una ajena no puede dar 403. Editar/eliminar siguen
      // restringidos (ver tests de actualizar/eliminar).
      const notaId = new Types.ObjectId().toString();
      const nota = { _id: notaId, usuario_id: { toString: () => 'otro-usuario' } };
      (service as any).notaPrensaModel.findById = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue(nota),
      }));
      (service as any).destinoWordpressModel.find = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue([]),
      }));

      const resultado = await service.obtener(notaId, {
        sub: 'u1',
        email: 'a@a.com',
        rol: 'regular',
      });

      expect(resultado).toEqual({ nota, destinos: [] });
    });
  });

  describe('reintentarDestino', () => {
    it('vuelve el destino a pendiente y lo re-encola si estaba en error', async () => {
      const notaId = new Types.ObjectId().toString();
      const destinoId = new Types.ObjectId().toString();
      (service as any).notaPrensaModel.findById = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue({ _id: notaId, usuario_id: { toString: () => 'u1' } }),
      }));
      const destinoSaveMock = jest.fn().mockResolvedValue(undefined);
      const destinoDoc = { id: destinoId, estado: 'error', save: destinoSaveMock };
      (service as any).destinoWordpressModel.findOne = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue(destinoDoc),
      }));

      const resultado = await service.reintentarDestino(notaId, destinoId, {
        sub: 'u1',
        email: 'a@a.com',
        rol: 'regular',
      });

      expect(resultado.estado).toBe('pendiente');
      expect(destinoSaveMock).toHaveBeenCalled();
      expect(enqueueMock).toHaveBeenCalledWith(destinoId);
    });

    it('rechaza con BadRequestException si el destino no está en error', async () => {
      const notaId = new Types.ObjectId().toString();
      const destinoId = new Types.ObjectId().toString();
      (service as any).notaPrensaModel.findById = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue({ _id: notaId, usuario_id: { toString: () => 'u1' } }),
      }));
      (service as any).destinoWordpressModel.findOne = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue({ id: destinoId, estado: 'publicado' }),
      }));

      await expect(
        service.reintentarDestino(notaId, destinoId, { sub: 'u1', email: 'a@a.com', rol: 'regular' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('acepta un destino despublicado y lo re-encola', async () => {
      const notaId = new Types.ObjectId().toString();
      const destinoId = new Types.ObjectId().toString();
      (service as any).notaPrensaModel.findById = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue({ _id: notaId, usuario_id: { toString: () => 'u1' } }),
      }));
      const destinoSaveMock = jest.fn().mockResolvedValue(undefined);
      const destinoDoc = { id: destinoId, estado: 'despublicado', save: destinoSaveMock };
      (service as any).destinoWordpressModel.findOne = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue(destinoDoc),
      }));

      const resultado = await service.reintentarDestino(notaId, destinoId, {
        sub: 'u1',
        email: 'a@a.com',
        rol: 'regular',
      });

      expect(resultado.estado).toBe('pendiente');
      expect(enqueueMock).toHaveBeenCalledWith(destinoId);
    });

    it('sigue rechazando un destino publicado', async () => {
      const notaId = new Types.ObjectId().toString();
      const destinoId = new Types.ObjectId().toString();
      (service as any).notaPrensaModel.findById = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue({ _id: notaId, usuario_id: { toString: () => 'u1' } }),
      }));
      (service as any).destinoWordpressModel.findOne = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue({ id: destinoId, estado: 'publicado' }),
      }));

      await expect(
        service.reintentarDestino(notaId, destinoId, { sub: 'u1', email: 'a@a.com', rol: 'regular' }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('despublicarDestino', () => {
    const notaId = new Types.ObjectId();
    const destinoId = new Types.ObjectId();
    const paginaId = new Types.ObjectId();
    const usuarioAdmin = { sub: 'admin1', email: 'admin@a.com', rol: 'admin' as const };

    let destino: any;
    let destinoFindOneExecMock: jest.Mock;
    let borrarPostMock: jest.Mock;

    beforeEach(() => {
      (service as any).notaPrensaModel.findById = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue({
          _id: notaId,
          id: notaId.toString(),
          usuario_id: { toString: () => 'admin1' },
        }),
      }));

      destino = {
        id: destinoId.toString(),
        _id: destinoId,
        pagina_id: paginaId,
        estado: 'publicado',
        wp_post_id: 55,
        wp_post_url: 'https://sitio/p/55',
        save: jest.fn().mockResolvedValue(undefined),
      };
      destinoFindOneExecMock = jest.fn().mockResolvedValue(destino);
      (service as any).destinoWordpressModel.findOne = jest.fn(() => ({
        exec: destinoFindOneExecMock,
      }));

      (service as any).paginaModel.findById = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue({
          wordpress_url: 'http://localhost:8086',
          wordpress_usuario: 'admin',
          wordpress_app_password_cifrado: cifrar('app-pass', CLAVE_TEST),
        }),
      }));

      borrarPostMock = jest.fn().mockResolvedValue(undefined);
      (service as any).wordpressClient.borrarPost = borrarPostMock;
    });

    it('borra el post real y deja el destino despublicado, limpio y notificado', async () => {
      const resultado = await service.despublicarDestino(
        notaId.toString(),
        destinoId.toString(),
        usuarioAdmin,
      );
      expect(borrarPostMock).toHaveBeenCalledWith(expect.anything(), 55);
      expect(destino.estado).toBe('despublicado');
      expect(destino.wp_post_id).toBeUndefined();
      expect(destino.wp_post_url).toBeUndefined();
      expect(destino.save).toHaveBeenCalled();
      expect(emitirCambioNotaWordpressMock).toHaveBeenCalledWith(
        expect.objectContaining({ estado: 'despublicado', destinoId: destino.id }),
      );
      expect(resultado).toBe(destino);
    });

    // Bug real de producción (2026-08-03): un usuario `regular` con permiso
    // `prensa` veía las 5.920 notas automáticas del Módulo D en el listado —
    // todas del usuario sistema — y recibía 403 al intentar despublicar
    // cualquiera. La redacción es compartida: `usuario_id` es autoría, no
    // control de acceso.
    it('un usuario que no es el dueño de la nota también puede despublicar', async () => {
      const otroUsuario = { sub: 'reyna1', email: 'reyna@a.com', rol: 'regular' as const };

      const resultado = await service.despublicarDestino(
        notaId.toString(),
        destinoId.toString(),
        otroUsuario,
      );

      expect(resultado).toBe(destino);
      expect(destino.estado).toBe('despublicado');
      expect(borrarPostMock).toHaveBeenCalledWith(expect.anything(), 55);
    });

    it('409 si el destino está publicando', async () => {
      destino.estado = 'publicando';
      await expect(
        service.despublicarDestino(notaId.toString(), destinoId.toString(), usuarioAdmin),
      ).rejects.toThrow(ConflictException);
      expect(borrarPostMock).not.toHaveBeenCalled();
    });

    it('400 si el destino no está publicado', async () => {
      destino.estado = 'error';
      await expect(
        service.despublicarDestino(notaId.toString(), destinoId.toString(), usuarioAdmin),
      ).rejects.toThrow(BadRequestException);
    });

    it('404 si el destino no pertenece a la nota', async () => {
      destinoFindOneExecMock.mockResolvedValue(null);
      await expect(
        service.despublicarDestino(notaId.toString(), destinoId.toString(), usuarioAdmin),
      ).rejects.toThrow(NotFoundException);
    });

    it('si WordPress falla, 502 y el destino queda intacto', async () => {
      borrarPostMock.mockRejectedValue(new WordpressClientError('No se pudo borrar', 500));
      await expect(
        service.despublicarDestino(notaId.toString(), destinoId.toString(), usuarioAdmin),
      ).rejects.toThrow(BadGatewayException);
      expect(destino.estado).toBe('publicado');
      expect(destino.save).not.toHaveBeenCalled();
      expect(emitirCambioNotaWordpressMock).not.toHaveBeenCalled();
    });
  });

  describe('actualizar', () => {
    let notaId: Types.ObjectId;
    let nota: any;
    let d1: any;
    let d2: any;
    let destinoUpdateManyExecMock: jest.Mock;
    let destinoUpdateManyMock: jest.Mock;
    const usuarioAdmin = { sub: 'admin1', email: 'admin@a.com', rol: 'admin' as const };

    beforeEach(() => {
      notaId = new Types.ObjectId();
      nota = {
        _id: notaId,
        usuario_id: { toString: () => 'u1' },
        titulo: 'Viejo',
        cuerpo: 'Viejo cuerpo',
        categoria_slug: 'deportes',
        imagenes_paths: ['/up/old.jpg'],
        imagen_path: '/up/old.jpg',
        save: jest.fn().mockResolvedValue(undefined),
      };
      (service as any).notaPrensaModel.findById = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue(nota),
      }));

      d1 = { id: 'd1', _id: 'd1', estado: 'publicado', save: jest.fn().mockResolvedValue(undefined) };
      d2 = { id: 'd2', _id: 'd2', estado: 'pendiente', save: jest.fn().mockResolvedValue(undefined) };
      (service as any).destinoWordpressModel.find = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue([d1, d2]),
      }));

      destinoUpdateManyExecMock = jest.fn().mockResolvedValue(undefined);
      destinoUpdateManyMock = jest.fn(() => ({ exec: destinoUpdateManyExecMock }));
      (service as any).destinoWordpressModel.updateMany = destinoUpdateManyMock;
    });

    it('editar el texto borra los textos IA de todos los destinos (la re-publicación regenera)', async () => {
      await service.actualizar(notaId.toString(), usuarioAdmin, { titulo: 'Nuevo' });
      expect(destinoUpdateManyMock).toHaveBeenCalledWith(
        { nota_id: nota._id },
        {
          $unset: {
            titulo_ia: '',
            extracto_ia: '',
            cuerpo_ia: '',
            extracto_ia_html: '',
            cuerpo_ia_html: '',
          },
        },
      );
    });

    it('cambiar solo la categoría NO borra los textos IA', async () => {
      await service.actualizar(notaId.toString(), usuarioAdmin, { categoriaSlug: 'deportes' });
      expect(destinoUpdateManyMock).not.toHaveBeenCalled();
    });

    it('editar el cuerpo borra el cuerpo_html de la nota', async () => {
      nota.cuerpo_html = '<p>Viejo cuerpo</p>';
      await service.actualizar(notaId.toString(), usuarioAdmin, { cuerpo: 'Nuevo.' });
      expect(nota.cuerpo).toBe('Nuevo.');
      expect(nota.cuerpo_html).toBeUndefined();
    });

    it('editar el extracto borra el extracto_html de la nota', async () => {
      nota.extracto_html = '<strong>Vieja.</strong>';
      await service.actualizar(notaId.toString(), usuarioAdmin, { extracto: 'Nueva.' });
      expect(nota.extracto_html).toBeUndefined();
    });

    it('imágenes nuevas reemplazan el pool y se re-asignan round-robin por destino', async () => {
      await service.actualizar(notaId.toString(), usuarioAdmin, {
        imagenesPaths: ['/up/n1.jpg'],
      });
      expect(nota.imagenes_paths).toEqual(['/up/n1.jpg']);
      expect(nota.imagen_path).toBe('/up/n1.jpg');
      expect(d1.imagen_path).toBe('/up/n1.jpg');
      expect(d2.imagen_path).toBe('/up/n1.jpg');
      expect(d1.save).toHaveBeenCalled();
      expect(d2.save).toHaveBeenCalled();
    });

    it('re-asigna round-robin en el orden real de _id, no en el orden que devuelve find()', async () => {
      // 3 destinos, _id ascendentes por construcción (contador interno de
      // ObjectId). find() los devuelve desordenados a propósito: si el
      // service no ordenara por _id, esta asignación no coincidiría.
      const idA = new Types.ObjectId();
      const idB = new Types.ObjectId();
      const idC = new Types.ObjectId();
      const dA: any = { id: 'dA', _id: idA, estado: 'pendiente', save: jest.fn().mockResolvedValue(undefined) };
      const dB: any = { id: 'dB', _id: idB, estado: 'pendiente', save: jest.fn().mockResolvedValue(undefined) };
      const dC: any = { id: 'dC', _id: idC, estado: 'pendiente', save: jest.fn().mockResolvedValue(undefined) };
      (service as any).destinoWordpressModel.find = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue([dC, dA, dB]),
      }));

      await service.actualizar(notaId.toString(), usuarioAdmin, {
        imagenesPaths: ['/up/img1.jpg', '/up/img2.jpg'],
      });

      expect(dA.imagen_path).toBe('/up/img1.jpg');
      expect(dB.imagen_path).toBe('/up/img2.jpg');
      expect(dC.imagen_path).toBe('/up/img1.jpg');
    });

    it('edita los campos y re-encola solo los destinos ya publicados', async () => {
      const notaId = new Types.ObjectId().toString();
      const notaSaveMock = jest.fn().mockResolvedValue(undefined);
      const nota = {
        _id: notaId,
        usuario_id: { toString: () => 'u1' },
        titulo: 'Viejo',
        cuerpo: 'Viejo cuerpo',
        categoria_slug: 'deportes',
        save: notaSaveMock,
      };
      (service as any).notaPrensaModel.findById = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue(nota),
      }));
      const destinos = [
        { id: 'd-publicado', estado: 'publicado' },
        { id: 'd-pendiente', estado: 'pendiente' },
        { id: 'd-error', estado: 'error' },
      ];
      (service as any).destinoWordpressModel.find = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue(destinos),
      }));

      const resultado = await service.actualizar(
        notaId,
        { sub: 'u1', email: 'a@a.com', rol: 'regular' },
        { titulo: 'Nuevo titular' },
      );

      expect(resultado.titulo).toBe('Nuevo titular');
      expect(notaSaveMock).toHaveBeenCalled();
      expect(enqueueMock).toHaveBeenCalledWith('d-publicado');
      expect(enqueueMock).not.toHaveBeenCalledWith('d-pendiente');
      expect(enqueueMock).not.toHaveBeenCalledWith('d-error');
      expect(enqueueMock).toHaveBeenCalledTimes(1);
    });

    it('edita el extracto de forma independiente', async () => {
      const notaId = new Types.ObjectId().toString();
      const notaSaveMock = jest.fn().mockResolvedValue(undefined);
      const nota = {
        _id: notaId,
        usuario_id: { toString: () => 'u1' },
        titulo: 'Titulo',
        cuerpo: 'Cuerpo',
        categoria_slug: 'deportes',
        extracto: 'Extracto viejo',
        save: notaSaveMock,
      };
      (service as any).notaPrensaModel.findById = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue(nota),
      }));
      (service as any).destinoWordpressModel.find = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue([]),
      }));

      const resultado = await service.actualizar(
        notaId,
        { sub: 'u1', email: 'a@a.com', rol: 'regular' },
        { extracto: 'Extracto nuevo' },
      );

      expect(resultado.extracto).toBe('Extracto nuevo');
      expect(notaSaveMock).toHaveBeenCalled();
    });

    it('rechaza con ConflictException si algún destino está publicando', async () => {
      const notaId = new Types.ObjectId().toString();
      const notaSaveMock = jest.fn().mockResolvedValue(undefined);
      (service as any).notaPrensaModel.findById = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue({
          _id: notaId,
          usuario_id: { toString: () => 'u1' },
          save: notaSaveMock,
        }),
      }));
      (service as any).destinoWordpressModel.find = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue([{ estado: 'publicando' }]),
      }));

      await expect(
        service.actualizar(
          notaId,
          { sub: 'u1', email: 'a@a.com', rol: 'regular' },
          { titulo: 'x' },
        ),
      ).rejects.toThrow(ConflictException);
      expect(notaSaveMock).not.toHaveBeenCalled();
    });
  });

  describe('eliminar', () => {
    // eliminar() cancela primero los programados (find().select().lean()):
    // en estos tests no hay ninguno.
    const sinProgramados = { select: () => ({ lean: () => ({ exec: async () => [] }) }) };
    it('borra el post real de los destinos publicados y borra los registros locales', async () => {
      const notaId = new Types.ObjectId().toString();
      const paginaIdPublicado = new Types.ObjectId();
      const nota = { _id: notaId, usuario_id: { toString: () => 'u1' } };
      (service as any).notaPrensaModel.findById = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue(nota),
      }));
      const destinos = [
        { pagina_id: paginaIdPublicado, estado: 'publicado', wp_post_id: 42 },
        { pagina_id: new Types.ObjectId(), estado: 'error', wp_post_id: undefined },
      ];
      (service as any).destinoWordpressModel.find = jest.fn(() => ({
        ...sinProgramados,
        exec: jest.fn().mockResolvedValue(destinos),
      }));
      (service as any).paginaModel.findById = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue({
          wordpress_url: 'http://localhost:8086',
          wordpress_usuario: 'admin',
          wordpress_app_password_cifrado: cifrar('app-pass', CLAVE_TEST),
        }),
      }));
      const borrarPostMock = jest.fn().mockResolvedValue(undefined);
      (service as any).wordpressClient.borrarPost = borrarPostMock;
      const deleteManyMock = jest.fn().mockResolvedValue(undefined);
      (service as any).destinoWordpressModel.deleteMany = jest.fn(() => ({
        exec: deleteManyMock,
      }));
      const deleteOneMock = jest.fn().mockResolvedValue(undefined);
      (service as any).notaPrensaModel.deleteOne = jest.fn(() => ({ exec: deleteOneMock }));

      const resultado = await service.eliminar(notaId, {
        sub: 'u1',
        email: 'a@a.com',
        rol: 'regular',
      });

      expect(borrarPostMock).toHaveBeenCalledTimes(1);
      expect(resultado.resultadosPorPagina).toEqual([
        { paginaId: paginaIdPublicado.toString(), borrado: true },
      ]);
      expect(deleteManyMock).toHaveBeenCalled();
      expect(deleteOneMock).toHaveBeenCalled();
    });

    it('un usuario que no es el dueño de la nota también puede eliminarla', async () => {
      const notaId = new Types.ObjectId().toString();
      // Nota automática del Módulo D: la firma el usuario sistema, no quien borra.
      (service as any).notaPrensaModel.findById = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue({ _id: notaId, usuario_id: { toString: () => 'sistema' } }),
      }));
      (service as any).destinoWordpressModel.find = jest.fn(() => ({
        ...sinProgramados,
        exec: jest.fn().mockResolvedValue([]),
      }));
      const deleteManyMock = jest.fn().mockResolvedValue(undefined);
      (service as any).destinoWordpressModel.deleteMany = jest.fn(() => ({ exec: deleteManyMock }));
      const deleteOneMock = jest.fn().mockResolvedValue(undefined);
      (service as any).notaPrensaModel.deleteOne = jest.fn(() => ({ exec: deleteOneMock }));

      await service.eliminar(notaId, { sub: 'reyna1', email: 'reyna@a.com', rol: 'regular' });

      expect(deleteManyMock).toHaveBeenCalled();
      expect(deleteOneMock).toHaveBeenCalled();
    });

    it('borra los registros locales aunque el borrado remoto falle', async () => {
      const notaId = new Types.ObjectId().toString();
      const paginaIdPublicado = new Types.ObjectId();
      (service as any).notaPrensaModel.findById = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue({ _id: notaId, usuario_id: { toString: () => 'u1' } }),
      }));
      (service as any).destinoWordpressModel.find = jest.fn(() => ({
        ...sinProgramados,
        exec: jest
          .fn()
          .mockResolvedValue([{ pagina_id: paginaIdPublicado, estado: 'publicado', wp_post_id: 42 }]),
      }));
      (service as any).paginaModel.findById = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue({
          wordpress_url: 'http://localhost:8086',
          wordpress_usuario: 'admin',
          wordpress_app_password_cifrado: cifrar('app-pass', CLAVE_TEST),
        }),
      }));
      (service as any).wordpressClient.borrarPost = jest
        .fn()
        .mockRejectedValue(new WordpressClientError('El sitio no responde', 503));
      const deleteManyMock = jest.fn().mockResolvedValue(undefined);
      (service as any).destinoWordpressModel.deleteMany = jest.fn(() => ({
        exec: deleteManyMock,
      }));
      const deleteOneMock = jest.fn().mockResolvedValue(undefined);
      (service as any).notaPrensaModel.deleteOne = jest.fn(() => ({ exec: deleteOneMock }));

      const resultado = await service.eliminar(notaId, {
        sub: 'u1',
        email: 'a@a.com',
        rol: 'regular',
      });

      expect(resultado.resultadosPorPagina).toEqual([
        { paginaId: paginaIdPublicado.toString(), borrado: false, error: 'El sitio no responde' },
      ]);
      expect(deleteManyMock).toHaveBeenCalled();
      expect(deleteOneMock).toHaveBeenCalled();
    });

    it('sigue el loop y atiende la segunda página aunque falle el borrado remoto de la primera', async () => {
      const notaId = new Types.ObjectId().toString();
      const paginaId1 = new Types.ObjectId();
      const paginaId2 = new Types.ObjectId();
      (service as any).notaPrensaModel.findById = jest.fn(() => ({
        exec: jest.fn().mockResolvedValue({ _id: notaId, usuario_id: { toString: () => 'u1' } }),
      }));
      (service as any).destinoWordpressModel.find = jest.fn(() => ({
        ...sinProgramados,
        exec: jest.fn().mockResolvedValue([
          { pagina_id: paginaId1, estado: 'publicado', wp_post_id: 11 },
          { pagina_id: paginaId2, estado: 'publicado', wp_post_id: 22 },
        ]),
      }));
      const paginasPorId: Record<string, unknown> = {
        [paginaId1.toString()]: {
          wordpress_url: 'http://localhost:8086',
          wordpress_usuario: 'admin1',
          wordpress_app_password_cifrado: cifrar('app-pass-1', CLAVE_TEST),
        },
        [paginaId2.toString()]: {
          wordpress_url: 'http://localhost:8087',
          wordpress_usuario: 'admin2',
          wordpress_app_password_cifrado: cifrar('app-pass-2', CLAVE_TEST),
        },
      };
      (service as any).paginaModel.findById = jest.fn((id: unknown) => ({
        exec: jest.fn().mockResolvedValue(paginasPorId[(id as { toString(): string }).toString()]),
      }));
      const borrarPostMock = jest
        .fn()
        .mockRejectedValueOnce(new WordpressClientError('El sitio no responde', 503))
        .mockResolvedValueOnce(undefined);
      (service as any).wordpressClient.borrarPost = borrarPostMock;
      const deleteManyMock = jest.fn().mockResolvedValue(undefined);
      (service as any).destinoWordpressModel.deleteMany = jest.fn(() => ({
        exec: deleteManyMock,
      }));
      const deleteOneMock = jest.fn().mockResolvedValue(undefined);
      (service as any).notaPrensaModel.deleteOne = jest.fn(() => ({ exec: deleteOneMock }));

      const resultado = await service.eliminar(notaId, {
        sub: 'u1',
        email: 'a@a.com',
        rol: 'regular',
      });

      expect(borrarPostMock).toHaveBeenCalledTimes(2);
      expect(resultado.resultadosPorPagina).toEqual([
        { paginaId: paginaId1.toString(), borrado: false, error: 'El sitio no responde' },
        { paginaId: paginaId2.toString(), borrado: true },
      ]);
      expect(deleteManyMock).toHaveBeenCalled();
      expect(deleteOneMock).toHaveBeenCalled();
    });
  });
});
