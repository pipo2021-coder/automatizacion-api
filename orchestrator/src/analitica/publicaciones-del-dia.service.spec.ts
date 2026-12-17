import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { PublicacionesDelDiaService } from './publicaciones-del-dia.service';
import { DestinoWordpress } from '../notas-prensa/destino-wordpress.schema';
import { NotaPrensa } from '../notas-prensa/nota-prensa.schema';

const PAGINA_A = new Types.ObjectId();
const PAGINA_B = new Types.ObjectId();
const NOTA_AUTO = new Types.ObjectId();
const NOTA_MANUAL = new Types.ObjectId();

describe('PublicacionesDelDiaService', () => {
  let service: PublicacionesDelDiaService;

  const destinoFind = jest.fn();
  const notaFind = jest.fn();

  function conDestinos(destinos: unknown[], notas: unknown[]) {
    destinoFind.mockReturnValue({
      select: () => ({ lean: () => ({ exec: async () => destinos }) }),
    });
    notaFind.mockReturnValue({
      select: () => ({ lean: () => ({ exec: async () => notas }) }),
    });
  }

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PublicacionesDelDiaService,
        { provide: getModelToken(DestinoWordpress.name), useValue: { find: destinoFind } },
        { provide: getModelToken(NotaPrensa.name), useValue: { find: notaFind } },
      ],
    }).compile();
    service = module.get(PublicacionesDelDiaService);
  });

  it('separa las publicadas por el sistema de las cargadas a mano', async () => {
    conDestinos(
      [
        { nota_id: NOTA_AUTO, pagina_id: PAGINA_A },
        { nota_id: NOTA_AUTO, pagina_id: PAGINA_B },
        { nota_id: NOTA_MANUAL, pagina_id: PAGINA_A },
      ],
      [
        { _id: NOTA_AUTO, origen: 'scraper' },
        { _id: NOTA_MANUAL, origen: 'usuario' },
      ],
    );

    const resultado = await service.contar('2026-08-03');

    // La nota automática salió en 2 sitios: son 2 publicaciones, no 1.
    expect(resultado).toMatchObject({ automaticas: 2, manuales: 1, total: 3 });
    expect(resultado.porPagina.get(String(PAGINA_A))).toEqual({
      automaticas: 1, manuales: 1, total: 2,
    });
    expect(resultado.porPagina.get(String(PAGINA_B))).toEqual({
      automaticas: 1, manuales: 0, total: 1,
    });
  });

  // El corte del día tiene que ser el de Bolivia: en UTC, todo lo publicado
  // entre las 20:00 y la medianoche caería en el día siguiente.
  it('acota la ventana al día boliviano, no al UTC', async () => {
    conDestinos([], []);

    await service.contar('2026-08-03');

    const filtro = destinoFind.mock.calls[0][0];
    expect(filtro.estado).toBe('publicado');
    expect(filtro.updatedAt.$gte.toISOString()).toBe('2026-08-03T04:00:00.000Z');
    expect(filtro.updatedAt.$lte.toISOString()).toBe('2026-08-04T03:59:59.999Z');
  });

  it('solo cuenta destinos publicados, no los que fallaron', async () => {
    conDestinos([], []);

    await service.contar('2026-08-03');

    expect(destinoFind.mock.calls[0][0].estado).toBe('publicado');
  });

  it('sin publicaciones ese día devuelve ceros, sin consultar notas', async () => {
    conDestinos([], []);

    const resultado = await service.contar('2026-08-03');

    expect(resultado).toMatchObject({ automaticas: 0, manuales: 0, total: 0 });
    expect(notaFind).not.toHaveBeenCalled();
  });

  // Una nota borrada después de publicarse deja su destino huérfano: se cuenta
  // como manual en vez de inventar un origen que ya no se puede leer.
  it('un destino cuya nota ya no existe cuenta como manual, sin romper', async () => {
    conDestinos([{ nota_id: NOTA_AUTO, pagina_id: PAGINA_A }], []);

    const resultado = await service.contar('2026-08-03');

    expect(resultado).toMatchObject({ automaticas: 0, manuales: 1, total: 1 });
  });
});
