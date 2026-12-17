import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { JwtPayload } from '../auth/jwt.strategy';
import { RequierePermiso } from '../auth/permisos.decorator';
import { PermisosGuard } from '../auth/permisos.guard';
import {
  ProgresoPublicacionesEvent,
  RenderEventsGateway,
} from './render-events.gateway';

@Controller('destinos')
@UseGuards(JwtAuthGuard, PermisosGuard)
@RequierePermiso('render')
export class DestinosEnProgresoController {
  constructor(private readonly renderEventsGateway: RenderEventsGateway) {}

  @Get('en-progreso')
  async listar(
    @Req() req: { user: JwtPayload },
  ): Promise<ProgresoPublicacionesEvent[]> {
    return this.renderEventsGateway.obtenerPublicacionesEnProgreso(req.user);
  }
}
