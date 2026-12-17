import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RequierePermiso } from '../auth/permisos.decorator';
import { PermisosGuard } from '../auth/permisos.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { PortadaConfig, PortadaConfigDocument } from './portada-config.schema';
import { Pagina, PaginaDocument } from '../paginas/pagina.schema';
import { TemplateRegistry, TemplateMeta } from './template-registry';
import { ActualizarConfigDto } from './dto/actualizar-config.dto';
import { ActualizarIndicadoresDto } from './dto/actualizar-indicadores.dto';
import { IndicadoresService, IndicadoresValores } from './indicadores.service';
import { IndicadoresCronService } from './indicadores-cron.service';

// El documento de config tal cual sale de Mongo, más el nombre del medio.
type ConfigConNombre = Record<string, unknown> & { nombre_pagina: string | null };

// Admin-only por defecto: cualquier método nuevo de este controller nace
// cerrado. Las DOS lecturas que la pantalla de Portadas necesita (configs e
// indicadores) se abren una por una al permiso `prensa` — sin eso, un usuario
// con `prensa` que no fuera admin recibía 403 al entrar a Portadas, aunque el
// tablero en sí ya le estuviera permitido. Escribir sigue siendo de admin.
@Controller('portadas')
@UseGuards(JwtAuthGuard, RolesGuard, PermisosGuard)
@Roles('admin')
export class PortadaConfigsController {
  constructor(
    @InjectModel(PortadaConfig.name) private readonly configModel: Model<PortadaConfigDocument>,
    @InjectModel(Pagina.name) private readonly paginaModel: Model<PaginaDocument>,
    private readonly templateRegistry: TemplateRegistry,
    private readonly indicadoresService: IndicadoresService,
    private readonly indicadoresCron: IndicadoresCronService,
  ) {}

  @Get('templates')
  templates(): TemplateMeta[] {
    return this.templateRegistry.listar();
  }

  // Devuelve el documento de config + `nombre_pagina` resuelto. Sin eso el
  // frontend mostraba el ObjectId, o tenía que cruzar contra `GET /paginas` en
  // cada visita — y una página con portada que no aparezca en ese listado se
  // seguía viendo como id (pedido del frontend, 2026-08-04). Una página
  // borrada deja `nombre_pagina: null`, no rompe el listado.
  @Get('configs')
  @Roles('admin', 'regular')
  @RequierePermiso('prensa')
  async listar(): Promise<ConfigConNombre[]> {
    const configs = await this.configModel.find().lean().exec();
    const paginas = await this.paginaModel
      .find({ _id: { $in: configs.map((c) => c.pagina_id) } })
      .select('nombre')
      .lean()
      .exec();
    const nombrePorId = new Map(paginas.map((p) => [String(p._id), p.nombre]));
    return configs.map((config) => ({
      ...config,
      nombre_pagina: nombrePorId.get(String(config.pagina_id)) ?? null,
    }));
  }

  @Put('configs/:paginaId')
  async actualizar(
    @Param('paginaId') paginaId: string,
    @Body() dto: ActualizarConfigDto,
  ): Promise<PortadaConfigDocument> {
    const pagina = await this.paginaModel.findById(paginaId).exec();
    if (!pagina) throw new NotFoundException('No existe la página');
    if (!this.templateRegistry.listar().some((t) => t.slug === dto.template_slug)) {
      throw new NotFoundException(`No existe el template "${dto.template_slug}"`);
    }
    return this.configModel
      .findOneAndUpdate(
        { pagina_id: new Types.ObjectId(paginaId) },
        { $set: { template_slug: dto.template_slug, activa: dto.activa } },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .exec();
  }

  @Get('indicadores')
  @Roles('admin', 'regular')
  @RequierePermiso('prensa')
  async obtenerIndicadores(): Promise<IndicadoresValores> {
    return this.indicadoresService.obtener();
  }

  // Dispara el job de indicadores a mano, sin esperar a INDICADORES_CRON_HORA.
  // Sirve para verificar que las fuentes responden después de un deploy y para
  // recuperar el día en que el cron falló. Devuelve los valores resultantes,
  // igual que el PATCH.
  @Post('indicadores/actualizar')
  async actualizarIndicadoresDesdeFuentes(): Promise<IndicadoresValores> {
    await this.indicadoresCron.correr();
    return this.indicadoresService.obtener();
  }

  @Patch('indicadores')
  async actualizarIndicadores(
    @Body() dto: ActualizarIndicadoresDto,
  ): Promise<IndicadoresValores> {
    return this.indicadoresService.actualizar(dto);
  }
}
