import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { QueryFilter, Model, Types } from 'mongoose';
import { Pagina, PaginaDocument } from '../paginas/pagina.schema';
import {
  Destino,
  DestinoDocument,
  DestinoEstado,
} from '../publicaciones/destino.schema';
import {
  RenderJob,
  RenderJobDocument,
  RenderJobEstado,
} from '../trabajos/render-job.schema';
import { Trabajo, TrabajoDocument } from '../trabajos/trabajo.schema';
import { JwtPayload } from '../auth/jwt.strategy';

export interface ActividadDashboard {
  trabajos_7d: number;
  trabajos_en_curso: number;
  renders_por_estado: Record<RenderJobEstado, number>;
  tasa_exito_7d: number | null;
  serie_diaria: { fecha: string; trabajos: number }[];
  usuarios_activos_7d?: number;
}

export interface RendimientoDashboard {
  tiempo_cola_promedio_ms: number | null;
  tiempo_render_promedio_ms: number | null;
  renders_en_cola_ahora: number;
  renders_activos_ahora: number;
}

export interface PublicacionesDashboard {
  publicaciones_7d: number;
  publicaciones_por_estado: Record<DestinoEstado, number>;
  tasa_exito_7d: number | null;
}

export interface SeccionDashboard {
  actividad: ActividadDashboard;
  rendimiento: RendimientoDashboard;
  publicaciones: PublicacionesDashboard;
}

export interface DashboardResponse {
  personal: SeccionDashboard;
  global?: SeccionDashboard & { paginas: SaludPaginas };
}

export interface SaludPaginas {
  total_paginas: number;
  por_formatos_completos: Record<string, number>;
  paginas_incompletas: {
    id: string;
    nombre: string;
    formatos_completos: number;
  }[];
}

@Injectable()
export class DashboardService {
  private readonly VENTANA_DIAS = 7;
  private readonly ESTADOS: RenderJobEstado[] = [
    'pendiente',
    'renderizando',
    'listo',
    'error',
    'aceptado',
    'descartado',
    'guardado',
  ];
  private readonly ESTADOS_DESTINO: DestinoEstado[] = [
    'borrador',
    'programado',
    'pendiente',
    'publicando',
    'publicado',
    'error',
  ];

  constructor(
    @InjectModel(Pagina.name)
    private readonly paginaModel: Model<PaginaDocument>,
    @InjectModel(Trabajo.name)
    private readonly trabajoModel: Model<TrabajoDocument>,
    @InjectModel(RenderJob.name)
    private readonly renderJobModel: Model<RenderJobDocument>,
    @InjectModel(Destino.name)
    private readonly destinoModel: Model<DestinoDocument>,
  ) {}

  async getActividad(usuarioId?: Types.ObjectId): Promise<ActividadDashboard> {
    const desde = this.ventanaDesde();
    const filtroTrabajo: QueryFilter<TrabajoDocument> = usuarioId
      ? { usuario_id: usuarioId, createdAt: { $gte: desde } }
      : { createdAt: { $gte: desde } };

    const trabajosVentana = (await this.trabajoModel
      .find(filtroTrabajo)
      .select('_id createdAt usuario_id')
      .exec()) as unknown as (TrabajoDocument & { createdAt: Date })[];
    const trabajoIdsVentana = trabajosVentana.map((t) => t._id);

    const filtroEnCurso: QueryFilter<TrabajoDocument> = usuarioId
      ? { usuario_id: usuarioId, estado_general: 'procesando' }
      : { estado_general: 'procesando' };
    const trabajosEnCurso = await this.trabajoModel
      .countDocuments(filtroEnCurso)
      .exec();

    const rendersPorEstado =
      await this.contarRendersPorEstado(trabajoIdsVentana);
    const tasaExito = this.calcularTasaExito(rendersPorEstado);
    const serieDiaria = this.armarSerieDiaria(trabajosVentana, desde);

    const actividad: ActividadDashboard = {
      trabajos_7d: trabajosVentana.length,
      trabajos_en_curso: trabajosEnCurso,
      renders_por_estado: rendersPorEstado,
      tasa_exito_7d: tasaExito,
      serie_diaria: serieDiaria,
    };

    if (!usuarioId) {
      const usuariosUnicos = new Set(
        trabajosVentana.map((t) => t.usuario_id.toString()),
      );
      actividad.usuarios_activos_7d = usuariosUnicos.size;
    }

    return actividad;
  }

  async getRendimiento(
    usuarioId?: Types.ObjectId,
  ): Promise<RendimientoDashboard> {
    const desde = this.ventanaDesde();
    const filtroVentana: QueryFilter<TrabajoDocument> = usuarioId
      ? { usuario_id: usuarioId, createdAt: { $gte: desde } }
      : { createdAt: { $gte: desde } };
    const trabajosVentana = await this.trabajoModel
      .find(filtroVentana)
      .select('_id')
      .exec();
    const trabajoIdsVentana = trabajosVentana.map((t) => t._id);

    const tiempos = await this.calcularTiemposPromedio(trabajoIdsVentana);

    let matchAhora: QueryFilter<RenderJobDocument> = {};
    if (usuarioId) {
      const trabajosTodos = await this.trabajoModel
        .find({ usuario_id: usuarioId })
        .select('_id')
        .exec();
      matchAhora = {
        trabajo_id: { $in: trabajosTodos.map((t) => t._id) },
      };
    }

    const [rendersEnColaAhora, rendersActivosAhora] = await Promise.all([
      this.renderJobModel
        .countDocuments({ ...matchAhora, estado: 'pendiente' })
        .exec(),
      this.renderJobModel
        .countDocuments({ ...matchAhora, estado: 'renderizando' })
        .exec(),
    ]);

    return {
      tiempo_cola_promedio_ms: tiempos.cola,
      tiempo_render_promedio_ms: tiempos.render,
      renders_en_cola_ahora: rendersEnColaAhora,
      renders_activos_ahora: rendersActivosAhora,
    };
  }

  async getPublicaciones(
    usuarioId?: Types.ObjectId,
  ): Promise<PublicacionesDashboard> {
    const desde = this.ventanaDesde();
    const filtroTrabajo: QueryFilter<TrabajoDocument> = usuarioId
      ? { usuario_id: usuarioId, createdAt: { $gte: desde } }
      : { createdAt: { $gte: desde } };

    const trabajosVentana = await this.trabajoModel
      .find(filtroTrabajo)
      .select('_id')
      .exec();
    const trabajoIdsVentana = trabajosVentana.map((t) => t._id);

    const renders =
      trabajoIdsVentana.length === 0
        ? []
        : await this.renderJobModel
            .find({ trabajo_id: { $in: trabajoIdsVentana } })
            .select('_id')
            .exec();
    const renderIds = renders.map((r) => r._id);

    const porEstado = await this.contarDestinosPorEstado(renderIds);
    const total = this.ESTADOS_DESTINO.reduce(
      (acc, estado) => acc + porEstado[estado],
      0,
    );

    return {
      publicaciones_7d: total,
      publicaciones_por_estado: porEstado,
      tasa_exito_7d: this.calcularTasaExitoPublicaciones(porEstado),
    };
  }

  private async contarDestinosPorEstado(
    renderIds: Types.ObjectId[],
  ): Promise<Record<DestinoEstado, number>> {
    const base = this.ESTADOS_DESTINO.reduce(
      (acc, estado) => ({ ...acc, [estado]: 0 }),
      {} as Record<DestinoEstado, number>,
    );
    if (renderIds.length === 0) {
      return base;
    }

    const grupos = await this.destinoModel.aggregate<{
      _id: DestinoEstado;
      count: number;
    }>([
      { $match: { render_id: { $in: renderIds } } },
      { $group: { _id: '$estado', count: { $sum: 1 } } },
    ]);

    for (const grupo of grupos) {
      base[grupo._id] = grupo.count;
    }
    return base;
  }

  private calcularTasaExitoPublicaciones(
    porEstado: Record<DestinoEstado, number>,
  ): number | null {
    const terminados = porEstado.publicado + porEstado.error;
    if (terminados === 0) {
      return null;
    }
    return Math.round((porEstado.publicado / terminados) * 1000) / 10;
  }

  private ventanaDesde(): Date {
    const ahora = new Date();
    const inicioHoy = new Date(
      Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate()),
    );
    inicioHoy.setUTCDate(inicioHoy.getUTCDate() - (this.VENTANA_DIAS - 1));
    return inicioHoy;
  }

  private formatearFecha(fecha: Date): string {
    return fecha.toISOString().slice(0, 10);
  }

  private armarSerieDiaria(
    trabajos: { createdAt: Date }[],
    desde: Date,
  ): { fecha: string; trabajos: number }[] {
    const conteoPorDia = new Map<string, number>();
    for (const trabajo of trabajos) {
      const fecha = this.formatearFecha(trabajo.createdAt);
      conteoPorDia.set(fecha, (conteoPorDia.get(fecha) ?? 0) + 1);
    }

    const serie: { fecha: string; trabajos: number }[] = [];
    for (let i = 0; i < this.VENTANA_DIAS; i++) {
      const dia = new Date(desde);
      dia.setUTCDate(dia.getUTCDate() + i);
      const fecha = this.formatearFecha(dia);
      serie.push({ fecha, trabajos: conteoPorDia.get(fecha) ?? 0 });
    }
    return serie;
  }

  private async calcularTiemposPromedio(
    trabajoIds: Types.ObjectId[],
  ): Promise<{ cola: number | null; render: number | null }> {
    if (trabajoIds.length === 0) {
      return { cola: null, render: null };
    }

    const resultado = await this.renderJobModel.aggregate<{
      tiempoColaPromedio: number;
      tiempoRenderPromedio: number;
    }>([
      {
        // Solo 'listo'/'error': una vez que el usuario decide sobre el
        // render (aceptado/descartado/guardado), updatedAt pasa a reflejar
        // esa decisión, no el fin del render — incluirlos corrompería el
        // promedio de tiempo de render.
        $match: {
          trabajo_id: { $in: trabajoIds },
          estado: { $in: ['listo', 'error'] },
          render_started_at: { $exists: true },
        },
      },
      {
        $group: {
          _id: null,
          tiempoColaPromedio: {
            $avg: { $subtract: ['$render_started_at', '$createdAt'] },
          },
          tiempoRenderPromedio: {
            $avg: { $subtract: ['$updatedAt', '$render_started_at'] },
          },
        },
      },
    ]);

    if (resultado.length === 0) {
      return { cola: null, render: null };
    }
    return {
      cola: Math.round(resultado[0].tiempoColaPromedio),
      render: Math.round(resultado[0].tiempoRenderPromedio),
    };
  }

  private async contarRendersPorEstado(
    trabajoIds: Types.ObjectId[],
  ): Promise<Record<RenderJobEstado, number>> {
    const base = this.ESTADOS.reduce(
      (acc, estado) => ({ ...acc, [estado]: 0 }),
      {} as Record<RenderJobEstado, number>,
    );
    if (trabajoIds.length === 0) {
      return base;
    }

    const grupos = await this.renderJobModel.aggregate<{
      _id: RenderJobEstado;
      count: number;
    }>([
      { $match: { trabajo_id: { $in: trabajoIds } } },
      { $group: { _id: '$estado', count: { $sum: 1 } } },
    ]);

    for (const grupo of grupos) {
      base[grupo._id] = grupo.count;
    }
    return base;
  }

  private calcularTasaExito(
    porEstado: Record<RenderJobEstado, number>,
  ): number | null {
    const exitosos = porEstado.listo + porEstado.aceptado + porEstado.guardado;
    const terminados = exitosos + porEstado.error;
    if (terminados === 0) {
      return null;
    }
    return Math.round((exitosos / terminados) * 1000) / 10;
  }

  async getSaludPaginas(): Promise<SaludPaginas> {
    const paginas = await this.paginaModel
      .find()
      .select('nombre overlay_formats')
      .exec();

    const porFormatosCompletos: Record<string, number> = {
      '0': 0,
      '1': 0,
      '2': 0,
      '3': 0,
    };
    const paginasIncompletas: SaludPaginas['paginas_incompletas'] = [];

    for (const pagina of paginas) {
      const cantidad = pagina.overlay_formats.length;
      const clave = String(cantidad);
      porFormatosCompletos[clave] = (porFormatosCompletos[clave] ?? 0) + 1;
      if (cantidad < 3) {
        paginasIncompletas.push({
          id: pagina.id,
          nombre: pagina.nombre,
          formatos_completos: cantidad,
        });
      }
    }

    return {
      total_paginas: paginas.length,
      por_formatos_completos: porFormatosCompletos,
      paginas_incompletas: paginasIncompletas,
    };
  }

  async getDashboard(usuario: JwtPayload): Promise<DashboardResponse> {
    const usuarioId = new Types.ObjectId(usuario.sub);
    const [actividad, rendimiento, publicaciones] = await Promise.all([
      this.getActividad(usuarioId),
      this.getRendimiento(usuarioId),
      this.getPublicaciones(usuarioId),
    ]);
    const personal: SeccionDashboard = {
      actividad,
      rendimiento,
      publicaciones,
    };

    if (usuario.rol !== 'admin') {
      return { personal };
    }

    const [actividadGlobal, rendimientoGlobal, publicacionesGlobal, paginas] =
      await Promise.all([
        this.getActividad(undefined),
        this.getRendimiento(undefined),
        this.getPublicaciones(undefined),
        this.getSaludPaginas(),
      ]);

    return {
      personal,
      global: {
        actividad: actividadGlobal,
        rendimiento: rendimientoGlobal,
        publicaciones: publicacionesGlobal,
        paginas,
      },
    };
  }
}
