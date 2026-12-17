import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Pagina, PaginaDocument } from './paginas.schema';

@Injectable()
export class PaginasService {
  constructor(
    @InjectModel(Pagina.name)
    private readonly paginaModel: Model<PaginaDocument>,
  ) {}

  async findById(id: string): Promise<PaginaDocument> {
    const pagina = await this.paginaModel.findById(id).exec();
    if (!pagina) {
      throw new NotFoundException(`Página ${id} no encontrada`);
    }
    return pagina;
  }

  // Todas las páginas, para las preguntas que cruzan la red entera — hoy
  // solo "¿alguna capa usa esta fuente?" antes de borrarla de la biblioteca
  // compartida (FuentesService.borrar). Proyectada al mínimo: son 49
  // documentos con ~7 formatos cada uno y no hace falta traer el resto.
  async findAllConCapas(): Promise<
    Pick<PaginaDocument, '_id' | 'nombre' | 'overlay_formats'>[]
  > {
    return this.paginaModel
      .find({}, { nombre: 1, overlay_formats: 1 })
      .lean<Pick<PaginaDocument, '_id' | 'nombre' | 'overlay_formats'>[]>()
      .exec();
  }

  async actualizarWordpress(
    id: string,
    datos: {
      wordpress_url?: string;
      wordpress_usuario?: string;
      wordpress_app_password_cifrado?: string;
    },
  ): Promise<PaginaDocument> {
    const pagina = await this.findById(id);
    if (datos.wordpress_url !== undefined) {
      pagina.wordpress_url = datos.wordpress_url;
    }
    if (datos.wordpress_usuario !== undefined) {
      pagina.wordpress_usuario = datos.wordpress_usuario;
    }
    if (datos.wordpress_app_password_cifrado !== undefined) {
      pagina.wordpress_app_password_cifrado = datos.wordpress_app_password_cifrado;
    }
    await pagina.save();
    return pagina;
  }
}
