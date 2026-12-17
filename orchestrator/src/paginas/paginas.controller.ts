import {
  Controller,
  ForbiddenException,
  Get,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { JwtPayload } from '../auth/jwt.strategy';
import { RequierePermiso } from '../auth/permisos.decorator';
import { PermisosGuard } from '../auth/permisos.guard';
import { PaginaDocument } from './pagina.schema';
import { PaginasService } from './paginas.service';

@Controller('paginas')
@UseGuards(JwtAuthGuard, PermisosGuard)
@RequierePermiso('prensa', 'render')
export class PaginasController {
  constructor(private readonly paginasService: PaginasService) {}

  @Get()
  async listar(
    @Query('incluirIncompletas') incluirIncompletas: string | undefined,
    @Query('modo') modo: string | undefined,
    @Req() req: { user: JwtPayload },
  ): Promise<PaginaDocument[]> {
    if (incluirIncompletas === 'true') {
      // Las páginas sin línea gráfica solo le sirven a quien va a
      // configurársela, y ese es el editor de capas — abierto al permiso
      // `render` el 2026-09-02 junto con el resto del módulo. Sin esto, un
      // usuario `render` entra al editor pero el selector no le muestra
      // ninguna de las 44 páginas que faltan calibrar, que son justo las que
      // hay que trabajar.
      const puedeVerIncompletas =
        req.user.rol === 'admin' ||
        (Array.isArray(req.user.permisos) &&
          req.user.permisos.includes('render'));
      if (!puedeVerIncompletas) {
        throw new ForbiddenException(
          'Solo un admin o un usuario con permiso de render puede listar páginas sin línea gráfica configurada',
        );
      }
      return this.paginasService.listTodas();
    }
    if (modo === 'wordpress') {
      return this.paginasService.listSeleccionablesWordpress();
    }
    if (modo === 'directo') {
      return this.paginasService.listModoDirecto();
    }
    return this.paginasService.listSeleccionables();
  }
}
