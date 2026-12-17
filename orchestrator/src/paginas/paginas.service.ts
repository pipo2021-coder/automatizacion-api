import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Pagina, PaginaDocument } from './pagina.schema';

// Campos sensibles de WordPress: nunca deben salir por los paths accesibles
// a un usuario 'regular' (listSeleccionables/listModoDirecto). wordpress_url
// no es sensible (es la URL pública del sitio) y sí se devuelve.
const CAMPOS_WORDPRESS_SENSIBLES =
  '-wordpress_usuario -wordpress_app_password_cifrado';

@Injectable()
export class PaginasService {
  constructor(
    @InjectModel(Pagina.name)
    private readonly paginaModel: Model<PaginaDocument>,
  ) {}

  async listSeleccionables(): Promise<PaginaDocument[]> {
    return this.paginaModel
      .find({ 'overlay_formats.0': { $exists: true } })
      .select(CAMPOS_WORDPRESS_SENSIBLES)
      .exec();
  }

  async listTodas(): Promise<PaginaDocument[]> {
    return this.paginaModel.find().sort({ nombre: 1 }).exec();
  }

  // Para el checklist de "Publicación directa": a diferencia de
  // listSeleccionables() (filtra por overlay_formats, que no aplica acá — no
  // hay línea gráfica en este flujo), no filtra nada — fb_page_id es
  // required en el schema, así que toda página ya tiene al menos una red
  // configurada. Misma query que listTodas(), pero accesible para
  // 'regular' (el controller no la admin-gatea) — por eso, a diferencia de
  // listTodas(), sí excluye los campos sensibles de WordPress.
  async listModoDirecto(): Promise<PaginaDocument[]> {
    return this.paginaModel
      .find()
      .select(CAMPOS_WORDPRESS_SENSIBLES)
      .sort({ nombre: 1 })
      .exec();
  }

  // Selector de páginas para crear una nota de prensa (Módulo C) — solo las
  // que ya tienen un sitio WordPress configurado, mismo criterio que
  // listSeleccionables() filtra por overlay_formats para renders. Accesible
  // por un usuario 'regular' (el controller no la admin-gatea), por eso
  // excluye los campos sensibles de WordPress igual que listSeleccionables()
  // y listModoDirecto().
  async listSeleccionablesWordpress(): Promise<PaginaDocument[]> {
    return this.paginaModel
      .find({ wordpress_url: { $exists: true, $ne: null } })
      .select(CAMPOS_WORDPRESS_SENSIBLES)
      .sort({ nombre: 1 })
      .exec();
  }
}
