import { BadRequestException, Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { JwtPayload } from '../auth/jwt.strategy';
import { RequierePermiso } from '../auth/permisos.decorator';
import { PermisosGuard } from '../auth/permisos.guard';
import { ProgramacionCalendarioService } from './programacion-calendario.service';

function fechaDeQuery(valor: string | undefined, nombre: string): Date {
  const fecha = valor ? new Date(valor) : new Date(NaN);
  if (Number.isNaN(fecha.getTime())) {
    throw new BadRequestException(`"${nombre}" tiene que ser una fecha ISO 8601`);
  }
  return fecha;
}

// Cualquiera de los dos permisos alcanza; el service filtra qué ve cada uno.
@Controller('programaciones')
@UseGuards(JwtAuthGuard, PermisosGuard)
@RequierePermiso('prensa', 'render')
export class ProgramacionController {
  constructor(private readonly calendario: ProgramacionCalendarioService) {}

  @Get()
  async listar(
    @Query('desde') desde: string | undefined,
    @Query('hasta') hasta: string | undefined,
    @Req() req: { user: JwtPayload },
  ) {
    return this.calendario.listar(req.user, fechaDeQuery(desde, 'desde'), fechaDeQuery(hasta, 'hasta'));
  }
}
