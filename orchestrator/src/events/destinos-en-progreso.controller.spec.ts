import { Test, TestingModule } from '@nestjs/testing';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { DestinosEnProgresoController } from './destinos-en-progreso.controller';
import { RenderEventsGateway } from './render-events.gateway';

describe('DestinosEnProgresoController', () => {
  let controller: DestinosEnProgresoController;
  const obtenerPublicacionesEnProgresoMock = jest.fn();

  beforeEach(async () => {
    obtenerPublicacionesEnProgresoMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [DestinosEnProgresoController],
      providers: [
        {
          provide: RenderEventsGateway,
          useValue: {
            obtenerPublicacionesEnProgreso: obtenerPublicacionesEnProgresoMock,
          },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<DestinosEnProgresoController>(
      DestinosEnProgresoController,
    );
  });

  it('delegates to RenderEventsGateway.obtenerPublicacionesEnProgreso with the authenticated usuario', async () => {
    const usuario = { sub: 'usuario-1', email: 'a@b.com', rol: 'regular' as const };
    obtenerPublicacionesEnProgresoMock.mockResolvedValue([
      { trabajoId: 'trabajo-1', contexto: 'RONALDO', publicando: 2 },
    ]);

    const resultado = await controller.listar({ user: usuario });

    expect(resultado).toEqual([
      { trabajoId: 'trabajo-1', contexto: 'RONALDO', publicando: 2 },
    ]);
    expect(obtenerPublicacionesEnProgresoMock).toHaveBeenCalledWith(usuario);
  });
});
