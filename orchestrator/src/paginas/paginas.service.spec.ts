import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { PaginasService } from './paginas.service';
import { Pagina } from './pagina.schema';

describe('PaginasService', () => {
  let service: PaginasService;
  const execMock = jest.fn();
  const sortExecMock = jest.fn();
  const selectExecMock = jest.fn();
  const selectSortExecMock = jest.fn();
  const sortMock = jest.fn(() => ({ exec: sortExecMock }));
  const selectSortMock = jest.fn(() => ({ exec: selectSortExecMock }));
  const selectMock = jest.fn(() => ({
    exec: selectExecMock,
    sort: selectSortMock,
  }));
  const findMock = jest.fn(() => ({
    exec: execMock,
    sort: sortMock,
    select: selectMock,
  }));

  beforeEach(async () => {
    execMock.mockReset();
    sortExecMock.mockReset();
    selectExecMock.mockReset();
    selectSortExecMock.mockReset();
    sortMock.mockClear();
    selectSortMock.mockClear();
    selectMock.mockClear();
    findMock.mockClear();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PaginasService,
        { provide: getModelToken(Pagina.name), useValue: { find: findMock } },
      ],
    }).compile();

    service = module.get<PaginasService>(PaginasService);
  });

  it('queries only páginas with at least one overlay_format configured, excluding WordPress credentials', async () => {
    const paginas = [{ nombre: 'Radar Illimani' }];
    selectExecMock.mockResolvedValue(paginas);

    const result = await service.listSeleccionables();

    expect(result).toEqual(paginas);
    expect(findMock).toHaveBeenCalledWith({
      'overlay_formats.0': { $exists: true },
    });
    expect(selectMock).toHaveBeenCalledWith(
      '-wordpress_usuario -wordpress_app_password_cifrado',
    );
  });

  it('queries all páginas, sorted by name, for the admin listing (sin excluir campos, admin ve todo)', async () => {
    const paginas = [{ nombre: 'Radar Illimani' }, { nombre: 'Sin línea' }];
    sortExecMock.mockResolvedValue(paginas);

    const result = await service.listTodas();

    expect(result).toEqual(paginas);
    expect(findMock).toHaveBeenCalledWith();
    expect(sortMock).toHaveBeenCalledWith({ nombre: 1 });
    expect(selectMock).not.toHaveBeenCalled();
  });

  it('queries all páginas, sorted by name, for modo directo (sin filtrar por overlay_formats), excluding WordPress credentials', async () => {
    const paginas = [{ nombre: 'Radar Illimani' }, { nombre: 'Sin línea' }];
    selectSortExecMock.mockResolvedValue(paginas);

    const result = await service.listModoDirecto();

    expect(result).toEqual(paginas);
    expect(findMock).toHaveBeenCalledWith();
    expect(selectMock).toHaveBeenCalledWith(
      '-wordpress_usuario -wordpress_app_password_cifrado',
    );
    expect(selectSortMock).toHaveBeenCalledWith({ nombre: 1 });
  });

  it('queries only páginas with wordpress_url configurado, sorted by name, excluding WordPress credentials', async () => {
    const paginas = [{ nombre: 'Radar Illimani' }];
    selectSortExecMock.mockResolvedValue(paginas);

    const result = await service.listSeleccionablesWordpress();

    expect(result).toEqual(paginas);
    expect(findMock).toHaveBeenCalledWith({
      wordpress_url: { $exists: true, $ne: null },
    });
    expect(selectMock).toHaveBeenCalledWith(
      '-wordpress_usuario -wordpress_app_password_cifrado',
    );
    expect(selectSortMock).toHaveBeenCalledWith({ nombre: 1 });
  });
});
