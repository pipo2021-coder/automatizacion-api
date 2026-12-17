import { Body, Controller, Delete, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { JwtPayload } from '../auth/jwt.strategy';
import { RequierePermiso } from '../auth/permisos.decorator';
import { PermisosGuard } from '../auth/permisos.guard';
import { ProgramarFechaDto, ProgramarVentanaDto } from '../programacion/dto/programar.dto';
import { ventanaDeDto } from '../programacion/ventana-http';
import { CaptionMasivoDto } from './dto/caption-masivo.dto';
import { EditarDestinoDto } from './dto/editar-destino.dto';
import { ProgramacionMetaService } from './programacion-meta.service';
import { PublicacionesService } from './publicaciones.service';

@Controller('trabajos')
@UseGuards(JwtAuthGuard, PermisosGuard)
@RequierePermiso('render')
export class PublicacionesController {
  constructor(
    private readonly publicacionesService: PublicacionesService,
    private readonly programacionMeta: ProgramacionMetaService,
  ) {}

  @Post(':id/destinos/preparar')
  async prepararDestinos(
    @Param('id') id: string,
    @Req() req: { user: JwtPayload },
  ) {
    return this.publicacionesService.prepararDestinos(id, req.user);
  }

  @Post(':id/publicar')
  async publicar(@Param('id') id: string, @Req() req: { user: JwtPayload }) {
    return this.publicacionesService.publicar(id, req.user);
  }

  @Get(':id/destinos')
  async listarDestinos(
    @Param('id') id: string,
    @Req() req: { user: JwtPayload },
  ) {
    return this.publicacionesService.listarDestinos(id, req.user);
  }

  @Patch(':id/destinos/caption-masivo')
  async aplicarCaptionMasivo(
    @Param('id') id: string,
    @Body() dto: CaptionMasivoDto,
    @Req() req: { user: JwtPayload },
  ) {
    return this.publicacionesService.aplicarCaptionMasivo(id, req.user, dto);
  }

  @Patch(':id/destinos/:destinoId')
  async editarDestino(
    @Param('id') id: string,
    @Param('destinoId') destinoId: string,
    @Body() dto: EditarDestinoDto,
    @Req() req: { user: JwtPayload },
  ) {
    return this.publicacionesService.editarDestino(id, destinoId, req.user, dto);
  }

  @Post(':id/destinos/:destinoId/publicar')
  async publicarDestino(
    @Param('id') id: string,
    @Param('destinoId') destinoId: string,
    @Req() req: { user: JwtPayload },
  ) {
    return this.publicacionesService.publicarDestino(id, destinoId, req.user);
  }

  @Post(':id/renders/:renderId/publicar')
  async publicarRender(
    @Param('id') id: string,
    @Param('renderId') renderId: string,
    @Req() req: { user: JwtPayload },
  ) {
    return this.publicacionesService.publicarRender(id, renderId, req.user);
  }

  @Post(':id/destinos/:destinoId/reintentar')
  async reintentarDestino(
    @Param('id') id: string,
    @Param('destinoId') destinoId: string,
    @Req() req: { user: JwtPayload },
  ) {
    return this.publicacionesService.reintentarDestino(id, destinoId, req.user);
  }

  @Delete(':id/destinos/:destinoId/publicacion')
  async eliminarPublicacion(
    @Param('id') id: string,
    @Param('destinoId') destinoId: string,
    @Req() req: { user: JwtPayload },
  ) {
    return this.publicacionesService.eliminarPublicacion(id, destinoId, req.user);
  }

  @Post(':id/programar')
  async programarTrabajo(
    @Param('id') id: string,
    @Body() dto: ProgramarVentanaDto,
    @Req() req: { user: JwtPayload },
  ) {
    return this.programacionMeta.programarTrabajo(id, req.user, ventanaDeDto(dto));
  }

  @Delete(':id/programacion')
  async cancelarProgramacionTrabajo(@Param('id') id: string, @Req() req: { user: JwtPayload }) {
    return this.programacionMeta.cancelarTrabajo(id, req.user);
  }

  @Post(':id/renders/:renderId/programar')
  async programarRender(
    @Param('id') id: string,
    @Param('renderId') renderId: string,
    @Body() dto: ProgramarVentanaDto,
    @Req() req: { user: JwtPayload },
  ) {
    return this.programacionMeta.programarRender(id, renderId, req.user, ventanaDeDto(dto));
  }

  @Post(':id/destinos/:destinoId/programar')
  async programarDestino(
    @Param('id') id: string,
    @Param('destinoId') destinoId: string,
    @Body() dto: ProgramarFechaDto,
    @Req() req: { user: JwtPayload },
  ) {
    return this.programacionMeta.programarDestino(id, destinoId, req.user, new Date(dto.fecha));
  }

  @Delete(':id/destinos/:destinoId/programacion')
  async cancelarProgramacionDestino(
    @Param('id') id: string,
    @Param('destinoId') destinoId: string,
    @Req() req: { user: JwtPayload },
  ) {
    return this.programacionMeta.cancelarDestino(id, destinoId, req.user);
  }
}
