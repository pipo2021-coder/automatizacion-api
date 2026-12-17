import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import * as opentype from 'opentype.js';
import {
  derivarMetadatos,
  MetadatosFuente,
  NombresFuente,
  Os2Fuente,
} from './fuentes-metadatos';
import { PaginasService } from './paginas.service';

export interface FuenteDisponible {
  ruta: string;
  // Solo las fuentes SUBIDAS lo tienen: es el uuid con el que se las puede
  // borrar. Las curadas de `_fuentes-google` y las propias de una página
  // (que llegan en su `.zip`) no se borran por API, y por eso no tienen id —
  // el front muestra el botón de borrar únicamente cuando este campo viene.
  id?: string;
  familia: string;
  // Estilo dentro de la familia ("Bold", "Black Italic", "Regular"). Con
  // `familia` arma el selector de dos niveles del editor; con `peso` lo
  // ordena de fino a grueso en vez de alfabéticamente.
  subfamilia: string;
  peso: number;
  italica: boolean;
  tamano_bytes: number;
}

// Se inyectan para poder probar el service sin tocar el disco real.
export interface FuentesDeps {
  listarBiblioteca(): string[];
  leerMetadatos(ruta: string): MetadatosFuente | undefined;
  tamanoDe(ruta: string): number | undefined;
}

export const FUENTES_DEPS = Symbol('FUENTES_DEPS');

const EXTENSIONES = new Set(['.ttf', '.otf']);

// Mismo criterio que PiezasService: alcanza con rechazar cualquier cosa que
// no tenga la FORMA de un uuid — en particular, un recorrido de directorios
// ("../../etc/passwd") no matchea y nunca llega a construir un path.
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Las fuentes compartidas viven acá; son las que puede elegir cualquier
// página además de la suya propia. Sin esto el selector del editor no
// ofrecería ninguna alternativa a la que la página ya tiene.
function assetsRoot(): string {
  return process.env.ASSETS_DIR ?? './assets';
}

function directorioCurado(): string {
  return join(assetsRoot(), '_fuentes-google');
}

// Las subidas por el editor van a su PROPIA carpeta, no a `_fuentes-google`:
// esa es una descarga curada que alguien puede querer re-sincronizar
// entera, y mezclarle archivos con nombre de uuid la vuelve irrepetible.
// Las dos se listan juntas — para el editor la biblioteca es una sola.
function directorioSubidas(): string {
  return join(assetsRoot(), '_fuentes-subidas');
}

// El id existe solo para las subidas, y es el nombre del archivo sin
// extensión (un uuid). Se deriva de la ruta en vez de guardarse aparte: el
// nombre en disco YA es el id, y un segundo lugar donde anotarlo es un
// segundo lugar que se puede desincronizar.
function idDeSubida(ruta: string): string | undefined {
  const dir = directorioSubidas();
  if (ruta !== join(dir, basename(ruta))) return undefined;
  const id = basename(ruta, extname(ruta));
  return UUID_PATTERN.test(id) ? id : undefined;
}

function listarDe(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => EXTENSIONES.has(extname(n).toLowerCase()))
    .map((n) => join(dir, n));
}

const depsReales: FuentesDeps = {
  listarBiblioteca() {
    return [...listarDe(directorioCurado()), ...listarDe(directorioSubidas())];
  },

  // Tolerante a propósito: un .ttf ilegible NO puede tumbar el listado
  // entero. Es la diferencia con `resolverFamilias` de plancha-cache.ts, que
  // sí lanza (`PiezaIlegibleError`) porque ahí un archivo ilegible impide
  // rasterizar. Acá solo perderíamos un nombre lindo en un selector.
  leerMetadatos(ruta) {
    try {
      const fuente = opentype.loadSync(ruta);
      return derivarMetadatos(
        fuente.names as NombresFuente,
        (fuente.tables as { os2?: Os2Fuente } | undefined)?.os2,
        basename(ruta),
      );
    } catch {
      return undefined;
    }
  },

  tamanoDe(ruta) {
    try {
      return statSync(ruta).size;
    } catch {
      return undefined;
    }
  },
};

@Injectable()
export class FuentesService {
  private readonly deps: FuentesDeps;

  constructor(
    private readonly paginasService: PaginasService,
    @Optional() @Inject(FUENTES_DEPS) deps?: FuentesDeps,
  ) {
    this.deps = deps ?? depsReales;
  }

  async listar(paginaId: string): Promise<FuenteDisponible[]> {
    const rutas = await this.rutasPermitidas(paginaId);

    return [...rutas].map((ruta) => {
      // Una fuente ilegible se sigue listando (ver `leerMetadatos`): pierde
      // el agrupado, no el lugar en el selector. Si la página la tiene
      // asignada, sacarla de la lista le haría perder la tipografía al
      // guardar cualquier otro cambio.
      const metadatos = this.deps.leerMetadatos(ruta);
      return {
        ruta,
        id: idDeSubida(ruta),
        familia: metadatos?.familia ?? basename(ruta),
        subfamilia: metadatos?.subfamilia ?? 'Regular',
        peso: metadatos?.peso ?? 400,
        italica: metadatos?.italica ?? false,
        tamano_bytes: this.deps.tamanoDe(ruta) ?? 0,
      };
    });
  }

  // Global, no por página: la biblioteca ya lo es, y una fuente subida sirve
  // para cualquier medio. Las fuentes PROPIAS de una página siguen llegando
  // por su `.zip` y no se tocan acá.
  async subir(nombreOriginal: string, contenido: Buffer): Promise<FuenteDisponible> {
    const ext = extname(nombreOriginal).toLowerCase();
    if (!EXTENSIONES.has(ext)) {
      throw new BadRequestException(
        `Extensión "${ext}" no soportada. Se acepta: ${[...EXTENSIONES].join(', ')}.`,
      );
    }

    // Se valida PARSEANDO, no por la extensión, y ANTES de escribir nada:
    // cualquiera puede renombrar un .zip a .ttf, y una fuente rota en la
    // biblioteca no se nota hasta que alguien la elige y el render falla.
    // El orden (validar y después escribir) es el mismo que hubo que
    // corregir en `PiezasService.subir`, donde escribir primero dejaba
    // archivos huérfanos que envenenaban el listado.
    let metadatos: MetadatosFuente;
    try {
      const fuente = opentype.parse(
        contenido.buffer.slice(
          contenido.byteOffset,
          contenido.byteOffset + contenido.byteLength,
        ),
      );
      metadatos = derivarMetadatos(
        fuente.names as NombresFuente,
        (fuente.tables as { os2?: Os2Fuente } | undefined)?.os2,
        nombreOriginal,
      );
    } catch (error) {
      throw new BadRequestException(
        `El archivo no es una fuente que se pueda leer: ${(error as Error).message}`,
      );
    }

    // Duplicado por CONTENIDO, no por nombre: una biblioteca de fuentes se
    // llena de la misma tipografía tres veces con tres nombres distintos.
    // Se compara contra la biblioteca entera (curadas incluidas) — subir de
    // nuevo una que ya vino en la descarga de Google también es un
    // duplicado. Medido en la biblioteca real: ArchivoBlack-black.ttf y
    // ArchivoBlack-med.ttf ya son byte-idénticos entre sí.
    const sha256 = createHash('sha256').update(contenido).digest('hex');
    const yaEsta = this.deps
      .listarBiblioteca()
      .find((ruta) => this.hashDe(ruta) === sha256);
    if (yaEsta) {
      // Con el nombre ORIGINAL, no el de disco: el de una fuente subida es un
      // uuid, y "ya está en la biblioteca como
      // 34a4b61b-072b-4e2f-8f88-96b1b30be0e2.ttf" no le dice nada a nadie.
      throw new ConflictException(
        `Esa fuente ya está en la biblioteca como "${this.nombreVisibleDe(yaEsta)}".`,
      );
    }

    const dir = directorioSubidas();
    await mkdir(dir, { recursive: true });

    // Nombre en disco por uuid, igual que las piezas: dos personas pueden
    // subir "Roboto.ttf" sin pisarse. El nombre original va al sidecar.
    const id = randomUUID();
    const ruta = join(dir, `${id}${ext}`);
    await writeFile(ruta, contenido);
    await writeFile(
      join(dir, `${id}.json`),
      JSON.stringify({ nombre_original: nombreOriginal, sha256 }),
    );

    return {
      ruta,
      id,
      familia: metadatos.familia,
      subfamilia: metadatos.subfamilia,
      peso: metadatos.peso,
      italica: metadatos.italica,
      tamano_bytes: contenido.length,
    };
  }

  async borrar(id: string): Promise<void> {
    if (!UUID_PATTERN.test(id)) {
      throw new BadRequestException(`Id de fuente inválido: "${id}".`);
    }

    const ruta = listarDe(directorioSubidas()).find(
      (r) => basename(r, extname(r)) === id,
    );
    if (!ruta) {
      // Incluye el caso de una fuente CURADA o propia de una página: no
      // tienen id, así que nunca matchean. El mensaje lo dice para que no
      // parezca que el borrado está roto.
      throw new NotFoundException(
        `No existe la fuente subida ${id}. Las fuentes curadas y las propias de una página no se borran por acá.`,
      );
    }

    // Mismo criterio, ya probado, que `DELETE /paginas/:id/piezas/:piezaId`:
    // se pregunta ANTES de tocar el disco. La diferencia es el alcance —
    // una pieza es de UNA página, una fuente es de toda la red, así que hay
    // que mirar las 49.
    const enUso: string[] = [];
    for (const pagina of await this.paginasService.findAllConCapas()) {
      const usa = (pagina.overlay_formats ?? []).some((formato) =>
        (formato.capas ?? []).some(
          (capa) => (capa as unknown as { fuente?: string }).fuente === ruta,
        ),
      );
      if (usa) enUso.push(pagina.nombre);
    }
    if (enUso.length > 0) {
      throw new ConflictException(
        `La fuente está en uso por ${enUso.length === 1 ? 'la página' : 'las páginas'}: ${enUso.join(', ')}. No se puede borrar.`,
      );
    }

    await unlink(ruta);
    const sidecar = join(directorioSubidas(), `${id}.json`);
    if (existsSync(sidecar)) await unlink(sidecar);
  }

  // El nombre con el que una persona reconoce la fuente: el original del
  // sidecar si la subió alguien, o el nombre de archivo si es una curada
  // (que ya es legible: "Poppins-bold.ttf"). Un sidecar ilegible degrada al
  // nombre de archivo en vez de romper la respuesta — mismo criterio que
  // `PiezasService.leerPieza`.
  private nombreVisibleDe(ruta: string): string {
    const id = idDeSubida(ruta);
    if (id === undefined) return basename(ruta);
    try {
      const sidecar = JSON.parse(
        readFileSync(join(directorioSubidas(), `${id}.json`), 'utf-8'),
      ) as { nombre_original?: string };
      return sidecar.nombre_original ?? basename(ruta);
    } catch {
      return basename(ruta);
    }
  }

  // Un archivo ilegible no puede tumbar una subida: cuenta como "no es este
  // duplicado" y sigue.
  private hashDe(ruta: string): string | undefined {
    try {
      return createHash('sha256').update(readFileSync(ruta)).digest('hex');
    } catch {
      return undefined;
    }
  }

  private async rutasPermitidas(paginaId: string): Promise<Set<string>> {
    const pagina = await this.paginasService.findById(paginaId);

    // Las propias van primero y NUNCA se filtran: si la página ya la usa,
    // tiene que poder mostrarse en el selector aunque esté fuera de la
    // biblioteca compartida. El front depende de esta garantía para no
    // perder la tipografía configurada al guardar cualquier otro cambio.
    const propias = (pagina.overlay_formats ?? [])
      .flatMap((formato) => formato.capas ?? [])
      .map((capa) => (capa as unknown as { fuente?: string }).fuente)
      .filter((ruta): ruta is string => typeof ruta === 'string' && ruta.length > 0);

    // macOS deja un `._Nombre.ttf` (resource fork de AppleDouble) al lado de
    // cada archivo que se copia a un volumen que no es HFS — el NFS de la NAS
    // lo es. Terminan en `.ttf` y entraban al listado: 4 KB que no son una
    // fuente, que opentype no puede leer (salen sin agrupar, al final del
    // selector) y que hacen fallar el render si alguien los elige. Se filtran
    // acá y no en `listarBiblioteca` para que un test con las deps mockeadas
    // pueda verificarlo. Las PROPIAS no pasan por este filtro, igual que no
    // pasan por ningún otro: si la página ya la tiene asignada, tiene que
    // poder mostrarse.
    const biblioteca = this.deps
      .listarBiblioteca()
      .filter((ruta) => !basename(ruta).startsWith('._'));

    return new Set([...propias, ...biblioteca]);
  }
}
