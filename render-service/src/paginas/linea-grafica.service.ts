import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import AdmZip from 'adm-zip';
import { existsSync } from 'node:fs';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { sincronizarCapasDeFormatos } from './capas-desde-formato';
import { reescalarCapas } from './copiar-formato';
import { generateFontPreviewPng } from './font-preview';
import { classifyLineaGraficaEntry } from './linea-grafica-classifier';
import {
  computeSubtitleGeometry,
  computeTextGeometry,
} from './linea-grafica-geometry';
import { findLogoBottomPx } from './logo-geometry';
import { OverlayFormat, PaginaDocument } from './paginas.schema';
import { PaginasService } from './paginas.service';
import { readSvgDimensions } from './svg-dimensions';
import { AspectRatioBucket } from '../render/geometry';

export interface LineaGraficaResultado {
  paginaId: string;
  formatosHabilitados: AspectRatioBucket[];
  formatosIncompletos: AspectRatioBucket[];
  advertencias: string[];
  fontPath: string;
  fontPreviewBase64: string;
}

// Partial: este módulo (admin, upload de .zip) nunca produce un bucket
// ventana_* — classifyLineaGraficaEntry solo clasifica los 4 buckets
// físicos, y ALL_BUCKETS abajo está fijo a esos mismos 4.
const BUCKET_SUFFIX: Partial<Record<AspectRatioBucket, string>> = {
  vertical: '9x16',
  horizontal: '16x9',
  square: '1x1',
  vertical_foto: '4x5',
};

const ALL_BUCKETS: AspectRatioBucket[] = [
  'vertical',
  'horizontal',
  'square',
  'vertical_foto',
];

const DEFAULT_FONT_COLOR = 'white';

// Las 44 páginas sembradas en bloque (fuera de Radar Illimani) quedaron con
// estos placeholders literales en vez de un valor real — no son un color ni
// un path válidos, hay que tratarlos como "sin configurar" igual que un
// campo vacío, si no ffmpeg falla al no poder parsear el color.
const FONT_PATH_PLACEHOLDER = 'CAMBIAR_FONT_PATH';
const FONT_COLOR_PLACEHOLDER = 'CAMBIAR_FONT_COLOR';

function tieneFontPathValido(fontPath: string | undefined): boolean {
  return Boolean(fontPath) && fontPath !== FONT_PATH_PLACEHOLDER;
}

function tieneFontColorValido(fontColor: string | undefined): boolean {
  return Boolean(fontColor) && fontColor !== FONT_COLOR_PLACEHOLDER;
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export function sanitizePathSegment(value: string): string {
  return value.replace(/[/\\]/g, '-').replace(/\.\./g, '-').trim();
}

@Injectable()
export class LineaGraficaService {
  private readonly logger = new Logger(LineaGraficaService.name);

  constructor(private readonly paginasService: PaginasService) {}

  private get assetsRoot(): string {
    return process.env.ASSETS_DIR ?? './assets';
  }

  private get defaultFontPath(): string {
    return join(this.assetsRoot, 'default', 'DejaVuSans-Bold.ttf');
  }

  async aplicar(
    paginaId: string,
    zipBuffer: Buffer,
  ): Promise<LineaGraficaResultado> {
    const pagina = await this.paginasService.findById(paginaId);

    let zip: AdmZip;
    try {
      zip = new AdmZip(zipBuffer);
    } catch {
      throw new BadRequestException('El archivo subido no es un .zip válido.');
    }

    const advertencias: string[] = [];
    // Partial por el mismo motivo que BUCKET_SUFFIX arriba.
    const buckets: Partial<
      Record<
        AspectRatioBucket,
        { fondo?: Buffer; logo?: Buffer; credito?: Buffer }
      >
    > = { vertical: {}, horizontal: {}, square: {}, vertical_foto: {} };
    let fontBuffer: Buffer | undefined;
    let fontFileName: string | undefined;

    for (const entry of zip.getEntries()) {
      if (entry.isDirectory) continue;
      const fileName = basename(entry.entryName);
      if (fileName.startsWith('.') || entry.entryName.includes('__MACOSX')) {
        continue;
      }

      const clasificacion = classifyLineaGraficaEntry(fileName);
      if (!clasificacion) {
        advertencias.push(`No se pudo clasificar "${fileName}", se ignoró.`);
        continue;
      }

      if (clasificacion.kind === 'font') {
        fontBuffer = entry.getData();
        fontFileName = fileName;
        continue;
      }

      if (!clasificacion.bucket) {
        advertencias.push(
          `No se pudo determinar el formato (vertical/horizontal/cuadrado) de "${fileName}", se ignoró.`,
        );
        continue;
      }

      // Non-null: clasificacion.bucket siempre es uno de los 4 buckets
      // físicos (ver el comentario de Partial en BUCKET_SUFFIX arriba).
      buckets[clasificacion.bucket]![clasificacion.kind] = entry.getData();
    }

    const paginaDir = join(this.assetsRoot, sanitizePathSegment(pagina.nombre));
    await mkdir(paginaDir, { recursive: true });

    const overlayFormats = [...pagina.overlay_formats] as OverlayFormat[];
    const formatosHabilitados: AspectRatioBucket[] = [];
    const formatosIncompletos: AspectRatioBucket[] = [];
    // "Tocado" = este .zip trajo alguno de sus SVG, o el formato no existía
    // y nace acá. NO es lo mismo que "habilitado": un formato que ya estaba
    // completo y no vino en el .zip queda habilitado igual, y rearmarle la
    // pila sería reescribir capas que nadie pidió tocar (destructivo en
    // cuanto la fase 2 permita editarlas a mano). El único caso en que se
    // rearma un formato NO tocado es un cambio de fuente/color a nivel
    // página, más abajo.
    const formatosTocados: AspectRatioBucket[] = [];
    // Calculado una sola vez, antes del loop: el color final de la página no
    // cambia bucket a bucket, y la asignación real a pagina.font_color recién
    // ocurre más abajo (después del loop) — resolverlo acá evita depender de
    // ese orden de mutación para saber qué color usar en el subtítulo.
    const resolvedFontColor = tieneFontColorValido(pagina.font_color)
      ? pagina.font_color
      : DEFAULT_FONT_COLOR;

    for (const bucket of ALL_BUCKETS) {
      // Non-null: bucket viene de ALL_BUCKETS (4 valores fijos), que
      // coincide exactamente con las claves pobladas en buckets/BUCKET_SUFFIX.
      const archivos = buckets[bucket]!;
      const franjaPath = join(paginaDir, `fondo-${BUCKET_SUFFIX[bucket]!}.svg`);
      const logoPath = join(paginaDir, `logo-${BUCKET_SUFFIX[bucket]!}.svg`);
      const creditoPath = join(
        paginaDir,
        `credito-${BUCKET_SUFFIX[bucket]!}.svg`,
      );
      const existente = overlayFormats.find((f) => f.aspect_ratio === bucket);

      let franjaResuelta = existente?.franja_svg_path;
      let franjaBufferNuevo: Buffer | undefined;
      if (archivos.fondo) {
        await writeFile(franjaPath, archivos.fondo);
        franjaResuelta = franjaPath;
        franjaBufferNuevo = archivos.fondo;
      } else if (!franjaResuelta && (await fileExists(franjaPath))) {
        franjaResuelta = franjaPath;
      }

      let logoResuelta = existente?.logo_svg_path;
      if (archivos.logo) {
        await writeFile(logoPath, archivos.logo);
        logoResuelta = logoPath;
      } else if (!logoResuelta && (await fileExists(logoPath))) {
        logoResuelta = logoPath;
      }

      // Opcional: a diferencia de fondo/logo, un bucket sin crédito sigue
      // siendo válido — muchas páginas no lo usan (ver
      // Automatizacion/CLAUDE.md). Se preserva el valor existente si esta
      // subida no trajo uno nuevo.
      let creditoResuelta = existente?.credito_svg_path;
      if (archivos.credito) {
        await writeFile(creditoPath, archivos.credito);
        creditoResuelta = creditoPath;
      } else if (!creditoResuelta && (await fileExists(creditoPath))) {
        creditoResuelta = creditoPath;
      }

      if (
        !archivos.fondo &&
        !archivos.logo &&
        !archivos.credito &&
        !existente
      ) {
        continue;
      }

      if (!franjaResuelta || !logoResuelta) {
        formatosIncompletos.push(bucket);
        advertencias.push(
          `El formato ${bucket} quedó incompleto (falta ${franjaResuelta ? 'el logo' : 'el fondo'}), todavía no se habilita para el render.`,
        );
        continue;
      }

      formatosHabilitados.push(bucket);
      if (archivos.fondo || archivos.logo || archivos.credito || !existente) {
        formatosTocados.push(bucket);
      }

      if (existente) {
        existente.franja_svg_path = franjaResuelta;
        existente.logo_svg_path = logoResuelta;
        existente.credito_svg_path = creditoResuelta;
        if (franjaBufferNuevo) {
          const dims = readSvgDimensions(franjaBufferNuevo.toString('utf-8'));
          const cambioDeLienzo =
            dims.width !== existente.canonical_width ||
            dims.height !== existente.canonical_height;
          if (cambioDeLienzo) {
            // Un fondo nuevo con otro viewBox cambia el espacio canónico
            // entero. Para un formato SIN editar, esto es inocuo: la pila se
            // rearma más abajo (`sincronizarCapas`) directo contra el lienzo
            // nuevo. Pero un formato SELLADO (`capas_editadas_en`) no pasa
            // por ese rearmado — el guard de `sincronizarCapasDeFormatos` lo
            // saltea a propósito, para no pisar lo que el admin acomodó a
            // mano. Si acá se dejara `canonical_*` reescrito sin más, la pila
            // editada quedaría apuntando a coordenadas de un lienzo que ya no
            // existe (bug real: `esLienzoCompleto` pasa a `false`, el render
            // abandona scale+pad por scale+crop y recorta el video del
            // usuario). Se reescala la pila EN PROPORCIÓN al lienzo nuevo con
            // la misma función que ya usa "copiar formato" — el arreglo hand-
            // made se conserva relativo, no se pierde ni se rompe.
            if (existente.capas_editadas_en && existente.capas) {
              existente.capas = reescalarCapas(
                existente.capas,
                {
                  w: existente.canonical_width,
                  h: existente.canonical_height,
                },
                { w: dims.width, h: dims.height },
              );
              advertencias.push(
                `El formato ${bucket} cambió de lienzo canónico (${existente.canonical_width}x${existente.canonical_height} → ${dims.width}x${dims.height}) y tiene la composición editada a mano: se reescaló en proporción al lienzo nuevo. Revisala en el editor.`,
              );
            } else {
              // Formato sin sellar: text_x/text_y siguen siendo los de la
              // calibración vieja, pero la pila se rearma más abajo contra el
              // lienzo nuevo, así que quedan CONSISTENTES, no recalibradas.
              // Se avisa para que el admin sepa que puede hacer falta
              // `recalibrar`.
              advertencias.push(
                `El formato ${bucket} cambió de lienzo canónico (${existente.canonical_width}x${existente.canonical_height} → ${dims.width}x${dims.height}). Se conservó la posición del texto; si quedó mal ubicada, usar recalibrar.`,
              );
            }
          }
          existente.canonical_width = dims.width;
          existente.canonical_height = dims.height;
        }
      } else {
        const svgContent = (
          franjaBufferNuevo ?? (await readFile(franjaResuelta))
        ).toString('utf-8');
        const dims = readSvgDimensions(svgContent);
        const logoSvgContent = (
          archivos.logo ?? (await readFile(logoResuelta))
        ).toString('utf-8');
        const logoBottomPx = this.findLogoBottomSeguro(
          logoSvgContent,
          dims.width,
        );
        const geometria = computeTextGeometry(
          bucket,
          dims.width,
          dims.height,
          logoBottomPx,
        );
        const subtitleGeometria = computeSubtitleGeometry(
          dims.width,
          dims.height,
          geometria.text_y,
          geometria.font_size,
          resolvedFontColor,
        );
        overlayFormats.push({
          aspect_ratio: bucket,
          franja_svg_path: franjaResuelta,
          logo_svg_path: logoResuelta,
          credito_svg_path: creditoResuelta,
          canonical_width: dims.width,
          canonical_height: dims.height,
          ...geometria,
          ...(subtitleGeometria ?? {}),
        });
      }
    }

    pagina.overlay_formats = overlayFormats;
    pagina.markModified('overlay_formats');

    // Se anotan ANTES de resolverlos: la fuente y el color viven en la
    // página, pero desde el modelo de capas quedan COPIADOS dentro de cada
    // capa de texto (`capas-desde-formato.ts`). O sea que cambiarlos acá no
    // alcanza — hay que rearmar la pila de todos los formatos, incluidos los
    // que este .zip no tocó y los buckets ventana_*, que este módulo no sabe
    // producir pero sí existen en las páginas importadas de ARQUETIPOS.
    const fontPathPrevio = pagina.font_path;
    const fontColorPrevio = pagina.font_color;

    if (fontBuffer && fontFileName) {
      const ext = extname(fontFileName).toLowerCase();
      const destino = join(paginaDir, `fuente${ext}`);
      await writeFile(destino, fontBuffer);
      pagina.font_path = destino;
    } else if (!tieneFontPathValido(pagina.font_path)) {
      pagina.font_path = this.defaultFontPath;
      advertencias.push(
        'No se subió una fuente y la página no tenía una configurada: se usa la fuente por defecto (DejaVu Sans Bold).',
      );
    }
    if (!tieneFontColorValido(pagina.font_color)) {
      pagina.font_color = DEFAULT_FONT_COLOR;
    }

    // Desde que se borró el camino legacy del render, un formato sin `capas`
    // NO SE PUEDE RENDERIZAR (render.service.ts responde 400). O sea que
    // producir la pila de capas no es un extra de la migración: es parte de
    // dar de alta o editar un formato. Va acá, después de resolver
    // fuente/color, porque `construirCapasDesdeFormato` los necesita ya
    // definitivos — antes del loop todavía pueden ser el placeholder del
    // seed masivo.
    //
    // QUÉ FORMATOS SE REARMAN. Los TOCADOS por esta subida (no los
    // habilitados): un re-upload puede sumar un crédito —una capa que antes
    // no existía— o cambiar el viewBox —todo el espacio canónico—, y las
    // capas viejas no se enterarían de ninguna de las dos cosas. Un formato
    // que ya estaba y no vino en el .zip se deja como está.
    //
    // Y ADEMÁS TODOS, tocados o no, cuando cambió la fuente o el color de la
    // PÁGINA: desde el modelo de capas esos dos valores quedan copiados
    // dentro de cada capa de texto, así que un formato que no se rearme
    // conserva el valor viejo. El caso que lo destapa: subir `fuente.otf`
    // sobre una página que tenía `fuente.ttf` deja el archivo viejo en disco
    // —nada lo borra—, así que la ruta vieja sigue resolviendo, `validarCapas`
    // pasa y el render sale bien... con DOS tipografías distintas según el
    // formato que le toque. Los buckets ventana_* son el caso crítico: este
    // módulo no los produce (`ALL_BUCKETS` son los 4 físicos), así que
    // limitarse a los que produce los dejaba fuera de todo resync posible.
    //
    // EL FORMATO SE BUSCA EN `pagina.overlay_formats`, NO EN EL ARRAY LOCAL.
    // Parece intercambiable y no lo es: `overlayFormats` arrancó como una
    // copia del array del documento, y para un bucket NUEVO lo que se pushea
    // es un objeto plano. Al asignar `pagina.overlay_formats = overlayFormats`
    // Mongoose CASTEA ese objeto plano a un subdocumento NUEVO — a partir de
    // ahí, el elemento del documento y el del array local son dos objetos
    // distintos. Mutar el local no toca el que se guarda: la primera subida
    // de cada página persistía el formato SIN `capas`, o sea justo el caso
    // que este write-through existe para cubrir. Un subdocumento que ya
    // existía sí conserva su identidad, que es por qué el re-upload y
    // `recalibrar` sí funcionaban y esto se veía sano.
    const cambioFuenteDePagina =
      pagina.font_path !== fontPathPrevio ||
      pagina.font_color !== fontColorPrevio;
    const aSincronizar = cambioFuenteDePagina
      ? pagina.overlay_formats
      : pagina.overlay_formats.filter((f) =>
          formatosTocados.includes(f.aspect_ratio),
        );

    for (const formato of aSincronizar) {
      const tocado = formatosTocados.includes(formato.aspect_ratio);
      // Los 3 archivos de un formato TOCADO acaban de escribirse en disco, o
      // de confirmarse con fileExists unas líneas más arriba — no hace falta
      // volver a preguntarle al filesystem por ellos. Los de un formato que
      // esta subida no tocó (el caso del resync por cambio de fuente) sí se
      // preguntan, igual que en `recalibrar`. Cualquier OTRA ruta que
      // apareciera en la pila se rechaza siempre.
      const reciénEscritos = tocado
        ? new Set(
            [
              formato.franja_svg_path,
              formato.logo_svg_path,
              formato.credito_svg_path,
            ].filter((ruta): ruta is string => Boolean(ruta)),
          )
        : new Set<string>();
      try {
        const { salteadoPorEdicion } = this.sincronizarCapas(
          pagina,
          formato,
          // La pila referencia más rutas que los 3 SVG: también las fuentes
          // de las capas de texto, que este método no escribió. Esas se
          // comprueban de verdad contra el disco.
          (ruta) => reciénEscritos.has(ruta) || existsSync(ruta),
        );
        if (salteadoPorEdicion) {
          // El .zip ya reemplazó los archivos en disco más arriba (fondo,
          // logo, crédito) — eso sigue funcionando igual que siempre, es el
          // único camino que tienen las 44 páginas sin línea gráfica hasta
          // que exista el editor. Lo que NO se tocó es la composición
          // (`capas`): quedaría destructivo pisar lo que alguien ya acomodó
          // a mano. Se avisa para que el admin no se quede esperando ver el
          // logo nuevo en el render.
          const aviso = `El formato ${formato.aspect_ratio} tiene la línea gráfica editada a mano: se reemplazaron los archivos pero NO se rearmó la composición. Ajustala desde el editor.`;
          advertencias.push(aviso);
          this.logger.warn(`${pagina.nombre}: ${aviso}`);
        }
      } catch (error) {
        // Un formato TOCADO que no valida es un 400: el admin acaba de subir
        // esos archivos, el error es sobre lo que hizo, y guardarlo igual
        // dejaría el formato roto. Se relanza.
        if (tocado) throw error;
        // Un formato que esta subida NO tocó es otra cosa. Solo se está
        // rearmando porque cambió la fuente/color de la PÁGINA, y si sus
        // assets ya estaban rotos de antes (el ENOENT por diferencia de
        // mayúsculas sobre el NFS ya pasó en producción, ver
        // Automatizacion/CLAUDE.md) no es culpa de esta subida. Tirar 400
        // acá bloquearía una subida por lo demás válida por un formato que
        // el admin no puede arreglar desde este módulo — los ventana_* ni
        // siquiera se pueden subir por acá. Se conserva la pila anterior,
        // que sí validó cuando se escribió, y se avisa: lo que el hallazgo
        // pedía evitar es la divergencia SILENCIOSA de fuente/color, y una
        // advertencia con el nombre del formato no lo es.
        const mensaje = (error as Error).message;
        advertencias.push(
          `El formato ${formato.aspect_ratio} no se pudo rearmar con la fuente/color nuevos y conserva los anteriores: ${mensaje}`,
        );
        // La advertencia de arriba solo llega al front en la respuesta HTTP
        // de esta subida — si el front la descarta, una divergencia real de
        // tipografía/color no deja ningún rastro en el servidor. Se logea
        // también acá para que quede constancia server-side, independiente
        // de lo que haga el cliente con la respuesta.
        this.logger.warn(
          `${pagina.nombre} / ${formato.aspect_ratio}: no se pudo rearmar la pila (${mensaje}); se conserva la anterior`,
        );
      }
    }
    // De nuevo después de escribir las capas: `capas` es Mixed y la marca de
    // arriba es anterior a estas mutaciones.
    pagina.markModified('overlay_formats');

    await pagina.save();

    const fontPreviewBuffer = await this.generarPreviewSeguro(pagina);

    this.logger.log(
      `Línea gráfica actualizada para "${pagina.nombre}": habilitados=${formatosHabilitados.join(',') || 'ninguno'}`,
    );

    return {
      paginaId: pagina.id,
      formatosHabilitados,
      formatosIncompletos,
      advertencias,
      fontPath: pagina.font_path,
      fontPreviewBase64: fontPreviewBuffer.toString('base64'),
    };
  }

  // Re-runs the exact same logo-aware heuristic a brand new upload gets
  // (computeTextGeometry), against the página's already-stored logo and
  // canonical dimensions — for when a formato's calibration looks wrong
  // and needs a redo, without re-uploading any files. Always recomputes
  // all 3 fields together (text_x/text_y/font_size); never accepts
  // explicit values — this is a recalibration tool, not a field editor.
  // Tira 409 para un formato con la pila editada a mano desde el editor
  // (fase 2/3) — ver el guard adentro de `sincronizarCapas` más abajo.
  async recalibrar(
    paginaId: string,
    bucket: AspectRatioBucket,
  ): Promise<OverlayFormat> {
    const pagina = await this.paginasService.findById(paginaId);
    const existente = pagina.overlay_formats.find(
      (formato) => formato.aspect_ratio === bucket,
    );
    if (!existente) {
      throw new NotFoundException(
        `La página ${paginaId} no tiene el formato ${bucket} configurado`,
      );
    }

    const logoSvgContent = (await readFile(existente.logo_svg_path)).toString(
      'utf-8',
    );
    const logoBottomPx = this.findLogoBottomSeguro(
      logoSvgContent,
      existente.canonical_width,
    );
    const geometria = computeTextGeometry(
      bucket,
      existente.canonical_width,
      existente.canonical_height,
      logoBottomPx,
    );
    const resolvedFontColor = tieneFontColorValido(pagina.font_color)
      ? pagina.font_color
      : DEFAULT_FONT_COLOR;
    const subtitleGeometria = computeSubtitleGeometry(
      existente.canonical_width,
      existente.canonical_height,
      geometria.text_y,
      geometria.font_size,
      resolvedFontColor,
    );

    existente.text_x = geometria.text_x;
    existente.text_y = geometria.text_y;
    existente.font_size = geometria.font_size;
    existente.subtitle_y = subtitleGeometria?.subtitle_y;
    existente.subtitle_font_size = subtitleGeometria?.subtitle_font_size;
    existente.subtitle_font_color = subtitleGeometria?.subtitle_font_color;
    // Sin esto, recalibrar sería un no-op silencioso sobre una acción de
    // admin: los campos de arriba ya no los lee nadie en tiempo de render
    // (los lee `construirCapasDesdeFormato`, y de ahí sale lo que el render
    // sí usa). Escribir los dos lados es lo que hace que el botón haga algo.
    // A diferencia del upload, acá no se escribió ningún archivo: se
    // pregunta al disco. Si un asset desapareció, el admin se entera ahora
    // con un 400 que lo nombra, y no en el próximo render de otro.
    //
    // EXCEPCIÓN: si la pila está editada a mano, `sincronizarCapas` la
    // protege y NO la reescribe (mismo guard que el .zip, Task 1 fase 2) —
    // así que acá "escribir los dos lados" deja de ser cierto para ese
    // formato. Sin este chequeo, el admin recibía un 200, un log de éxito
    // con las coordenadas nuevas, y el render seguía exactamente igual: la
    // señal de éxito mentía. Se corta ANTES de `markModified`/`save` —
    // `pagina` recién se leyó, nada de lo mutado arriba llegó a persistirse.
    const { salteadoPorEdicion } = this.sincronizarCapas(
      pagina,
      existente,
      (ruta) => existsSync(ruta),
    );
    if (salteadoPorEdicion) {
      throw new ConflictException(
        `El formato ${bucket} tiene la línea gráfica editada a mano: no se puede recalibrar automáticamente. Ajustala desde el editor.`,
      );
    }
    pagina.markModified('overlay_formats');
    await pagina.save();

    this.logger.log(
      `Texto recalibrado para "${pagina.nombre}" (${bucket}): text_x=${geometria.text_x} text_y=${geometria.text_y} font_size=${geometria.font_size}`,
    );

    return existente;
  }

  // Rearma `capas` de un formato a partir de sus campos, y la valida con la
  // MISMA validación que usó la migración antes de escribir las 49 páginas
  // — delega en `sincronizarCapasDeFormatos` (un array de un solo elemento)
  // en vez de llamar a `construirCapasDesdeFormato`/`validarCapas` directo,
  // para que el chequeo de `capas_editadas_en` (Task 1, fase 2) proteja
  // también este camino sin duplicarlo: si se escribiera acá de nuevo, es
  // exactamente la clase de deriva que el módulo de capas ya pagó varias
  // veces (ver el comentario en `sincronizarCapasDeFormatos`).
  // Falla ruidoso, con 400 y el detalle: persistir un formato inválido
  // dejaría una página que no puede renderizar, y el error aparecería
  // después, en el render de otro, sin ninguna pista de que lo causó esta
  // subida.
  //
  // `existeArchivo` lo decide el llamador a propósito: el upload ya sabe
  // que sus 3 archivos están (los acaba de escribir), y volver a statear el
  // disco por cada uno sería preguntar algo que ya se contestó; recalibrar
  // no escribió nada y sí tiene que preguntar.
  //
  // Devuelve si el formato se salteó por tener la pila editada a mano — los
  // dos llamadores lo usan, cada uno con su propio contrato de error:
  // `aplicar()` lo convierte en una línea de `advertencias` (el .zip sigue
  // igual de válido, solo ese formato no se tocó); `recalibrar()` lo
  // convierte en un 409 (recalibrar SÍ depende de reescribir `capas` para
  // que la acción del admin haga algo real, así que ahí no hay nada que
  // avisar en silencio).
  private sincronizarCapas(
    pagina: PaginaDocument,
    formato: OverlayFormat,
    existeArchivo: (ruta: string) => boolean,
  ): { salteadoPorEdicion: boolean } {
    const resultado = sincronizarCapasDeFormatos(
      [formato],
      pagina.font_path,
      pagina.font_color,
      { existeArchivo },
    );
    if (resultado.errores.length > 0) {
      // `errores[0]` ya viene prefijado con su `aspect_ratio`
      // (`${bucket}: ${problemas}`, ver capas-desde-formato.ts) — por eso el
      // mensaje de acá no repite el nombre del formato antes de interpolarlo.
      throw new BadRequestException(
        `No se pudo armar la línea gráfica del formato ${resultado.errores[0]}`,
      );
    }
    return { salteadoPorEdicion: resultado.salteadosPorEdicion.length > 0 };
  }

  // Wraps findLogoBottomPx so a malformed/unrenderable logo SVG degrades to
  // the fixed-ratio fallback in computeTextGeometry instead of aborting the
  // whole línea gráfica upload — the logo file itself was already accepted
  // and saved to disk by this point, this only affects the *default* text
  // position calibration.
  private findLogoBottomSeguro(
    logoSvgContent: string,
    canonicalWidthPx: number,
  ): number | null {
    try {
      return findLogoBottomPx(logoSvgContent, canonicalWidthPx);
    } catch (error) {
      this.logger.warn(
        `No se pudo analizar el logo para calibrar la posición del texto, se usa la heurística de respaldo: ${(error as Error).message}`,
      );
      return null;
    }
  }

  private async generarPreviewSeguro(pagina: PaginaDocument): Promise<Buffer> {
    try {
      return await generateFontPreviewPng(
        pagina.font_path,
        pagina.font_color,
        this.assetsRoot,
      );
    } catch (error) {
      throw new BadRequestException(
        `No se pudo generar la vista previa de la fuente: ${(error as Error).message}`,
      );
    }
  }
}
