import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { WordpressSitio } from '../paginas/wordpress-credenciales.util';
import { WordpressClient } from '../wordpress-publish/wordpress-client';
import { ColumnistaDocument } from './columnista.schema';
import { ColumnistaSitio, ColumnistaSitioDocument } from './columnista-sitio.schema';
import { hashColumnista } from './columnista-identidad';

// Los slugs son idénticos en los 22 medios (ver el contrato): un solo cliente
// sirve para toda la red, lo único que cambia es la URL y las credenciales.
export const TAXONOMIA_COLUMNISTA = 'columnista';
export const POST_TYPE_OPINION = 'opinion';

export interface ColumnistaResueltoEnSitio {
  termId: number;
  mediaId?: number;
}

@Injectable()
export class ColumnistaSyncService {
  private readonly logger = new Logger(ColumnistaSyncService.name);

  constructor(
    @InjectModel(ColumnistaSitio.name)
    private readonly columnistaSitioModel: Model<ColumnistaSitioDocument>,
    private readonly wordpressClient: WordpressClient,
  ) {}

  // Perezosa a propósito: cada sitio se arregla solo la primera vez que se
  // publica ahí. No hay una operación de "sincronizar a 22 sitios" que pueda
  // quedar a medias y necesite su propia reconciliación.
  async resolverEnSitio(
    sitio: WordpressSitio,
    columnista: ColumnistaDocument,
    paginaId: Types.ObjectId,
  ): Promise<ColumnistaResueltoEnSitio> {
    const hashActual = hashColumnista({
      nombre: columnista.nombre,
      cargo: columnista.cargo,
      bio: columnista.bio,
      foto_path: columnista.foto_path,
    });

    const mapeo = await this.columnistaSitioModel
      .findOne({ columnista_id: columnista._id, pagina_id: paginaId })
      .exec();

    if (mapeo && mapeo.hash_sincronizado === hashActual) {
      return { termId: mapeo.term_id, mediaId: mapeo.media_id };
    }

    // Sin mapeo, el término igual puede existir en el sitio (creado a mano, o
    // mapeo borrado al editar el columnista). Buscarlo por slug evita depender
    // del rescate por `term_exists`, aunque ese también está cubierto.
    let termId = mapeo?.term_id;
    if (!termId) {
      const existente = await this.wordpressClient.buscarTerminoPorSlug(
        sitio,
        TAXONOMIA_COLUMNISTA,
        columnista.slug,
      );
      termId = existente?.id;
    }

    // La foto se sube UNA VEZ por sitio y se reusa como featured_media de
    // todas las columnas de ese autor en ese medio.
    let mediaId = mapeo?.media_id;
    if (columnista.foto_path && mediaId === undefined) {
      mediaId = await this.wordpressClient.subirMedia(sitio, columnista.foto_path);
    }

    // Las dos claves van SIEMPRE, nunca condicionales: una clave ausente en
    // el request deja intacto el valor viejo del lado de WordPress. Si se
    // borra la foto o el cargo de un columnista, su mapeo se borra (Task 4) y
    // la próxima publicación resuelve el término existente por slug sin
    // media_id/cargo — omitir la clave dejaría la foto/cargo vieja para
    // siempre en ese sitio. `columnista_foto: 0` es el mismo centinela que
    // devuelve WordPress para un término sin foto; `columnista_cargo: ''`
    // limpia el campo igual que ya hace `description`.
    const meta: Record<string, string | number> = {
      columnista_cargo: columnista.cargo ?? '',
      columnista_foto: mediaId ?? 0,
    };

    // La foto va PRIMERO y los dos meta viajan en la misma llamada: el
    // contrato muestra la asociación como un POST aparte, pero es el mismo
    // endpoint, así que sobra una llamada por sitio.
    const termino = await this.wordpressClient.crearOActualizarTermino(
      sitio,
      TAXONOMIA_COLUMNISTA,
      {
        name: columnista.nombre,
        slug: columnista.slug,
        description: columnista.bio ?? '',
        meta,
      },
      termId,
    );

    await this.columnistaSitioModel
      .updateOne(
        { columnista_id: columnista._id, pagina_id: paginaId },
        {
          columnista_id: columnista._id,
          pagina_id: paginaId,
          term_id: termino.id,
          media_id: mediaId,
          hash_sincronizado: hashActual,
        },
        { upsert: true },
      )
      .exec();

    this.logger.log(
      `Columnista "${columnista.slug}" sincronizado en ${sitio.url} (term ${termino.id})`,
    );

    return { termId: termino.id, mediaId };
  }
}
