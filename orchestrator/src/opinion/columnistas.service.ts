import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Columnista, ColumnistaDocument } from './columnista.schema';
import { ColumnistaSitio, ColumnistaSitioDocument } from './columnista-sitio.schema';
import { slugColumnista } from './columnista-identidad';

export interface CrearColumnistaDatos {
  nombre: string;
  cargo?: string;
  bio?: string;
  fotoPath?: string;
}

export type ActualizarColumnistaCambios = Partial<CrearColumnistaDatos>;

@Injectable()
export class ColumnistasService {
  constructor(
    @InjectModel(Columnista.name)
    private readonly columnistaModel: Model<ColumnistaDocument>,
    @InjectModel(ColumnistaSitio.name)
    private readonly columnistaSitioModel: Model<ColumnistaSitioDocument>,
  ) {}

  async crear(datos: CrearColumnistaDatos): Promise<ColumnistaDocument> {
    const slug = slugColumnista(datos.nombre);
    await this.verificarSlugLibre(slug);

    return this.columnistaModel.create({
      nombre: datos.nombre,
      slug,
      cargo: datos.cargo,
      bio: datos.bio,
      foto_path: datos.fotoPath,
      activo: true,
    });
  }

  async listar(): Promise<ColumnistaDocument[]> {
    return this.columnistaModel.find().sort({ nombre: 1 }).exec();
  }

  async obtener(id: string): Promise<ColumnistaDocument> {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException(`Columnista ${id} no encontrado`);
    }
    const columnista = await this.columnistaModel.findById(id).exec();
    if (!columnista) {
      throw new NotFoundException(`Columnista ${id} no encontrado`);
    }
    return columnista;
  }

  async actualizar(
    id: string,
    cambios: ActualizarColumnistaCambios,
  ): Promise<ColumnistaDocument> {
    const columnista = await this.obtener(id);

    if (cambios.nombre !== undefined && cambios.nombre !== columnista.nombre) {
      const slug = slugColumnista(cambios.nombre);
      if (slug !== columnista.slug) {
        await this.verificarSlugLibre(slug, columnista._id as Types.ObjectId);
        columnista.slug = slug;
      }
      columnista.nombre = cambios.nombre;
    }
    if (cambios.cargo !== undefined) columnista.cargo = cambios.cargo;
    if (cambios.bio !== undefined) columnista.bio = cambios.bio;
    if (cambios.fotoPath !== undefined) columnista.foto_path = cambios.fotoPath;

    await columnista.save();

    // Todo lo editable acá viaja a WordPress. Borrar los mapeos deja a cada
    // sitio sin `hash_sincronizado`, así que la próxima publicación de este
    // columnista en ese medio re-sincroniza el término y la foto.
    const tocoWordpress =
      cambios.nombre !== undefined ||
      cambios.cargo !== undefined ||
      cambios.bio !== undefined ||
      cambios.fotoPath !== undefined;
    if (tocoWordpress) {
      await this.columnistaSitioModel
        .deleteMany({ columnista_id: columnista._id })
        .exec();
    }

    return columnista;
  }

  // Baja LÓGICA. Borrar el término en los 22 sitios dejaría cada artículo ya
  // publicado sin firma: el helper del tema corta temprano y la tarjeta sale
  // anónima, que es lo que esta sección no debe producir.
  async desactivar(id: string): Promise<ColumnistaDocument> {
    const columnista = await this.obtener(id);
    columnista.activo = false;
    await columnista.save();
    return columnista;
  }

  private async verificarSlugLibre(slug: string, exceptoId?: Types.ObjectId): Promise<void> {
    const existente = await this.columnistaModel.findOne({ slug }).exec();
    if (existente && (!exceptoId || !existente._id.equals(exceptoId))) {
      throw new ConflictException(
        `Ya existe un columnista con el identificador "${slug}"`,
      );
    }
  }
}
