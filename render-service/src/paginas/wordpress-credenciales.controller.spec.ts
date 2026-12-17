import { Test, TestingModule } from '@nestjs/testing';
import { WordpressCredencialesController } from './wordpress-credenciales.controller';
import { PaginasService } from './paginas.service';

describe('WordpressCredencialesController', () => {
  let controller: WordpressCredencialesController;
  const actualizarWordpressMock = jest.fn();

  beforeEach(async () => {
    actualizarWordpressMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [WordpressCredencialesController],
      providers: [
        { provide: PaginasService, useValue: { actualizarWordpress: actualizarWordpressMock } },
      ],
    }).compile();

    controller = module.get<WordpressCredencialesController>(
      WordpressCredencialesController,
    );
  });

  it('delega en PaginasService.actualizarWordpress', async () => {
    const resultado = { _id: 'p1', wordpress_url: 'http://localhost:8086' };
    actualizarWordpressMock.mockResolvedValue(resultado);

    const dto = {
      wordpress_url: 'http://localhost:8086',
      wordpress_usuario: 'admin',
      wordpress_app_password_cifrado: 'cifrado-xyz',
    };

    const respuesta = await controller.actualizar('p1', dto);

    expect(respuesta).toBe(resultado);
    expect(actualizarWordpressMock).toHaveBeenCalledWith('p1', dto);
  });
});
