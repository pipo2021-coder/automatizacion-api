import { Resvg } from '@resvg/resvg-js';
import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import * as opentype from 'opentype.js';
import { CapaGrafica } from './capa.types';
import { construirPlanchaSvg, PiezaEnMemoria } from './plancha-svg';

// Un asset de la línea gráfica que no se puede leer (no existe, permisos,
// SVG corrupto) es un problema de CONFIGURACIÓN de la página, no una falla
// del render: tiene que llegar al usuario como un 400 con el nombre del
// archivo, no como un 500 anónimo. Antes lo garantizaba el try/catch que
// envolvía las 3 llamadas a rasterizeSvgToPng en render.service.ts; al
// borrarse el camino legacy se fue con él, y estas lecturas quedaron
// tirando el ENOENT crudo. No es hipotético: un ENOENT por diferencia de
// mayúsculas en la carpeta de assets sobre el NFS ya pasó en producción
// (ver Automatizacion/CLAUDE.md). Se marca con un tipo propio para que
// render.service pueda distinguirlo de un bug de verdad, en vez de
// convertir en 400 cualquier cosa que falle acá.
export class PiezaIlegibleError extends Error {
  constructor(
    readonly archivo: string,
    readonly causa: Error,
  ) {
    super(
      `No se pudo leer el archivo "${archivo}" de la línea gráfica: ${causa.message}`,
    );
    this.name = 'PiezaIlegibleError';
  }
}

async function leerPieza(archivo: string): Promise<Buffer> {
  try {
    return await readFile(archivo);
  } catch (error) {
    throw new PiezaIlegibleError(archivo, error as Error);
  }
}

export interface ObtenerPlanchaOptions {
  capas: CapaGrafica[];
  canonicalWidth: number;
  canonicalHeight: number;
  canvasWidth: number;
  cacheDir: string;
}

// La clave incluye el hash del CONTENIDO de cada pieza, no su ruta ni su
// mtime: re-subir un logo — o una fuente — con el mismo nombre tiene que
// invalidar el caché. "Pieza" acá cubre tanto los archivos de imagen/SVG de
// las capas `imagen` como los .ttf de las capas `texto_fijo`: los dos se
// suben por el mismo módulo de administración de línea gráfica, y una fuente
// re-subida bajo la misma ruta es un caso real, no hipotético. Y el ancho
// del lienzo, porque el lienzo real depende de la resolución del archivo de
// entrada (ver resolveRenderCanvas).
//
// `canonicalHeight` y `canonicalWidth` van en la clave aunque no aparezcan
// en el nombre de ninguna capa: construirPlanchaSvg los escribe en el
// `width`/`height`/`viewBox` de la plancha, y resvg ajusta por ANCHO
// (`fitTo: { mode: 'width' }`), así que el alto del PNG resultante es
// `canvasWidth · canonicalHeight / canonicalWidth`. Sin ellos, dos planchas
// con las MISMAS capas, las mismas piezas y el mismo `canvasWidth` pero
// distinto lienzo canónico colisionan en la misma entrada y la segunda
// recibe, en silencio, el PNG de la primera. Hoy no se alcanza con los datos
// migrados (toda capa gráfica migrada es de lienzo completo, así que su `w`/
// `h` ya codifican el lienzo canónico dentro del JSON de capas), pero se
// alcanza en cuanto una plancha contenga solo capas que no tocan los bordes
// —una firma en una esquina, una placa chica—, que es exactamente lo que
// produce el `copiar-desde` de la fase 2 entre buckets que comparten
// `canonical_width` (`vertical` 1080×1920 y `vertical_foto` 1080×1350) o,
// para el ancho, entre buckets que comparten alto pero no ancho.
export function hashPlancha(
  capas: CapaGrafica[],
  canvasWidth: number,
  canonicalWidth: number,
  canonicalHeight: number,
  hashesDePiezas: string[],
): string {
  // `animacion` NO entra en la clave: la plancha se rasteriza con la capa en
  // su posicion FINAL y el movimiento lo hace el overlay, asi que dos
  // retardos distintos producen el mismo PNG. Incluirla generaria una entrada
  // de cache por cada ajuste de tiempo — sobre un cache que no tiene politica
  // de retencion y vive en la NAS.
  const sinAnimacion = capas.map(({ animacion: _ignorada, ...resto }) => resto);

  return createHash('sha256')
    .update(JSON.stringify(sinAnimacion))
    .update(String(canvasWidth))
    .update(String(canonicalWidth))
    .update(String(canonicalHeight))
    .update(hashesDePiezas.join('|'))
    .digest('hex')
    .slice(0, 32);
}

async function existe(ruta: string): Promise<boolean> {
  try {
    await access(ruta);
    return true;
  } catch {
    return false;
  }
}

// Ruling B: resvg matchea fuentes por NOMBRE DE FAMILIA (la name table del
// propio .ttf), nunca por ruta de archivo — emitir la ruta como font-family
// deja el texto con la fuente por defecto del contenedor, en silencio (ver
// plancha-svg.ts::construirTextoFijo). Acá se resuelve, una vez por ruta
// única presente en la plancha, el Map<ruta, familia> que construirPlanchaSvg
// necesita para armar cada <text>.
//
// Ruling C: el nombre de familia NO identifica la variante — verificado
// contra los assets reales de este repo, DejaVuSans-Bold.ttf reporta la
// MISMA familia ("DejaVu Sans") que reportaría su Regular. Si dos rutas de
// fuente DISTINTAS de la misma plancha resuelven al mismo nombre, el
// font-family que se emitiría es ambiguo y resvg elegiría una de las dos por
// su cuenta, en silencio. Se rechaza acá, antes de construir el SVG, en vez
// de dejar pasar un render con la variante equivocada.
function resolverFamilias(capas: CapaGrafica[]): Map<string, string> {
  const rutas = new Set<string>();
  for (const capa of capas) {
    if (capa.tipo === 'texto_fijo') {
      rutas.add(capa.fuente);
    }
  }

  const familias = new Map<string, string>();
  const rutaPorFamilia = new Map<string, string>();

  for (const ruta of rutas) {
    let familia: string;
    try {
      familia = opentype.loadSync(ruta).names.fontFamily.en;
    } catch (error) {
      // Mismo criterio que leerPieza: un .ttf ausente o corrupto es
      // configuración de la página, no un bug del render.
      throw new PiezaIlegibleError(ruta, error as Error);
    }
    const rutaPrevia = rutaPorFamilia.get(familia);
    if (rutaPrevia !== undefined) {
      throw new Error(
        `Las fuentes "${rutaPrevia}" y "${ruta}" resuelven al mismo nombre de familia ("${familia}") dentro de la misma plancha — font-family quedaría ambiguo y resvg elegiría una de las dos variantes en silencio.`,
      );
    }
    rutaPorFamilia.set(familia, ruta);
    familias.set(ruta, familia);
  }

  return familias;
}

export async function obtenerPlanchaPng(
  opts: ObtenerPlanchaOptions,
): Promise<string> {
  const piezas = new Map<string, PiezaEnMemoria>();
  const hashes: string[] = [];
  const fuentesHasheadas = new Set<string>();

  for (const capa of opts.capas) {
    if (capa.tipo === 'imagen') {
      if (piezas.has(capa.archivo)) continue;
      const contenido = await leerPieza(capa.archivo);
      piezas.set(capa.archivo, {
        contenido,
        extension: extname(capa.archivo),
      });
      hashes.push(createHash('sha256').update(contenido).digest('hex'));
    } else if (capa.tipo === 'texto_fijo') {
      // Misma razón que arriba de los archivos de imagen: la fuente es una
      // pieza subida por el usuario, y su contenido — no solo su ruta —
      // tiene que entrar a la clave para que re-subirla la invalide.
      if (fuentesHasheadas.has(capa.fuente)) continue;
      fuentesHasheadas.add(capa.fuente);
      const contenido = await leerPieza(capa.fuente);
      hashes.push(createHash('sha256').update(contenido).digest('hex'));
    }
  }

  const hash = hashPlancha(
    opts.capas,
    opts.canvasWidth,
    opts.canonicalWidth,
    opts.canonicalHeight,
    hashes,
  );
  const destino = join(opts.cacheDir, `${hash}.png`);
  if (await existe(destino)) {
    return destino;
  }

  const familias = resolverFamilias(opts.capas);

  const { svg, fuentes } = construirPlanchaSvg({
    capas: opts.capas,
    canonicalWidth: opts.canonicalWidth,
    canonicalHeight: opts.canonicalHeight,
    piezas,
    familias,
  });

  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: opts.canvasWidth },
    // Sin esto, una capa de texto fijo sale con la fuente por defecto del
    // sistema — o con nada, dentro del contenedor de producción.
    font:
      fuentes.length > 0
        ? { fontFiles: fuentes, loadSystemFonts: false }
        : undefined,
  });
  const png = resvg.render().asPng();

  await mkdir(opts.cacheDir, { recursive: true });
  // Escritura atómica: dos renders concurrentes pueden estar generando la
  // MISMA plancha, y un PNG a medio escribir leído por el otro proceso es un
  // render roto e irreproducible — la misma clase de carrera que obligó a
  // meter randomUUID en el runId de render.service.ts.
  const temporal = join(opts.cacheDir, `.${hash}.${randomUUID()}.tmp`);
  await writeFile(temporal, png);
  await rename(temporal, destino);

  return destino;
}
