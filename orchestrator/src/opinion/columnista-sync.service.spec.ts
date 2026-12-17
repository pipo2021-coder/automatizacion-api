import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';
import { WordpressClient } from '../wordpress-publish/wordpress-client';
import { ColumnistaSitio } from './columnista-sitio.schema';
import { ColumnistaSyncService } from './columnista-sync.service';
import { hashColumnista } from './columnista-identidad';

describe('ColumnistaSyncService', () => {
  let service: ColumnistaSyncService;

  const findOneMock = jest.fn();
  const updateOneMock = jest.fn();
  const buscarTerminoMock = jest.fn();
  const crearOActualizarTerminoMock = jest.fn();
  const subirMediaMock = jest.fn();

  const SITIO = { url: 'https://altura.bo', usuario: 'u', appPassword: 'p' };
  const PAGINA_ID = new Types.ObjectId();

  const columnista: any = {
    _id: new Types.ObjectId(),
    nombre: 'Ana Rojas',
    slug: 'ana-rojas',
    cargo: 'Analista',
    bio: 'Bio',
    foto_path: '/uploads/ana.png',
  };

  beforeEach(async () => {
    findOneMock.mockReset().mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
    updateOneMock.mockReset().mockReturnValue({ exec: jest.fn().mockResolvedValue(undefined) });
    buscarTerminoMock.mockReset().mockResolvedValue(null);
    crearOActualizarTerminoMock.mockReset().mockResolvedValue({ id: 18, slug: 'ana-rojas', name: 'Ana Rojas' });
    subirMediaMock.mockReset().mockResolvedValue(71);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ColumnistaSyncService,
        {
          provide: getModelToken(ColumnistaSitio.name),
          useValue: { findOne: findOneMock, updateOne: updateOneMock },
        },
        {
          provide: WordpressClient,
          useValue: {
            buscarTerminoPorSlug: buscarTerminoMock,
            crearOActualizarTermino: crearOActualizarTerminoMock,
            subirMedia: subirMediaMock,
          },
        },
      ],
    }).compile();

    service = module.get(ColumnistaSyncService);
  });

  it('sin mapeo: sube la foto, crea el término con ambos meta y guarda el mapeo', async () => {
    const resuelto = await service.resolverEnSitio(SITIO, columnista, PAGINA_ID);

    expect(subirMediaMock).toHaveBeenCalledWith(SITIO, '/uploads/ana.png');
    expect(crearOActualizarTerminoMock).toHaveBeenCalledWith(
      SITIO,
      'columnista',
      {
        name: 'Ana Rojas',
        slug: 'ana-rojas',
        description: 'Bio',
        meta: { columnista_cargo: 'Analista', columnista_foto: 71 },
      },
      undefined,
    );
    expect(resuelto).toEqual({ termId: 18, mediaId: 71 });
    expect(updateOneMock).toHaveBeenCalledWith(
      { columnista_id: columnista._id, pagina_id: PAGINA_ID },
      expect.objectContaining({ term_id: 18, media_id: 71, hash_sincronizado: hashColumnista(columnista) }),
      { upsert: true },
    );
  });

  it('mapeo fresco: no llama a WordPress en absoluto', async () => {
    findOneMock.mockReturnValue({
      exec: jest.fn().mockResolvedValue({
        term_id: 18,
        media_id: 71,
        hash_sincronizado: hashColumnista(columnista),
      }),
    });

    const resuelto = await service.resolverEnSitio(SITIO, columnista, PAGINA_ID);

    expect(resuelto).toEqual({ termId: 18, mediaId: 71 });
    expect(buscarTerminoMock).not.toHaveBeenCalled();
    expect(crearOActualizarTerminoMock).not.toHaveBeenCalled();
    expect(subirMediaMock).not.toHaveBeenCalled();
  });

  it('hash viejo: re-sincroniza reusando el term_id que ya conocía', async () => {
    findOneMock.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ term_id: 18, media_id: 71, hash_sincronizado: 'viejo' }),
    });

    await service.resolverEnSitio(SITIO, columnista, PAGINA_ID);

    expect(crearOActualizarTerminoMock).toHaveBeenCalledWith(
      SITIO,
      'columnista',
      expect.anything(),
      18,
    );
  });

  // El término puede existir en el sitio sin que nosotros tengamos el mapeo:
  // creado a mano, o mapeo borrado al editar el columnista.
  it('sin mapeo pero con término en el sitio: lo encuentra por slug y actualiza', async () => {
    buscarTerminoMock.mockResolvedValue({ id: 42, slug: 'ana-rojas', name: 'Ana Rojas' });

    await service.resolverEnSitio(SITIO, columnista, PAGINA_ID);

    expect(crearOActualizarTerminoMock).toHaveBeenCalledWith(
      SITIO,
      'columnista',
      expect.anything(),
      42,
    );
  });

  it('columnista sin foto: no sube nada y manda columnista_foto en 0', async () => {
    const sinFoto = { ...columnista, foto_path: undefined };

    const resuelto = await service.resolverEnSitio(SITIO, sinFoto as any, PAGINA_ID);

    expect(subirMediaMock).not.toHaveBeenCalled();
    expect(crearOActualizarTerminoMock).toHaveBeenCalledWith(
      SITIO,
      'columnista',
      expect.objectContaining({ meta: { columnista_cargo: 'Analista', columnista_foto: 0 } }),
      undefined,
    );
    expect(resuelto.mediaId).toBeUndefined();
  });

  // Bug real: una clave de meta ausente deja intacto el valor viejo del lado
  // de WordPress. Borrar la foto desde el ABM borra el mapeo (Task 4), así que
  // la próxima publicación encuentra el término por slug SIN media_id — si
  // `columnista_foto` no viaja, el sitio se queda con la foto vieja para
  // siempre.
  it('foto vaciada: se propaga como columnista_foto: 0 contra el término existente', async () => {
    const sinFoto = { ...columnista, foto_path: undefined };
    buscarTerminoMock.mockResolvedValue({ id: 42, slug: 'ana-rojas', name: 'Ana Rojas' });

    await service.resolverEnSitio(SITIO, sinFoto as any, PAGINA_ID);

    expect(crearOActualizarTerminoMock).toHaveBeenCalledWith(
      SITIO,
      'columnista',
      expect.objectContaining({ meta: expect.objectContaining({ columnista_foto: 0 }) }),
      42,
    );
  });

  // Mismo bug, con el cargo: si `columnista.cargo` se borra, `columnista_cargo`
  // tiene que viajar como cadena vacía, no quedar afuera del payload.
  it('cargo vaciado: se propaga como columnista_cargo vacío', async () => {
    const sinCargo = { ...columnista, cargo: undefined };

    await service.resolverEnSitio(SITIO, sinCargo as any, PAGINA_ID);

    expect(crearOActualizarTerminoMock).toHaveBeenCalledWith(
      SITIO,
      'columnista',
      expect.objectContaining({ meta: expect.objectContaining({ columnista_cargo: '' }) }),
      undefined,
    );
  });

  it('reusa el media_id del mapeo cuando solo cambió el cargo', async () => {
    findOneMock.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ term_id: 18, media_id: 71, hash_sincronizado: 'viejo' }),
    });

    await service.resolverEnSitio(SITIO, columnista, PAGINA_ID);

    expect(subirMediaMock).not.toHaveBeenCalled();
    expect(crearOActualizarTerminoMock).toHaveBeenCalledWith(
      SITIO,
      'columnista',
      expect.objectContaining({ meta: expect.objectContaining({ columnista_foto: 71 }) }),
      18,
    );
  });
});
