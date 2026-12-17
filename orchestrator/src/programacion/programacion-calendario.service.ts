import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { JwtPayload } from '../auth/jwt.strategy';
import { Columna, ColumnaDocument } from '../opinion/columna.schema';
import { DestinoColumna, DestinoColumnaDocument } from '../opinion/destino-columna.schema';
import {
  DestinoWordpress,
  DestinoWordpressDocument,
} from '../notas-prensa/destino-wordpress.schema';
import { NotaPrensa, NotaPrensaDocument } from '../notas-prensa/nota-prensa.schema';
import { Pagina, PaginaDocument } from '../paginas/pagina.schema';
import { Destino, DestinoDocument } from '../publicaciones/destino.schema';
import { RenderJob, RenderJobDocument } from '../trabajos/render-job.schema';
import { Trabajo, TrabajoDocument } from '../trabajos/trabajo.schema';

const RANGO_MAXIMO_MS = 62 * 24 * 60 * 60_000;

export interface ItemProgramado {
  tipo: 'meta' | 'nota_prensa' | 'columna';
  destinoId: string;
  padreId: string;
  titulo: string;
  paginaId: string;
  paginaNombre: string;
  plataforma: 'facebook' | 'instagram' | 'wordpress';
  tipoPublicacion?: 'post' | 'reel';
  programadoPara: string;
  programacionId: string;
}

type ItemSinPagina = Omit<ItemProgramado, 'paginaNombre'>;

interface DestinoProgramadoLean {
  _id: Types.ObjectId;
  pagina_id: Types.ObjectId;
  programado_para: Date;
  programacion_id?: string;
}

@Injectable()
export class ProgramacionCalendarioService {
  constructor(
    @InjectModel(Destino.name) private readonly destinoModel: Model<DestinoDocument>,
    @InjectModel(RenderJob.name) private readonly renderJobModel: Model<RenderJobDocument>,
    @InjectModel(Trabajo.name) private readonly trabajoModel: Model<TrabajoDocument>,
    @InjectModel(DestinoWordpress.name)
    private readonly destinoWordpressModel: Model<DestinoWordpressDocument>,
    @InjectModel(NotaPrensa.name) private readonly notaPrensaModel: Model<NotaPrensaDocument>,
    @InjectModel(DestinoColumna.name)
    private readonly destinoColumnaModel: Model<DestinoColumnaDocument>,
    @InjectModel(Columna.name) private readonly columnaModel: Model<ColumnaDocument>,
    @InjectModel(Pagina.name) private readonly paginaModel: Model<PaginaDocument>,
  ) {}

  async listar(usuario: JwtPayload, desde: Date, hasta: Date): Promise<ItemProgramado[]> {
    if (hasta.getTime() < desde.getTime()) {
      throw new BadRequestException('"hasta" no puede ser anterior a "desde"');
    }
    if (hasta.getTime() - desde.getTime() > RANGO_MAXIMO_MS) {
      throw new BadRequestException('El rango del calendario no puede superar los 62 días');
    }

    const esAdmin = usuario.rol === 'admin';
    const permisos = usuario.permisos ?? [];
    const filtro = { estado: 'programado', programado_para: { $gte: desde, $lte: hasta } };

    const items: ItemSinPagina[] = [];
    if (esAdmin || permisos.includes('render')) {
      items.push(...(await this.itemsMeta(filtro, esAdmin ? undefined : usuario.sub)));
    }
    // Notas y columnas: permiso, no propiedad (mismo criterio que sus módulos).
    if (esAdmin || permisos.includes('prensa')) {
      items.push(...(await this.itemsNotas(filtro)), ...(await this.itemsColumnas(filtro)));
    }

    const nombres = await this.nombresDePaginas(items.map((i) => i.paginaId));
    return items
      .map((i) => ({ ...i, paginaNombre: nombres.get(i.paginaId) ?? '' }))
      .sort((a, b) => a.programadoPara.localeCompare(b.programadoPara));
  }

  private async itemsMeta(
    filtro: Record<string, unknown>,
    soloDelUsuario?: string,
  ): Promise<ItemSinPagina[]> {
    const destinos = await this.destinoModel
      .find(filtro)
      .lean<Array<DestinoProgramadoLean & Pick<Destino, 'render_id' | 'plataforma' | 'tipo_publicacion'>>>()
      .exec();
    if (destinos.length === 0) return [];

    const renders = await this.renderJobModel
      .find({ _id: { $in: destinos.map((d) => d.render_id) } })
      .select('trabajo_id')
      .lean<Array<{ _id: Types.ObjectId; trabajo_id: Types.ObjectId }>>()
      .exec();
    const trabajoPorRender = new Map(renders.map((r) => [r._id.toString(), r.trabajo_id.toString()]));
    const trabajos = await this.trabajoModel
      .find({ _id: { $in: renders.map((r) => r.trabajo_id) } })
      .select('usuario_id contexto')
      .lean<Array<{ _id: Types.ObjectId; usuario_id: Types.ObjectId; contexto: string }>>()
      .exec();
    const trabajosPorId = new Map(trabajos.map((t) => [t._id.toString(), t]));

    const items: ItemSinPagina[] = [];
    for (const d of destinos) {
      const trabajo = trabajosPorId.get(trabajoPorRender.get(d.render_id.toString()) ?? '');
      if (!trabajo) continue;
      if (soloDelUsuario && trabajo.usuario_id.toString() !== soloDelUsuario) continue;
      items.push({
        tipo: 'meta',
        destinoId: d._id.toString(),
        padreId: trabajo._id.toString(),
        titulo: trabajo.contexto,
        paginaId: d.pagina_id.toString(),
        plataforma: d.plataforma,
        tipoPublicacion: d.tipo_publicacion,
        programadoPara: d.programado_para.toISOString(),
        programacionId: d.programacion_id ?? '',
      });
    }
    return items;
  }

  private async itemsNotas(filtro: Record<string, unknown>): Promise<ItemSinPagina[]> {
    const destinos = await this.destinoWordpressModel
      .find(filtro)
      .lean<Array<DestinoProgramadoLean & { nota_id: Types.ObjectId }>>()
      .exec();
    if (destinos.length === 0) return [];
    const notas = await this.notaPrensaModel
      .find({ _id: { $in: destinos.map((d) => d.nota_id) } })
      .select('titulo')
      .lean<Array<{ _id: Types.ObjectId; titulo: string }>>()
      .exec();
    const titulos = new Map(notas.map((n) => [n._id.toString(), n.titulo]));
    return destinos.map((d) => ({
      tipo: 'nota_prensa' as const,
      destinoId: d._id.toString(),
      padreId: d.nota_id.toString(),
      titulo: titulos.get(d.nota_id.toString()) ?? '',
      paginaId: d.pagina_id.toString(),
      plataforma: 'wordpress' as const,
      programadoPara: d.programado_para.toISOString(),
      programacionId: d.programacion_id ?? '',
    }));
  }

  private async itemsColumnas(filtro: Record<string, unknown>): Promise<ItemSinPagina[]> {
    const destinos = await this.destinoColumnaModel
      .find(filtro)
      .lean<Array<DestinoProgramadoLean & { columna_id: Types.ObjectId }>>()
      .exec();
    if (destinos.length === 0) return [];
    const columnas = await this.columnaModel
      .find({ _id: { $in: destinos.map((d) => d.columna_id) } })
      .select('titulo')
      .lean<Array<{ _id: Types.ObjectId; titulo: string }>>()
      .exec();
    const titulos = new Map(columnas.map((c) => [c._id.toString(), c.titulo]));
    return destinos.map((d) => ({
      tipo: 'columna' as const,
      destinoId: d._id.toString(),
      padreId: d.columna_id.toString(),
      titulo: titulos.get(d.columna_id.toString()) ?? '',
      paginaId: d.pagina_id.toString(),
      plataforma: 'wordpress' as const,
      programadoPara: d.programado_para.toISOString(),
      programacionId: d.programacion_id ?? '',
    }));
  }

  private async nombresDePaginas(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const unicos = [...new Set(ids)].map((id) => new Types.ObjectId(id));
    const paginas = await this.paginaModel
      .find({ _id: { $in: unicos } })
      .select('nombre')
      .lean<Array<{ _id: Types.ObjectId; nombre: string }>>()
      .exec();
    return new Map(paginas.map((p) => [p._id.toString(), p.nombre]));
  }
}
