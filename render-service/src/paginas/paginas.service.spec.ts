import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { PaginasService } from './paginas.service';
import { Pagina } from './paginas.schema';

describe('PaginasService', () => {
  let service: PaginasService;
  const execMock = jest.fn();
  const findByIdMock = jest.fn(() => ({ exec: execMock }));

  beforeEach(async () => {
    execMock.mockReset();
    findByIdMock.mockClear();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PaginasService,
        {
          provide: getModelToken(Pagina.name),
          useValue: { findById: findByIdMock },
        },
      ],
    }).compile();

    service = module.get<PaginasService>(PaginasService);
  });

  it('returns the pagina when found', async () => {
    const pagina = { _id: '507f1f77bcf86cd799439011', nombre: 'Noticias 01' };
    execMock.mockResolvedValue(pagina);

    const result = await service.findById('507f1f77bcf86cd799439011');

    expect(result).toEqual(pagina);
    expect(findByIdMock).toHaveBeenCalledWith('507f1f77bcf86cd799439011');
  });

  it('throws NotFoundException when the pagina does not exist', async () => {
    execMock.mockResolvedValue(null);

    await expect(service.findById('507f1f77bcf86cd799439011')).rejects.toThrow(
      NotFoundException,
    );
  });

  describe('actualizarWordpress', () => {
    const saveMock = jest.fn();

    beforeEach(() => {
      saveMock.mockReset().mockResolvedValue(undefined);
    });

    it('actualiza los campos de wordpress y guarda', async () => {
      const pagina = {
        _id: '507f1f77bcf86cd799439011',
        nombre: 'Noticias 01',
        save: saveMock,
      };
      execMock.mockResolvedValue(pagina);

      const resultado = await service.actualizarWordpress('507f1f77bcf86cd799439011', {
        wordpress_url: 'http://localhost:8086',
        wordpress_usuario: 'admin',
        wordpress_app_password_cifrado: 'cifrado-xyz',
      });

      expect(resultado).toBe(pagina);
      expect((pagina as any).wordpress_url).toBe('http://localhost:8086');
      expect((pagina as any).wordpress_usuario).toBe('admin');
      expect((pagina as any).wordpress_app_password_cifrado).toBe('cifrado-xyz');
      expect(saveMock).toHaveBeenCalled();
    });

    it('lanza NotFoundException si la página no existe', async () => {
      execMock.mockResolvedValue(null);

      await expect(
        service.actualizarWordpress('507f1f77bcf86cd799439011', {
          wordpress_url: 'http://localhost:8086',
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
