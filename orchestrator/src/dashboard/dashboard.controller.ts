import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { JwtPayload } from '../auth/jwt.strategy';
import { RequierePermiso } from '../auth/permisos.decorator';
import { PermisosGuard } from '../auth/permisos.guard';
import { DashboardResponse, DashboardService } from './dashboard.service';

@Controller('dashboard')
@UseGuards(JwtAuthGuard, PermisosGuard)
@RequierePermiso('prensa', 'render')
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Get()
  async obtener(
    @Req() req: { user: JwtPayload },
  ): Promise<DashboardResponse> {
    return this.dashboardService.getDashboard(req.user);
  }
}
