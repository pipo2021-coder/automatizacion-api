import { Body, Controller, Get, Param, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { createReadStream } from 'node:fs';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RequierePermiso } from '../auth/permisos.decorator';
import { PermisosGuard } from '../auth/permisos.guard';
import { TableroService, TableroDia, ResumenMedio } from './tablero.service';
import { EnvioService, ResultadoEnvio } from './envio.service';
import { RearmadoService } from './rearmado.service';
import { TextosSlotService, TextosDeSlot } from './textos-slot.service';
import { AccionSlotDto } from './dto/accion-slot.dto';
import { EditarTextosDto } from './dto/editar-textos.dto';
import { PortadaDocument } from './portada.schema';
import { CandidatoPortada } from './candidatos';

// Curar el tablero es tarea del equipo, no solo de admins (a diferencia de
// PortadaConfigsController, que sí es admin-only). Pero tampoco alcanza con
// estar autenticado: la portada se arma con notas de prensa y se publica a
// nombre del medio, así que pide el mismo permiso que `notas-prensa/`.
@Controller('portadas')
@UseGuards(JwtAuthGuard, PermisosGuard)
@RequierePermiso('prensa')
export class PortadasController {
  constructor(
    private readonly tableroService: TableroService,
    private readonly envioService: EnvioService,
    private readonly rearmadoService: RearmadoService,
    private readonly textosSlotService: TextosSlotService,
  ) {}

  // Una fila por medio activo para el listado de Portadas. Va declarada ANTES
  // que cualquier ruta `:paginaId/...` por el gotcha de matcheo ya documentado
  // en portadas.module.ts — y "resumen" es un segmento fijo, no un id.
  @Get('resumen')
  resumen(): Promise<ResumenMedio[]> {
    return this.tableroService.resumen();
  }

  @Get(':paginaId/tablero')
  tablero(@Param('paginaId') paginaId: string): Promise<TableroDia> {
    return this.tableroService.obtenerTablero(paginaId);
  }

  // Buscador para fijar una nota en un espacio (pregunta abierta 9.3 del brief).
  // Mismo objeto que viaja en `slots[].candidato`, así el frontend no traduce
  // nada. Sin `q` devuelve el pool completo del día.
  @Get(':paginaId/candidatos')
  candidatos(
    @Param('paginaId') paginaId: string,
    @Query('q') q?: string,
  ): Promise<CandidatoPortada[]> {
    return this.tableroService.buscarCandidatos(paginaId, q);
  }

  // Si la edición de mañana ya estaba armada (corrida de las 21:00), el
  // cambio la deja vieja: se programa el rearmado para que a las 06:00 salga
  // con la corrección. No se espera acá — rearmar tarda ~70s y la respuesta
  // del tablero tiene que ser inmediata.
  @Patch(':paginaId/slots')
  async slots(
    @Param('paginaId') paginaId: string,
    @Body() dto: AccionSlotDto,
  ): Promise<TableroDia> {
    const tablero = await this.tableroService.aplicarAccion(paginaId, dto);
    await this.rearmadoService.programarSiHaceFalta(paginaId);
    return tablero;
  }

  // Editor de textos de UN espacio. Aparte del tablero a propósito: meterle
  // los textos de los 22 espacios lo vuelve a cargar para una pantalla que se
  // usa sobre todo para reordenar, y ya se optimizó una vez por lento.
  @Get(':paginaId/slots/:posicion/textos')
  textos(
    @Param('paginaId') paginaId: string,
    @Param('posicion') posicion: string,
  ): Promise<TextosDeSlot> {
    return this.textosSlotService.leer(paginaId, Number(posicion));
  }

  @Patch(':paginaId/slots/:posicion/textos')
  editarTextos(
    @Param('paginaId') paginaId: string,
    @Param('posicion') posicion: string,
    @Body() dto: EditarTextosDto,
  ): Promise<TextosDeSlot> {
    return this.textosSlotService.editar(paginaId, Number(posicion), dto.campos);
  }

  // @Res() estándar (no passthrough) — mismo patrón que renders.controller.ts:
  // la ConflictException de preview() se lanza ANTES de tocar `res`, así que
  // el exception filter de Nest la maneja igual que en cualquier otro endpoint.
  @Get(':paginaId/preview')
  async preview(@Param('paginaId') paginaId: string, @Res() res: Response): Promise<void> {
    const jpg = await this.envioService.preview(paginaId);
    res.setHeader('Content-Type', 'image/jpeg');
    res.send(jpg);
  }

  @Post(':paginaId/enviar')
  enviar(
    @Param('paginaId') paginaId: string,
    @Query('forzar') forzar?: string,
  ): Promise<ResultadoEnvio> {
    return this.envioService.enviar(paginaId, { disparo: 'manual', forzar: forzar === 'true' });
  }

  // Descarga del archivo de una edición del historial: `pdf_path`/`jpg_path`
  // son rutas de disco del server y no se pueden pedir desde el navegador.
  @Get(':paginaId/historial/:portadaId/archivo')
  async archivo(
    @Param('paginaId') paginaId: string,
    @Param('portadaId') portadaId: string,
    @Res() res: Response,
    @Query('formato') formato?: string,
  ): Promise<void> {
    const tipo = formato === 'pdf' ? 'pdf' : 'jpg';
    const { ruta, nombre } = await this.envioService.archivoDeEdicion(paginaId, portadaId, tipo);

    res.setHeader('Content-Type', tipo === 'pdf' ? 'application/pdf' : 'image/jpeg');
    // `inline`: el JPG de la portada se mira en el navegador; el PDF también
    // abre en el visor, y "guardar como" sigue disponible desde ahí.
    res.setHeader('Content-Disposition', `inline; filename="${nombre}"`);
    createReadStream(ruta).pipe(res);
  }

  @Get(':paginaId/historial')
  historial(@Param('paginaId') paginaId: string): Promise<PortadaDocument[]> {
    return this.envioService.historial(paginaId);
  }
}
