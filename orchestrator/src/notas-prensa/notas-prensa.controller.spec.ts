import { BadRequestException, NotFoundException } from '@nestjs/common';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Test, TestingModule } from '@nestjs/testing';
import { NotasPrensaController } from './notas-prensa.controller';
import { NotasPrensaService } from './notas-prensa.service';

describe('NotasPrensaController', () => {
  let controller: NotasPrensaController;
  const crearMock = jest.fn();
  const listarMock = jest.fn();
  const obtenerMock = jest.fn();
  const despublicarDestinoMock = jest.fn();

  beforeEach(async () => {
    crearMock.mockReset();
    listarMock.mockReset();
    obtenerMock.mockReset();
    despublicarDestinoMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [NotasPrensaController],
      providers: [
        {
          provide: NotasPrensaService,
          useValue: {
            crear: crearMock,
            listar: listarMock,
            obtener: obtenerMock,
            actualizar: jest.fn(),
            eliminar: jest.fn(),
            reintentarDestino: jest.fn(),
            despublicarDestino: despublicarDestinoMock,
          },
        },
      ],
    }).compile();

    controller = module.get<NotasPrensaController>(NotasPrensaController);
  });

  // Miniaturas del tablero de portadas: `imagenPath` es una ruta de disco del
  // server, hace falta un endpoint que sirva el binario.
  describe('GET :id/imagen', () => {
    const usuario = { user: { sub: 'u1', email: 'a@a.com', rol: 'regular' as const } };

    function respuestaFalsa() {
      const headers: Record<string, string> = {};
      return {
        headers,
        setHeader: jest.fn((k: string, v: string) => { headers[k] = v; }),
        status: jest.fn().mockReturnThis(),
        json: jest.fn(),
        end: jest.fn(),
        headersSent: false,
        on: jest.fn(),
        once: jest.fn(),
        emit: jest.fn(),
        write: jest.fn(),
      } as never;
    }

    it('sirve la imagen con su content-type cuando está dentro de UPLOAD_DIR', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'uploads-'));
      const archivo = join(dir, 'foto.webp');
      writeFileSync(archivo, 'bytes');
      process.env.UPLOAD_DIR = dir;
      obtenerMock.mockResolvedValue({ nota: { imagenes_paths: [archivo] } });
      const res = respuestaFalsa();

      await controller.imagen('n1', usuario, res);

      expect((res as any).headers['Content-Type']).toBe('image/webp');
    });

    // El path sale de la base: un valor con `..` no puede sacar el stream del
    // directorio de subidas.
    it('404 si el path guardado apunta fuera de UPLOAD_DIR', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'uploads-'));
      process.env.UPLOAD_DIR = dir;
      obtenerMock.mockResolvedValue({ nota: { imagenes_paths: ['/etc/passwd'] } });

      await expect(controller.imagen('n1', usuario, respuestaFalsa())).rejects.toThrow(
        NotFoundException,
      );
    });

    it('404 si la nota no tiene ninguna imagen', async () => {
      obtenerMock.mockResolvedValue({ nota: { imagenes_paths: [] } });

      await expect(controller.imagen('n1', usuario, respuestaFalsa())).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  it('rechaza crear sin ninguna imagen en ninguno de los dos campos', async () => {
    await expect(
      controller.crear(
        {},
        { titulo: 't', cuerpo: 'c', categoria_slug: 'deportes', paginas_ids: ['p1'] },
        { user: { sub: 'u1', email: 'a@a.com', rol: 'regular' } },
      ),
    ).rejects.toThrow(BadRequestException);
    expect(crearMock).not.toHaveBeenCalled();
  });

  it('crea la nota delegando en el service con la ruta de la imagen resuelta', async () => {
    crearMock.mockResolvedValue({ _id: 'nota-1' });

    const resultado = await controller.crear(
      { imagen: [{ filename: 'abc.jpg' } as Express.Multer.File] },
      { titulo: 't', cuerpo: 'c', categoria_slug: 'deportes', paginas_ids: ['p1'] },
      { user: { sub: 'u1', email: 'a@a.com', rol: 'regular' } },
    );

    expect(resultado).toEqual({ _id: 'nota-1' });
    expect(crearMock).toHaveBeenCalledWith(
      expect.objectContaining({
        usuarioId: 'u1',
        titulo: 't',
        cuerpo: 'c',
        categoriaSlug: 'deportes',
        paginasIds: ['p1'],
      }),
    );
  });

  it('acepta varias imágenes por el campo nuevo y las pasa en orden', async () => {
    crearMock.mockResolvedValue({ _id: 'nota-1' });
    await controller.crear(
      { imagenes: [{ filename: 'a.jpg' }, { filename: 'b.jpg' }] as Express.Multer.File[] },
      { titulo: 't', cuerpo: 'c', categoria_slug: 'deportes', paginas_ids: ['p1'] },
      { user: { sub: 'u1', email: 'a@a.com', rol: 'regular' } },
    );
    const llamada = crearMock.mock.calls[0][0];
    expect(llamada.imagenesPaths).toHaveLength(2);
    expect(llamada.imagenesPaths[0]).toContain('a.jpg');
    expect(llamada.imagenesPaths[1]).toContain('b.jpg');
  });

  it('rechaza crear cuando el pool combinado (legacy + nuevas) supera las 50 imágenes', async () => {
    const imagenesNuevas = Array.from({ length: 50 }, (_, i) => ({
      filename: `n${i}.jpg`,
    })) as Express.Multer.File[];

    await expect(
      controller.crear(
        {
          imagen: [{ filename: 'legacy.jpg' }] as Express.Multer.File[],
          imagenes: imagenesNuevas,
        },
        { titulo: 't', cuerpo: 'c', categoria_slug: 'deportes', paginas_ids: ['p1'] },
        { user: { sub: 'u1', email: 'a@a.com', rol: 'regular' } },
      ),
    ).rejects.toThrow(BadRequestException);
    expect(crearMock).not.toHaveBeenCalled();
  });

  it('combina imagen legacy + imagenes nuevas preservando el orden (legacy primero)', async () => {
    crearMock.mockResolvedValue({ _id: 'nota-1' });
    await controller.crear(
      {
        imagen: [{ filename: 'legacy.jpg' }] as Express.Multer.File[],
        imagenes: [{ filename: 'n1.jpg' }, { filename: 'n2.jpg' }] as Express.Multer.File[],
      },
      { titulo: 't', cuerpo: 'c', categoria_slug: 'deportes', paginas_ids: ['p1'] },
      { user: { sub: 'u1', email: 'a@a.com', rol: 'regular' } },
    );
    const llamada = crearMock.mock.calls[0][0];
    expect(llamada.imagenesPaths).toHaveLength(3);
    expect(llamada.imagenesPaths[0]).toContain('legacy.jpg');
    expect(llamada.imagenesPaths[1]).toContain('n1.jpg');
    expect(llamada.imagenesPaths[2]).toContain('n2.jpg');
  });

  it('el campo viejo `imagen` sigue funcionando y la nota manual siempre pide reescritura IA', async () => {
    crearMock.mockResolvedValue({ _id: 'nota-1' });
    await controller.crear(
      { imagen: [{ filename: 'abc.jpg' }] as Express.Multer.File[] },
      { titulo: 't', cuerpo: 'c', categoria_slug: 'deportes', paginas_ids: ['p1'] },
      { user: { sub: 'u1', email: 'a@a.com', rol: 'regular' } },
    );
    expect(crearMock).toHaveBeenCalledWith(
      expect.objectContaining({ reescribirIa: true, imagenesPaths: [expect.stringContaining('abc.jpg')] }),
    );
  });

  it('rechaza crear sin ninguna imagen en ninguno de los dos campos (undefined)', async () => {
    await expect(
      controller.crear(
        undefined as any,
        { titulo: 't', cuerpo: 'c', categoria_slug: 'deportes', paginas_ids: ['p1'] },
        { user: { sub: 'u1', email: 'a@a.com', rol: 'regular' } },
      ),
    ).rejects.toThrow(BadRequestException);
    expect(crearMock).not.toHaveBeenCalled();
  });

  it('pasa el extracto al crear y al actualizar', async () => {
    crearMock.mockResolvedValue({ _id: 'nota-1' });
    const actualizarMock = jest.fn().mockResolvedValue({ _id: 'nota-1' });
    (controller as any).notasPrensaService.actualizar = actualizarMock;

    await controller.crear(
      { imagen: [{ filename: 'abc.jpg' } as Express.Multer.File] },
      { titulo: 't', cuerpo: 'c', categoria_slug: 'deportes', paginas_ids: ['p1'], extracto: 'Bajada' },
      { user: { sub: 'u1', email: 'a@a.com', rol: 'regular' } },
    );
    expect(crearMock).toHaveBeenCalledWith(expect.objectContaining({ extracto: 'Bajada' }));

    await controller.actualizar(
      'nota-1',
      undefined,
      { extracto: 'Bajada nueva' },
      { user: { sub: 'u1', email: 'a@a.com', rol: 'regular' } },
    );
    expect(actualizarMock).toHaveBeenCalledWith(
      'nota-1',
      { sub: 'u1', email: 'a@a.com', rol: 'regular' },
      expect.objectContaining({ extracto: 'Bajada nueva' }),
    );
  });

  it('lista notas del usuario', async () => {
    listarMock.mockResolvedValue([{ _id: 'nota-1' }]);

    const resultado = await controller.listar({
      user: { sub: 'u1', email: 'a@a.com', rol: 'regular' },
    });

    expect(resultado).toEqual([{ _id: 'nota-1' }]);
  });

  it('obtiene una nota por id', async () => {
    obtenerMock.mockResolvedValue({ nota: { _id: 'nota-1' }, destinos: [] });

    const resultado = await controller.obtener('nota-1', {
      user: { sub: 'u1', email: 'a@a.com', rol: 'regular' },
    });

    expect(resultado).toEqual({ nota: { _id: 'nota-1' }, destinos: [] });
  });

  it('actualiza una nota sin imagen nueva', async () => {
    const actualizarMock = jest.fn().mockResolvedValue({ titulo: 'Nuevo' });
    (controller as any).notasPrensaService.actualizar = actualizarMock;

    const resultado = await controller.actualizar(
      'nota-1',
      undefined,
      { titulo: 'Nuevo' },
      { user: { sub: 'u1', email: 'a@a.com', rol: 'regular' } },
    );

    expect(resultado).toEqual({ titulo: 'Nuevo' });
    expect(actualizarMock).toHaveBeenCalledWith(
      'nota-1',
      { sub: 'u1', email: 'a@a.com', rol: 'regular' },
      expect.objectContaining({ titulo: 'Nuevo', imagenesPaths: undefined }),
    );
  });

  it('actualiza una nota con varias imágenes nuevas', async () => {
    const actualizarMock = jest.fn().mockResolvedValue({ titulo: 'Nuevo' });
    (controller as any).notasPrensaService.actualizar = actualizarMock;

    await controller.actualizar(
      'nota-1',
      { imagenes: [{ filename: 'a.jpg' }, { filename: 'b.jpg' }] as Express.Multer.File[] },
      { titulo: 'Nuevo' },
      { user: { sub: 'u1', email: 'a@a.com', rol: 'regular' } },
    );

    const llamada = actualizarMock.mock.calls[0][2];
    expect(llamada.imagenesPaths).toHaveLength(2);
    expect(llamada.imagenesPaths[0]).toContain('a.jpg');
    expect(llamada.imagenesPaths[1]).toContain('b.jpg');
  });

  it('reintenta un destino', async () => {
    const reintentarMock = jest.fn().mockResolvedValue({ estado: 'pendiente' });
    (controller as any).notasPrensaService.reintentarDestino = reintentarMock;

    const resultado = await controller.reintentarDestino('nota-1', 'destino-1', {
      user: { sub: 'u1', email: 'a@a.com', rol: 'regular' },
    });

    expect(resultado).toEqual({ estado: 'pendiente' });
    expect(reintentarMock).toHaveBeenCalledWith('nota-1', 'destino-1', {
      sub: 'u1',
      email: 'a@a.com',
      rol: 'regular',
    });
  });

  it('despublica un destino delegando en el service', async () => {
    despublicarDestinoMock.mockResolvedValue({ _id: 'd1', estado: 'despublicado' });
    const resultado = await controller.despublicarDestino('nota-1', 'd1', {
      user: { sub: 'u1', email: 'a@a.com', rol: 'regular' },
    });
    expect(resultado).toEqual({ _id: 'd1', estado: 'despublicado' });
    expect(despublicarDestinoMock).toHaveBeenCalledWith('nota-1', 'd1', {
      sub: 'u1', email: 'a@a.com', rol: 'regular',
    });
  });

  it('elimina una nota', async () => {
    const eliminarMock = jest
      .fn()
      .mockResolvedValue({ resultadosPorPagina: [{ paginaId: 'p1', borrado: true }] });
    (controller as any).notasPrensaService.eliminar = eliminarMock;

    const resultado = await controller.eliminar('nota-1', {
      user: { sub: 'u1', email: 'a@a.com', rol: 'regular' },
    });

    expect(resultado).toEqual({ resultadosPorPagina: [{ paginaId: 'p1', borrado: true }] });
    expect(eliminarMock).toHaveBeenCalledWith('nota-1', {
      sub: 'u1',
      email: 'a@a.com',
      rol: 'regular',
    });
  });
});
