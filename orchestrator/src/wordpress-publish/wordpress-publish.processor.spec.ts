import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Job } from 'bullmq';
import { Types } from 'mongoose';
import { RenderEventsGateway } from '../events/render-events.gateway';
import { Pagina } from '../paginas/pagina.schema';
import { NotaPrensa } from '../notas-prensa/nota-prensa.schema';
import { DestinoWordpress } from '../notas-prensa/destino-wordpress.schema';
import { WordpressClient, WordpressClientError } from './wordpress-client';
import { WordpressPublishJobPayload } from './wordpress-publish-queue.service';
import { WordpressPublishProcessor } from './wordpress-publish.processor';
import { cifrar } from '../paginas/wordpress-credenciales.util';
import { NoticiasIaService } from '../noticias/noticias-ia.service';

const CLAVE_TEST = '0'.repeat(64);

describe('WordpressPublishProcessor', () => {
  let processor: WordpressPublishProcessor;

  const destinoFindByIdExecMock = jest.fn();
  const notaFindByIdExecMock = jest.fn();
  const paginaFindByIdExecMock = jest.fn();
  const countPendientesExecMock = jest.fn();
  const countDocumentsMock = jest.fn(() => ({ exec: countPendientesExecMock }));
  const updateOneNotaExecMock = jest.fn();
  const subirMediaMock = jest.fn();
  const resolverCategoriaIdMock = jest.fn();
  const crearPostMock = jest.fn();
  const actualizarPostMock = jest.fn();
  const emitirCambioNotaWordpressMock = jest.fn();
  const redactarParaPaginaMock = jest.fn();

  let destinoSaveMock: jest.Mock;
  let destinoDoc: {
    id: string;
    nota_id: Types.ObjectId;
    pagina_id: Types.ObjectId;
    estado: string;
    wp_post_id?: number;
    wp_post_url?: string;
    error_message?: string;
    intentos: number;
    imagen_path?: string;
    titulo_ia?: string;
    extracto_ia?: string;
    extracto_ia_html?: string;
    cuerpo_ia?: string;
    cuerpo_ia_html?: string;
    save: jest.Mock;
  };

  const notaId = new Types.ObjectId();
  const paginaId = new Types.ObjectId();

  beforeEach(async () => {
    destinoFindByIdExecMock.mockReset();
    notaFindByIdExecMock.mockReset();
    paginaFindByIdExecMock.mockReset();
    countPendientesExecMock.mockReset().mockResolvedValue(0);
    countDocumentsMock.mockReset().mockImplementation(() => ({ exec: countPendientesExecMock }));
    updateOneNotaExecMock.mockReset();
    subirMediaMock.mockReset();
    resolverCategoriaIdMock.mockReset();
    crearPostMock.mockReset();
    actualizarPostMock.mockReset();
    emitirCambioNotaWordpressMock.mockReset();
    redactarParaPaginaMock.mockReset();

    destinoSaveMock = jest.fn().mockResolvedValue(undefined);
    destinoDoc = {
      id: 'destino-1',
      nota_id: notaId,
      pagina_id: paginaId,
      estado: 'pendiente',
      intentos: 0,
      save: destinoSaveMock,
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WordpressPublishProcessor,
        {
          provide: getModelToken(DestinoWordpress.name),
          useValue: {
            findById: jest.fn(() => ({ exec: destinoFindByIdExecMock })),
            countDocuments: countDocumentsMock,
          },
        },
        {
          provide: getModelToken(NotaPrensa.name),
          useValue: {
            findById: jest.fn(() => ({ exec: notaFindByIdExecMock })),
            updateOne: jest.fn(() => ({ exec: updateOneNotaExecMock })),
          },
        },
        {
          provide: getModelToken(Pagina.name),
          useValue: { findById: jest.fn(() => ({ exec: paginaFindByIdExecMock })) },
        },
        {
          provide: WordpressClient,
          useValue: {
            subirMedia: subirMediaMock,
            resolverCategoriaId: resolverCategoriaIdMock,
            crearPost: crearPostMock,
            actualizarPost: actualizarPostMock,
          },
        },
        {
          provide: RenderEventsGateway,
          useValue: { emitirCambioNotaWordpress: emitirCambioNotaWordpressMock },
        },
        {
          provide: ConfigService,
          useValue: { get: jest.fn(() => CLAVE_TEST) },
        },
        {
          provide: NoticiasIaService,
          useValue: { redactarParaPagina: redactarParaPaginaMock },
        },
      ],
    }).compile();

    processor = module.get<WordpressPublishProcessor>(WordpressPublishProcessor);
  });

  function job(attemptsMade = 0, attempts = 3): Job<WordpressPublishJobPayload> {
    return {
      data: { destinoWordpressId: 'destino-1' },
      opts: { attempts },
      attemptsMade,
    } as unknown as Job<WordpressPublishJobPayload>;
  }

  it('crea el post cuando el destino no tiene wp_post_id todavía', async () => {
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    notaFindByIdExecMock.mockResolvedValue({
      _id: notaId,
      usuario_id: new Types.ObjectId(),
      titulo: 'Un titular',
      cuerpo: 'Primer párrafo.\n\nSegundo párrafo.',
      imagen_path: '/uploads/imagen.jpg',
      categoria_slug: 'deportes',
    });
    paginaFindByIdExecMock.mockResolvedValue({
      wordpress_url: 'http://localhost:8086',
      wordpress_usuario: 'admin',
      wordpress_app_password_cifrado: cifrar('app-pass', CLAVE_TEST),
    });
    subirMediaMock.mockResolvedValue(7);
    resolverCategoriaIdMock.mockResolvedValue(5);
    crearPostMock.mockResolvedValue({ id: 42, link: 'http://localhost:8086/nota' });

    await processor.process(job());

    expect(crearPostMock).toHaveBeenCalledWith(
      { url: 'http://localhost:8086', usuario: 'admin', appPassword: 'app-pass' },
      { title: 'Un titular', content: '<p>Primer párrafo.</p><p>Segundo párrafo.</p>', featuredMedia: 7, categoryId: 5 },
    );
    expect(destinoDoc.estado).toBe('publicado');
    expect(destinoDoc.wp_post_id).toBe(42);
    expect(destinoDoc.wp_post_url).toBe('http://localhost:8086/nota');
    expect(actualizarPostMock).not.toHaveBeenCalled();
  });

  it('cuenta los destinos programados como en vuelo: la nota no se cierra con destinos esperando su hora', async () => {
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    notaFindByIdExecMock.mockResolvedValue({
      _id: notaId,
      usuario_id: new Types.ObjectId(),
      titulo: 'Un titular',
      cuerpo: 'Primer párrafo.\n\nSegundo párrafo.',
      imagen_path: '/uploads/imagen.jpg',
      categoria_slug: 'deportes',
    });
    paginaFindByIdExecMock.mockResolvedValue({
      wordpress_url: 'http://localhost:8086',
      wordpress_usuario: 'admin',
      wordpress_app_password_cifrado: cifrar('app-pass', CLAVE_TEST),
    });
    subirMediaMock.mockResolvedValue(7);
    resolverCategoriaIdMock.mockResolvedValue(5);
    crearPostMock.mockResolvedValue({ id: 42, link: 'http://localhost:8086/nota' });

    await processor.process(job());

    expect(countDocumentsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        estado: { $in: ['pendiente', 'publicando', 'programado'] },
      }),
    );
  });

  it('manda el extracto escapado como excerpt cuando la nota lo tiene', async () => {
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    notaFindByIdExecMock.mockResolvedValue({
      _id: notaId,
      usuario_id: new Types.ObjectId(),
      titulo: 'Un titular',
      cuerpo: 'Cuerpo.',
      imagen_path: '/uploads/imagen.jpg',
      categoria_slug: 'deportes',
      extracto: 'Bajada con <riesgo> & "comillas"',
    });
    paginaFindByIdExecMock.mockResolvedValue({
      wordpress_url: 'http://localhost:8086',
      wordpress_usuario: 'admin',
      wordpress_app_password_cifrado: cifrar('app-pass', CLAVE_TEST),
    });
    subirMediaMock.mockResolvedValue(7);
    resolverCategoriaIdMock.mockResolvedValue(5);
    crearPostMock.mockResolvedValue({ id: 42, link: 'http://localhost:8086/nota' });

    await processor.process(job());

    expect(crearPostMock).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        excerpt: 'Bajada con &lt;riesgo&gt; &amp; &quot;comillas&quot;',
      }),
    );
  });

  it('escapa HTML en el título y en cada párrafo del cuerpo antes de publicar', async () => {
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    notaFindByIdExecMock.mockResolvedValue({
      _id: notaId,
      usuario_id: new Types.ObjectId(),
      titulo: 'Ganancias < pérdidas & gastos',
      cuerpo:
        'Se vio "compromiso" & <riesgo> en el reporte.\n\nOtro párrafo con \'comillas simples\'.',
      imagen_path: '/uploads/imagen.jpg',
      categoria_slug: 'deportes',
    });
    paginaFindByIdExecMock.mockResolvedValue({
      wordpress_url: 'http://localhost:8086',
      wordpress_usuario: 'admin',
      wordpress_app_password_cifrado: cifrar('app-pass', CLAVE_TEST),
    });
    subirMediaMock.mockResolvedValue(7);
    resolverCategoriaIdMock.mockResolvedValue(5);
    crearPostMock.mockResolvedValue({ id: 42, link: 'http://localhost:8086/nota' });

    await processor.process(job());

    expect(crearPostMock).toHaveBeenCalledWith(
      { url: 'http://localhost:8086', usuario: 'admin', appPassword: 'app-pass' },
      {
        title: 'Ganancias &lt; pérdidas &amp; gastos',
        content:
          '<p>Se vio &quot;compromiso&quot; &amp; &lt;riesgo&gt; en el reporte.</p><p>Otro párrafo con &#39;comillas simples&#39;.</p>',
        featuredMedia: 7,
        categoryId: 5,
      },
    );
  });

  it('actualiza el post cuando el destino ya tiene wp_post_id (edición)', async () => {
    destinoDoc.wp_post_id = 42;
    destinoDoc.wp_post_url = 'http://localhost:8086/nota';
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    notaFindByIdExecMock.mockResolvedValue({
      _id: notaId,
      usuario_id: new Types.ObjectId(),
      titulo: 'Titular editado',
      cuerpo: 'Cuerpo editado.',
      imagen_path: '/uploads/imagen.jpg',
      categoria_slug: 'deportes',
    });
    paginaFindByIdExecMock.mockResolvedValue({
      wordpress_url: 'http://localhost:8086',
      wordpress_usuario: 'admin',
      wordpress_app_password_cifrado: cifrar('app-pass', CLAVE_TEST),
    });
    subirMediaMock.mockResolvedValue(7);
    resolverCategoriaIdMock.mockResolvedValue(5);
    actualizarPostMock.mockResolvedValue({ id: 42, link: 'http://localhost:8086/nota' });

    await processor.process(job());

    expect(actualizarPostMock).toHaveBeenCalledWith(
      expect.any(Object),
      42,
      expect.objectContaining({ title: 'Titular editado' }),
    );
    expect(crearPostMock).not.toHaveBeenCalled();
    expect(destinoDoc.estado).toBe('publicado');
  });

  it('relanza el error transitorio mientras queden reintentos', async () => {
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    notaFindByIdExecMock.mockResolvedValue({
      _id: notaId,
      usuario_id: new Types.ObjectId(),
      titulo: 't',
      cuerpo: 'c',
      imagen_path: '/uploads/imagen.jpg',
      categoria_slug: 'deportes',
    });
    paginaFindByIdExecMock.mockResolvedValue({
      wordpress_url: 'http://localhost:8086',
      wordpress_usuario: 'admin',
      wordpress_app_password_cifrado: cifrar('app-pass', CLAVE_TEST),
    });
    subirMediaMock.mockRejectedValue(new WordpressClientError('timeout', 503));

    await expect(processor.process(job(0, 3))).rejects.toThrow(WordpressClientError);

    expect(destinoDoc.estado).toBe('publicando');
    expect(destinoDoc.intentos).toBe(1);
  });

  it('marca error sin reintentar cuando el error es permanente', async () => {
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    notaFindByIdExecMock.mockResolvedValue({
      _id: notaId,
      usuario_id: new Types.ObjectId(),
      titulo: 't',
      cuerpo: 'c',
      imagen_path: '/uploads/imagen.jpg',
      categoria_slug: 'deportes',
    });
    paginaFindByIdExecMock.mockResolvedValue({
      wordpress_url: 'http://localhost:8086',
      wordpress_usuario: 'admin',
      wordpress_app_password_cifrado: cifrar('app-pass', CLAVE_TEST),
    });
    subirMediaMock.mockRejectedValue(new WordpressClientError('Application Password inválido', 401));

    await processor.process(job(0, 3));

    expect(destinoDoc.estado).toBe('error');
    expect(destinoDoc.error_message).toBe('Application Password inválido');
  });

  it('con reescribir_ia redacta para la página, guarda en el destino y publica esa versión', async () => {
    const pagina = {
      nombre: 'Radar Illimani',
      linea_editorial: 'Independiente',
      publico: 'Adultos jóvenes',
      wordpress_url: 'http://localhost:8086',
      wordpress_usuario: 'admin',
      wordpress_app_password_cifrado: cifrar('app-pass', CLAVE_TEST),
    };
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    notaFindByIdExecMock.mockResolvedValue({
      _id: notaId,
      usuario_id: new Types.ObjectId(),
      titulo: 'Base',
      cuerpo: 'Cuerpo base',
      imagen_path: '/uploads/imagen.jpg',
      categoria_slug: 'deportes',
      reescribir_ia: true,
    });
    paginaFindByIdExecMock.mockResolvedValue(pagina);
    subirMediaMock.mockResolvedValue(7);
    resolverCategoriaIdMock.mockResolvedValue(5);
    crearPostMock.mockResolvedValue({ id: 42, link: 'http://localhost:8086/nota' });
    redactarParaPaginaMock.mockResolvedValue({
      titulo: 'Título propio',
      bajada: 'Bajada propia.',
      cuerpo: 'Cuerpo propio.',
    });

    await processor.process(job());

    expect(redactarParaPaginaMock).toHaveBeenCalledWith('Base', 'Cuerpo base', {
      nombre: pagina.nombre,
      linea_editorial: pagina.linea_editorial,
      publico: pagina.publico,
    });
    expect(destinoDoc.titulo_ia).toBe('Título propio');
    expect(destinoDoc.extracto_ia).toBe('Bajada propia.');
    expect(destinoDoc.cuerpo_ia).toBe('Cuerpo propio.');
    expect(crearPostMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        title: 'Título propio',
        excerpt: 'Bajada propia.',
        content: '<p>Cuerpo propio.</p>',
      }),
    );
  });

  it('si OpenAI falla publica el texto base y NO marca error', async () => {
    const pagina = {
      nombre: 'Radar Illimani',
      linea_editorial: 'Independiente',
      publico: 'Adultos jóvenes',
      wordpress_url: 'http://localhost:8086',
      wordpress_usuario: 'admin',
      wordpress_app_password_cifrado: cifrar('app-pass', CLAVE_TEST),
    };
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    notaFindByIdExecMock.mockResolvedValue({
      _id: notaId,
      usuario_id: new Types.ObjectId(),
      titulo: 'Base',
      cuerpo: 'Cuerpo base',
      imagen_path: '/uploads/imagen.jpg',
      categoria_slug: 'deportes',
      reescribir_ia: true,
    });
    paginaFindByIdExecMock.mockResolvedValue(pagina);
    subirMediaMock.mockResolvedValue(7);
    resolverCategoriaIdMock.mockResolvedValue(5);
    crearPostMock.mockResolvedValue({ id: 42, link: 'http://localhost:8086/nota' });
    redactarParaPaginaMock.mockRejectedValue(new Error('rate limit'));

    await processor.process(job());

    expect(crearPostMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ title: 'Base' }),
    );
    expect(destinoDoc.estado).toBe('publicado');
  });

  it('reintento con textos IA ya guardados: no vuelve a llamar a OpenAI', async () => {
    const pagina = {
      nombre: 'Radar Illimani',
      linea_editorial: 'Independiente',
      publico: 'Adultos jóvenes',
      wordpress_url: 'http://localhost:8086',
      wordpress_usuario: 'admin',
      wordpress_app_password_cifrado: cifrar('app-pass', CLAVE_TEST),
    };
    destinoDoc.titulo_ia = 'Ya generado';
    destinoDoc.cuerpo_ia = 'Cuerpo ya generado.';
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    notaFindByIdExecMock.mockResolvedValue({
      _id: notaId,
      usuario_id: new Types.ObjectId(),
      titulo: 'Base',
      cuerpo: 'Cuerpo base',
      imagen_path: '/uploads/imagen.jpg',
      categoria_slug: 'deportes',
      reescribir_ia: true,
    });
    paginaFindByIdExecMock.mockResolvedValue(pagina);
    subirMediaMock.mockResolvedValue(7);
    resolverCategoriaIdMock.mockResolvedValue(5);
    crearPostMock.mockResolvedValue({ id: 42, link: 'http://localhost:8086/nota' });

    await processor.process(job());

    expect(redactarParaPaginaMock).not.toHaveBeenCalled();
    expect(crearPostMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ title: 'Ya generado' }),
    );
  });

  it('sin reescribir_ia (nota vieja o del Módulo D) no llama a la IA', async () => {
    const pagina = {
      nombre: 'Radar Illimani',
      linea_editorial: 'Independiente',
      publico: 'Adultos jóvenes',
      wordpress_url: 'http://localhost:8086',
      wordpress_usuario: 'admin',
      wordpress_app_password_cifrado: cifrar('app-pass', CLAVE_TEST),
    };
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    notaFindByIdExecMock.mockResolvedValue({
      _id: notaId,
      usuario_id: new Types.ObjectId(),
      titulo: 'Base',
      cuerpo: 'Cuerpo base',
      imagen_path: '/uploads/imagen.jpg',
      categoria_slug: 'deportes',
      reescribir_ia: false,
    });
    paginaFindByIdExecMock.mockResolvedValue(pagina);
    subirMediaMock.mockResolvedValue(7);
    resolverCategoriaIdMock.mockResolvedValue(5);
    crearPostMock.mockResolvedValue({ id: 42, link: 'http://localhost:8086/nota' });

    await processor.process(job());

    expect(redactarParaPaginaMock).not.toHaveBeenCalled();
  });

  it('sube la imagen del destino; sin ella cae a imagenes_paths[0] y después a imagen_path', async () => {
    destinoDoc.imagen_path = '/up/b.jpg';
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
    notaFindByIdExecMock.mockResolvedValue({
      _id: notaId,
      usuario_id: new Types.ObjectId(),
      titulo: 'Base',
      cuerpo: 'Cuerpo base',
      imagen_path: '/uploads/imagen.jpg',
      imagenes_paths: ['/up/a.jpg'],
      categoria_slug: 'deportes',
      reescribir_ia: false,
    });
    paginaFindByIdExecMock.mockResolvedValue({
      wordpress_url: 'http://localhost:8086',
      wordpress_usuario: 'admin',
      wordpress_app_password_cifrado: cifrar('app-pass', CLAVE_TEST),
    });
    subirMediaMock.mockResolvedValue(7);
    resolverCategoriaIdMock.mockResolvedValue(5);
    crearPostMock.mockResolvedValue({ id: 42, link: 'http://localhost:8086/nota' });

    await processor.process(job());

    expect(subirMediaMock).toHaveBeenCalledWith(expect.anything(), '/up/b.jpg');
  });

  it('ignora un job viejo de un destino despublicado (no resucita el post borrado)', async () => {
    destinoDoc.estado = 'despublicado';
    destinoFindByIdExecMock.mockResolvedValue(destinoDoc);

    await processor.process(job());

    expect(crearPostMock).not.toHaveBeenCalled();
    expect(actualizarPostMock).not.toHaveBeenCalled();
    expect(destinoDoc.estado).toBe('despublicado');
    expect(destinoDoc.save).not.toHaveBeenCalled();
  });

  describe('elección de contenido HTML', () => {
    // Deja listo todo lo que el process() necesita salvo la nota, que cambia
    // en cada caso. Mismos valores que el resto de los tests del archivo.
    function prepararEntorno(nota: Record<string, unknown>) {
      destinoFindByIdExecMock.mockResolvedValue(destinoDoc);
      notaFindByIdExecMock.mockResolvedValue({
        _id: notaId,
        usuario_id: new Types.ObjectId(),
        titulo: 'Un titular',
        imagen_path: '/uploads/imagen.jpg',
        categoria_slug: 'deportes',
        ...nota,
      });
      paginaFindByIdExecMock.mockResolvedValue({
        nombre: 'Radar Illimani',
        wordpress_url: 'http://localhost:8086',
        wordpress_usuario: 'admin',
        wordpress_app_password_cifrado: cifrar('app-pass', CLAVE_TEST),
      });
      subirMediaMock.mockResolvedValue(7);
      resolverCategoriaIdMock.mockResolvedValue(5);
      crearPostMock.mockResolvedValue({ id: 42, link: 'http://localhost:8086/nota' });
    }

    it('publica el HTML del destino cuando la IA lo redactó para esta página', async () => {
      prepararEntorno({ cuerpo: 'Base.', reescribir_ia: true });
      destinoDoc.titulo_ia = 'Título propio';
      destinoDoc.cuerpo_ia = 'Propio.';
      destinoDoc.cuerpo_ia_html = '<h2>Sección</h2><p>Propio.</p>';
      destinoDoc.extracto_ia = 'Bajada.';
      destinoDoc.extracto_ia_html = '<strong>Bajada.</strong>';

      await processor.process(job());

      expect(crearPostMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          content: '<h2>Sección</h2><p>Propio.</p>',
          excerpt: '<strong>Bajada.</strong>',
        }),
      );
    });

    it('con texto por destino pero sin HTML, lo escapa y arma los <p> como siempre', async () => {
      prepararEntorno({
        cuerpo: 'Base.',
        cuerpo_html: '<p>HTML DE LA NOTA</p>',
        reescribir_ia: true,
      });
      destinoDoc.titulo_ia = 'T';
      destinoDoc.cuerpo_ia = 'Propio con <b>.';

      await processor.process(job());

      // El HTML de la nota NO se usa: el texto de esta página gana entero.
      expect(crearPostMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ content: '<p>Propio con &lt;b&gt;.</p>' }),
      );
    });

    it('sin texto por destino, publica el HTML de la nota', async () => {
      prepararEntorno({
        cuerpo: 'Base.',
        cuerpo_html: '<p>Base.</p><ul><li>Uno</li><li>Dos</li></ul>',
        extracto: 'Bajada.',
        extracto_html: '<em>Bajada.</em>',
        reescribir_ia: false,
      });

      await processor.process(job());

      expect(crearPostMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          content: '<p>Base.</p><ul><li>Uno</li><li>Dos</li></ul>',
          excerpt: '<em>Bajada.</em>',
        }),
      );
    });

    it('sin HTML en ningún lado, se comporta exactamente como antes', async () => {
      prepararEntorno({ cuerpo: 'Uno.\n\nDos & tres.', reescribir_ia: false });

      await processor.process(job());

      expect(crearPostMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ content: '<p>Uno.</p><p>Dos &amp; tres.</p>' }),
      );
    });

    it('guarda el HTML que redactó la IA junto al texto', async () => {
      prepararEntorno({ cuerpo: 'Base.', reescribir_ia: true });
      redactarParaPaginaMock.mockResolvedValue({
        titulo: 'T',
        bajada: 'B.',
        bajadaHtml: '<strong>B.</strong>',
        cuerpo: 'C.',
        cuerpoHtml: '<p>C.</p>',
      });

      await processor.process(job());

      expect(destinoDoc.cuerpo_ia).toBe('C.');
      expect(destinoDoc.cuerpo_ia_html).toBe('<p>C.</p>');
      expect(destinoDoc.extracto_ia_html).toBe('<strong>B.</strong>');
    });
  });
});
