import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { Pagina, PaginaDocument } from '../paginas/pagina.schema';
import { AnaliticaEnvioService, ResultadoReporte } from './analitica-envio.service';
import { CargarPropiedadesDto } from './dto/cargar-propiedades.dto';
import { PropiedadGa, PropiedadGaDocument } from './propiedad-ga.schema';

// Admin-only: configurar de qué propiedad de GA4 sale cada sitio y disparar el
// reporte a mano son tareas de administración, no de la redacción.
@Controller('analitica')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class AnaliticaController {
  constructor(
    private readonly envioService: AnaliticaEnvioService,
    @InjectModel(PropiedadGa.name) private readonly propiedadModel: Model<PropiedadGaDocument>,
    @InjectModel(Pagina.name) private readonly paginaModel: Model<PaginaDocument>,
  ) {}

  // Listado para la carga: todas las páginas con sitio WordPress y su property
  // id si ya está configurado. Es la pantalla que dice qué falta cargar.
  @Get('propiedades')
  async listar() {
    const paginas = await this.paginaModel
      .find({ wordpress_url: { $exists: true, $ne: null } })
      .select('nombre wordpress_url')
      .lean()
      .exec();
    const propiedades = await this.propiedadModel.find().lean().exec();
    const porPagina = new Map(propiedades.map((p) => [String(p.pagina_id), p]));

    return paginas.map((pagina) => {
      const propiedad = porPagina.get(String(pagina._id));
      return {
        pagina_id: String(pagina._id),
        nombre: pagina.nombre,
        wordpress_url: pagina.wordpress_url,
        property_id: propiedad?.property_id ?? null,
        activa: propiedad?.activa ?? false,
      };
    });
  }

  // Carga en bloque: 20 sitios de a uno es una tarea para nadie. Upsert por
  // página, así que reenviar la lista corregida pisa lo anterior.
  @Post('propiedades')
  async cargar(@Body() dto: CargarPropiedadesDto) {
    const resultados: Array<{ pagina_id: string; property_id: string }> = [];
    for (const item of dto.propiedades) {
      const pagina = await this.paginaModel.findById(item.pagina_id).exec();
      if (!pagina) throw new NotFoundException(`No existe la página ${item.pagina_id}`);
      await this.propiedadModel
        .findOneAndUpdate(
          { pagina_id: new Types.ObjectId(item.pagina_id) },
          { $set: { property_id: item.property_id.trim() }, $setOnInsert: { activa: true } },
          { upsert: true, setDefaultsOnInsert: true },
        )
        .exec();
      resultados.push({ pagina_id: item.pagina_id, property_id: item.property_id.trim() });
    }
    return { cargadas: resultados.length, propiedades: resultados };
  }

  @Patch('propiedades/:paginaId')
  async cambiarEstado(@Param('paginaId') paginaId: string, @Body() body: { activa: boolean }) {
    const actualizada = await this.propiedadModel
      .findOneAndUpdate(
        { pagina_id: new Types.ObjectId(paginaId) },
        { $set: { activa: Boolean(body.activa) } },
        { new: true },
      )
      .exec();
    if (!actualizada) throw new NotFoundException('Esa página no tiene propiedad de GA4 configurada');
    return { pagina_id: paginaId, activa: actualizada.activa };
  }

  // Genera el PDF y lo devuelve, sin mandarlo al grupo — para revisar antes de
  // que salga solo, o para ver un día puntual.
  @Get('reporte')
  async reporte(@Res() res: Response, @Query('fecha') fecha?: string): Promise<void> {
    const hoy = fecha ? new Date(`${fecha}T12:00:00Z`) : new Date();
    if (Number.isNaN(hoy.getTime())) throw new NotFoundException('Fecha inválida');
    const { pdf, nombre } = await this.envioService.generar(hoy);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${nombre}"`);
    res.send(pdf);
  }

  @Post('reporte/enviar')
  enviar(): Promise<ResultadoReporte> {
    return this.envioService.generarYEnviar(new Date());
  }

}
