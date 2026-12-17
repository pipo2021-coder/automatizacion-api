import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { JwtPayload } from '../auth/jwt.strategy';
import { RequierePermiso } from '../auth/permisos.decorator';
import { PermisosGuard } from '../auth/permisos.guard';
import { parsearPaginacion } from '../common/paginacion.util';
import { ProgramarVentanaDto } from '../programacion/dto/programar.dto';
import { ventanaDeCampos, ventanaDeDto } from '../programacion/ventana-http';
import { ActualizarColumnaDto } from './dto/actualizar-columna.dto';
import { CrearColumnaDto } from './dto/crear-columna.dto';
import { ColumnasService } from './columnas.service';

@Controller('columnas')
@UseGuards(JwtAuthGuard, PermisosGuard)
@RequierePermiso('prensa')
export class ColumnasController {
  constructor(private readonly columnasService: ColumnasService) {}

  @Post()
  async crear(@Body() dto: CrearColumnaDto, @Req() req: { user: JwtPayload }) {
    return this.columnasService.crear({
      usuarioId: req.user.sub,
      columnistaId: dto.columnista_id,
      titulo: dto.titulo,
      cuerpoHtml: dto.cuerpo_html,
      extracto: dto.extracto,
      paginasIds: dto.paginas_ids,
      ventana: ventanaDeCampos(dto.programar_inicio, dto.programar_fin),
    });
  }

  @Get()
  async listar(@Query('page') page?: string, @Query('limit') limit?: string) {
    return this.columnasService.listar(parsearPaginacion(page, limit));
  }

  @Get(':id')
  async obtener(@Param('id') id: string) {
    return this.columnasService.obtener(id);
  }

  @Patch(':id')
  async actualizar(@Param('id') id: string, @Body() dto: ActualizarColumnaDto) {
    return this.columnasService.actualizar(id, {
      columnistaId: dto.columnista_id,
      titulo: dto.titulo,
      cuerpoHtml: dto.cuerpo_html,
      extracto: dto.extracto,
    });
  }

  @Delete(':id')
  async eliminar(@Param('id') id: string) {
    return this.columnasService.eliminar(id);
  }

  @Post(':id/destinos/:destinoId/reintentar')
  async reintentarDestino(@Param('id') id: string, @Param('destinoId') destinoId: string) {
    return this.columnasService.reintentarDestino(id, destinoId);
  }

  @Delete(':id/destinos/:destinoId')
  async despublicarDestino(@Param('id') id: string, @Param('destinoId') destinoId: string) {
    return this.columnasService.despublicarDestino(id, destinoId);
  }

  @Post(':id/programar')
  async programar(@Param('id') id: string, @Body() dto: ProgramarVentanaDto) {
    return this.columnasService.programar(id, ventanaDeDto(dto));
  }

  @Delete(':id/programacion')
  async cancelarProgramacion(@Param('id') id: string) {
    return this.columnasService.cancelarProgramacion(id);
  }

  @Post(':id/destinos/:destinoId/publicar-ahora')
  async publicarAhora(@Param('id') id: string, @Param('destinoId') destinoId: string) {
    return this.columnasService.publicarAhora(id, destinoId);
  }
}
