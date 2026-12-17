import { Test, TestingModule } from '@nestjs/testing';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

describe('DashboardController', () => {
  let controller: DashboardController;
  const getDashboardMock = jest.fn();

  beforeEach(async () => {
    getDashboardMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [DashboardController],
      providers: [
        { provide: DashboardService, useValue: { getDashboard: getDashboardMock } },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<DashboardController>(DashboardController);
  });

  it('delegates GET /dashboard to DashboardService.getDashboard with the current usuario', async () => {
    const usuario = { sub: 'usuario-1', email: 'a@b.com', rol: 'regular' as const };
    getDashboardMock.mockResolvedValue({ personal: { actividad: {}, rendimiento: {} } });

    const resultado = await controller.obtener({ user: usuario });

    expect(resultado).toEqual({ personal: { actividad: {}, rendimiento: {} } });
    expect(getDashboardMock).toHaveBeenCalledWith(usuario);
  });
});
