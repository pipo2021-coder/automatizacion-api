import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  mkdir,
  readdir,
  readFile,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { isValidObjectId } from 'mongoose';
import { readSvgDimensions, SvgDimensions } from './svg-dimensions';
import { PaginasService } from './paginas.service';

export interface Pieza {
  id: string;
  archivo: string;
  nombre_original: string;
  ancho?: number;
  alto?: number;
  bytes: number;
}

// El sidecar por pieza (spec §6.1, ruling confirmado): el nombre original
// es una etiqueta para el editor, no un dato de negocio — el filesystem ya
// es la fuente de verdad de las piezas, y una colección de Mongo acá
// significaría mantener sincronizadas dos cosas para guardar un string.
interface SidecarPieza {
  nombre_original: string;
}

// Únicas extensiones que este módulo acepta. Cualquier otra es un 400
// explícito que nombra la extensión rechazada — nunca un descarte
// silencioso (deuda ya documentada del Módulo C: un `fileFilter` que
// descarta callado hace parecer que se actualizó algo que en realidad se
// filtró). También sirve como filtro de LECTURA en `listar()` (ver ahí):
// es lo que evita que un `.DS_Store` o un `README` sin extensión salgan
// disfrazados de pieza.
const EXTENSIONES_ACEPTADAS = ['.svg', '.png', '.jpg', '.jpeg', '.webp'];

// randomUUID() de node:crypto — sin distinguir versión/variante, alcanza
// para rechazar cualquier cosa que no tenga la FORMA de un uuid (en
// particular, path traversal: "../../../fuera" no matchea).
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class PiezasService {
  constructor(private readonly paginasService: PaginasService) {}

  private get assetsRoot(): string {
    return process.env.ASSETS_DIR ?? './assets';
  }

  // Keyeado por id de página, no por nombre (spec §6.1) — los assets de
  // hoy viven en `assets/<Nombre de la Página>/`, atados al nombre exacto,
  // y esa atadura ya causó un ENOENT en producción por una diferencia de
  // mayúsculas contra la NAS (ver Automatizacion/CLAUDE.md). Keyear por id
  // elimina esa clase de bug entera y sobrevive a un rename de la página.
  private dirDePagina(paginaId: string): string {
    return join(this.assetsRoot, '_piezas', paginaId);
  }

  private sidecarPath(dir: string, id: string): string {
    return join(dir, `${id}.json`);
  }

  // `paginaId`/`piezaId` llegan crudos desde un parámetro de URL y se usan
  // para construir un path de filesystem (`dirDePagina`, `join(...,
  // piezaId)`) — sin validar, un id malformado ("../../../fuera") escapa
  // del assets root (path traversal real, verificado contra el servicio
  // compilado en la revisión de esta task). Las demás rutas del módulo
  // obtienen esta validación gratis porque siempre pasan por
  // `paginasService.findById` (Mongoose castea el id contra ObjectId antes
  // de tocar la base) — pero `subir`/`listar` a propósito NO llaman a
  // `findById` (ver el comentario de `dirDePagina` arriba: el punto entero
  // del diseño es no depender de la página para resolver la carpeta), así
  // que la validación tiene que ser explícita acá.
  private validarPaginaId(paginaId: string): void {
    if (!isValidObjectId(paginaId)) {
      throw new BadRequestException(`Id de página inválido: "${paginaId}".`);
    }
  }

  private validarPiezaId(piezaId: string): void {
    if (!UUID_PATTERN.test(piezaId)) {
      throw new BadRequestException(`Id de pieza inválido: "${piezaId}".`);
    }
  }

  async subir(
    paginaId: string,
    nombreOriginal: string,
    contenido: Buffer,
  ): Promise<Pieza> {
    this.validarPaginaId(paginaId);

    const ext = extname(nombreOriginal).toLowerCase();
    if (!EXTENSIONES_ACEPTADAS.includes(ext)) {
      throw new BadRequestException(
        `Extensión "${ext}" no soportada. Se acepta: ${EXTENSIONES_ACEPTADAS.join(', ')}.`,
      );
    }

    // Se valida el SVG ANTES de escribir nada a disco (mkdir incluido). Un
    // viewBox con valores negativos ("-10 -10 100 200", arte perfectamente
    // común) no matchea la regex de `readSvgDimensions` y tira un `Error`
    // plano — sin este try/catch esa excepción escapaba sin `getStatus`
    // (500 en vez del 400 que este punto de diseño exige) Y, como el
    // `writeFile` de la pieza ya había corrido, dejaba un archivo sin
    // sidecar a medio subir en disco, envenenando cualquier `listar()`
    // futuro de esa página (ver el try/catch de `leerPieza` más abajo, que
    // además protege contra una pieza que YA haya quedado en ese estado).
    let dims: SvgDimensions | undefined;
    if (ext === '.svg') {
      try {
        dims = readSvgDimensions(contenido.toString('utf-8'));
      } catch (error) {
        throw new BadRequestException(
          `El SVG no se pudo procesar: ${(error as Error).message}`,
        );
      }
    }

    const dir = this.dirDePagina(paginaId);
    await mkdir(dir, { recursive: true });

    // Nombre en disco por uuid, nunca por el nombre original — es lo que
    // hace posible que dos piezas con el mismo nombre de archivo (subidas
    // por dos admins distintos, o la misma persona subiendo dos versiones)
    // convivan sin pisarse.
    const id = randomUUID();
    const archivo = join(dir, `${id}${ext}`);
    await writeFile(archivo, contenido);

    const sidecar: SidecarPieza = { nombre_original: nombreOriginal };
    await writeFile(this.sidecarPath(dir, id), JSON.stringify(sidecar));

    return {
      id,
      archivo,
      nombre_original: nombreOriginal,
      ancho: dims?.width,
      alto: dims?.height,
      bytes: contenido.length,
    };
  }

  async listar(paginaId: string): Promise<Pieza[]> {
    this.validarPaginaId(paginaId);

    const dir = this.dirDePagina(paginaId);
    if (!existsSync(dir)) {
      return [];
    }

    const entradas = await readdir(dir);
    // Filtro por extensión ACEPTADA, no por "no es .json": filtrar solo
    // `.json` dejaba pasar cualquier otra cosa que un admin (o macOS)
    // dejara caer en la carpeta — un `.DS_Store` salía como pieza con
    // `id: ""` y un `README` sin extensión como `id: "READM"` (el
    // `lastIndexOf('.')` de `leerPieza` devuelve -1 y `slice(0, -1)` corta
    // el último carácter). Con este filtro esos dos casos ya no llegan a
    // `leerPieza`.
    const archivosDePieza = entradas.filter((nombre) =>
      EXTENSIONES_ACEPTADAS.includes(extname(nombre).toLowerCase()),
    );

    return Promise.all(
      archivosDePieza.map((nombreArchivo) => this.leerPieza(dir, nombreArchivo)),
    );
  }

  async borrar(paginaId: string, piezaId: string): Promise<void> {
    this.validarPaginaId(paginaId);
    this.validarPiezaId(piezaId);

    const dir = this.dirDePagina(paginaId);
    const archivo = await this.resolverArchivo(dir, piezaId);
    if (!archivo) {
      throw new NotFoundException(
        `No existe la pieza ${piezaId} en la página ${paginaId}.`,
      );
    }

    // 409 si alguna capa de CUALQUIER formato de esta página referencia el
    // archivo (spec §6.1): borrar una pieza en uso deja una pila que no
    // valida (validarCapas exige que `archivo` exista) y una página que no
    // puede renderizar. Se pregunta ANTES de tocar el disco. `resolve()` en
    // los dos lados de la comparación: `archivo` es siempre absoluto (sale
    // de `join(this.assetsRoot, ...)`), pero no hay garantía de que el
    // editor guarde la ruta de la capa en la misma forma exacta — resolver
    // ambos lados desacopla del formato de string que mande el cliente.
    const archivoResuelto = resolve(archivo);
    const pagina = await this.paginasService.findById(paginaId);
    const enUso = pagina.overlay_formats.some((formato) =>
      (formato.capas ?? []).some(
        (capa) =>
          capa.tipo === 'imagen' && resolve(capa.archivo) === archivoResuelto,
      ),
    );
    if (enUso) {
      throw new ConflictException(
        `La pieza ${piezaId} está en uso por una capa de esta página, no se puede borrar.`,
      );
    }

    await unlink(archivo);
    const sidecar = this.sidecarPath(dir, piezaId);
    if (existsSync(sidecar)) {
      await unlink(sidecar);
    }
  }

  private async resolverArchivo(
    dir: string,
    piezaId: string,
  ): Promise<string | undefined> {
    if (!existsSync(dir)) {
      return undefined;
    }
    const entradas = await readdir(dir);
    const nombreArchivo = entradas.find(
      (nombre) => !nombre.endsWith('.json') && nombre.startsWith(`${piezaId}.`),
    );
    return nombreArchivo ? join(dir, nombreArchivo) : undefined;
  }

  private async leerPieza(dir: string, nombreArchivo: string): Promise<Pieza> {
    // El id es el nombre de archivo sin su extensión — randomUUID() nunca
    // produce un punto, así que cortar en el último punto es seguro. Con
    // el filtro de `listar()` de arriba, `nombreArchivo` siempre tiene una
    // de las extensiones aceptadas, así que este `lastIndexOf` nunca
    // devuelve -1 acá.
    const id = nombreArchivo.slice(0, nombreArchivo.lastIndexOf('.'));
    const ext = extname(nombreArchivo).toLowerCase();
    const archivo = join(dir, nombreArchivo);

    const [info, contenidoSvg] = await Promise.all([
      stat(archivo),
      ext === '.svg' ? readFile(archivo, 'utf-8') : Promise.resolve(undefined),
    ]);

    let ancho: number | undefined;
    let alto: number | undefined;
    if (contenidoSvg !== undefined) {
      // Una pieza YA persistida con un viewBox que `readSvgDimensions` no
      // puede parsear (posible antes del fix de arriba en `subir()`, o
      // escrita por otra vía) no puede tumbar el listado ENTERO de la
      // página — degrada a "sin dimensiones conocidas" en vez de
      // propagar. Antes de este fix, un solo archivo así dejaba la
      // biblioteca de esa página inutilizable para siempre, incluso
      // después de subir piezas nuevas y válidas.
      try {
        const dims = readSvgDimensions(contenidoSvg);
        ancho = dims.width;
        alto = dims.height;
      } catch {
        // Sin dimensiones, la pieza se sigue listando igual.
      }
    }

    let nombreOriginal = nombreArchivo;
    const sidecarPath = this.sidecarPath(dir, id);
    if (existsSync(sidecarPath)) {
      // Mismo criterio que arriba: un sidecar corrupto o truncado no puede
      // tumbar el listado — degrada al nombre de archivo crudo (mismo
      // fallback que una pieza sin sidecar en absoluto).
      try {
        const raw = await readFile(sidecarPath, 'utf-8');
        nombreOriginal = (JSON.parse(raw) as SidecarPieza).nombre_original;
      } catch {
        // Sidecar ilegible: se conserva `nombreArchivo` como fallback.
      }
    }

    return {
      id,
      archivo,
      nombre_original: nombreOriginal,
      ancho,
      alto,
      bytes: info.size,
    };
  }
}
