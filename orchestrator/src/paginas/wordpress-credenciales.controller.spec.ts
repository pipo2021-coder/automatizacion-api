import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { WordpressCredencialesController } from './wordpress-credenciales.controller';
import { WordpressCredencialesClient } from './wordpress-credenciales-client';

describe('WordpressCredencialesController', () => {
  let controller: WordpressCredencialesController;
  const actualizarMock = jest.fn();

  const configServiceMock = {
    get: jest.fn(() => '0'.repeat(64)),
  } as unknown as ConfigService;

  beforeEach(async () => {
    actualizarMock.mockReset().mockResolvedValue(undefined);

    const module: TestingModule = await Test.createTestingModule({
      controllers: [WordpressCredencialesController],
      providers: [
        { provide: WordpressCredencialesClient, useValue: { actualizar: actualizarMock } },
        { provide: ConfigService, useValue: configServiceMock },
      ],
    }).compile();

    controller = module.get<WordpressCredencialesController>(
      WordpressCredencialesController,
    );
  });

  it('cifra el password y proxea a render-service', async () => {
    const respuesta = await controller.actualizar('p1', {
      wordpress_url: 'http://localhost:8086',
      wordpress_usuario: 'admin',
      wordpress_app_password: 'password-en-claro',
    });

    expect(respuesta).toEqual({
      paginaId: 'p1',
      wordpress_url: 'http://localhost:8086',
      wordpress_usuario: 'admin',
    });
    expect(actualizarMock).toHaveBeenCalledTimes(1);
    const [paginaId, datos] = actualizarMock.mock.calls[0];
    expect(paginaId).toBe('p1');
    expect(datos.wordpress_url).toBe('http://localhost:8086');
    expect(datos.wordpress_usuario).toBe('admin');
    expect(datos.wordpress_app_password_cifrado).not.toBe('password-en-claro');
  });
});
