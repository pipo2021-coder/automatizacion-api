import { ConflictException, NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';
import { Columnista } from './columnista.schema';
import { ColumnistaSitio } from './columnista-sitio.schema';
import { ColumnistasService } from './columnistas.service';

describe('ColumnistasService', () => {
  let service: ColumnistasService;

  const columnistaCreateMock = jest.fn();
  const columnistaFindByIdMock = jest.fn();
  const columnistaFindOneMock = jest.fn();
  const sitioDeleteManyMock = jest.fn();

  beforeEach(async () => {
    columnistaCreateMock.mockReset();
    columnistaFindByIdMock.mockReset();
    columnistaFindOneMock.mockReset().mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
    sitioDeleteManyMock.mockReset().mockReturnValue({ exec: jest.fn().mockResolvedValue(undefined) });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ColumnistasService,
        {
          provide: getModelToken(Columnista.name),
          useValue: {
            create: columnistaCreateMock,
            find: jest.fn(() => ({ sort: () => ({ exec: jest.fn().mockResolvedValue([]) }) })),
            findById: columnistaFindByIdMock,
            findOne: columnistaFindOneMock,
          },
        },
        {
          provide: getModelToken(ColumnistaSitio.name),
          useValue: { deleteMany: sitioDeleteManyMock },
        },
      ],
    }).compile();

    service = module.get(ColumnistasService);
  });

  it('genera el slug a partir del nombre', async () => {
    columnistaCreateMock.mockImplementation((doc) => doc);
    await service.crear({ nombre: 'José Ñuflo', cargo: 'Analista' });
    expect(columnistaCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({ slug: 'jose-nuflo', nombre: 'José Ñuflo', activo: true }),
    );
  });

  it('rechaza un nombre que colisiona en slug con otro columnista', async () => {
    columnistaFindOneMock.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ _id: new Types.ObjectId(), nombre: 'Jose Nuflo' }),
    });
    await expect(service.crear({ nombre: 'José Ñuflo' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('404 si el id no es un ObjectId válido', async () => {
    await expect(service.obtener('no-es-un-id')).rejects.toBeInstanceOf(NotFoundException);
  });

  // El hash vive en columnistas_sitio, no en el columnista: borrar los mapeos
  // es lo que fuerza la re-sincronización en la próxima publicación.
  it('editar datos que van a WordPress borra los mapeos por sitio', async () => {
    const columnista = {
      _id: new Types.ObjectId(),
      nombre: 'Ana',
      slug: 'ana',
      cargo: 'Vieja',
      save: jest.fn(),
    };
    columnistaFindByIdMock.mockReturnValue({ exec: jest.fn().mockResolvedValue(columnista) });

    await service.actualizar(columnista._id.toString(), { cargo: 'Nueva' });

    expect(columnista.cargo).toBe('Nueva');
    expect(sitioDeleteManyMock).toHaveBeenCalledWith({ columnista_id: columnista._id });
  });

  it('desactivar es baja lógica y no toca los mapeos', async () => {
    const columnista = { _id: new Types.ObjectId(), activo: true, save: jest.fn() };
    columnistaFindByIdMock.mockReturnValue({ exec: jest.fn().mockResolvedValue(columnista) });

    await service.desactivar(columnista._id.toString());

    expect(columnista.activo).toBe(false);
    expect(sitioDeleteManyMock).not.toHaveBeenCalled();
  });
});
