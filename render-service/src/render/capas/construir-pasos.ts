import { replaceEmojis } from '../emoji-map';
import { AnimacionZona, PasoRender } from '../ffmpeg-command';
import {
  buildZonaChip,
  buildZonaTexto,
  PlacaConfig,
} from '../zona-texto-builder';
import { Capa, CapaTexto } from './capa.types';
import { escalarCapaTexto, escalarRect } from './escalar-capas';
import { obtenerPlanchaPng } from './plancha-cache';
import {
  expresionAlpha,
  expresionOffset,
  filtrosDeOpacidad,
} from './expresiones-animacion';
import { recortarAnimacion } from './recortar-animacion';
import { planificarTramos } from './planificar-tramos';

export interface ConstruirPasosOptions {
  capas: Capa[];
  canonicalWidth: number;
  canonicalHeight: number;
  canvasWidth: number;
  canvasHeight: number;
  cacheDir: string;
  outputDir: string;
  runId: string;
  texto: string;
  subtitulo?: string;
  categoria?: string;
  // En un render de foto la animacion se ignora entera (spec §3.5). Va
  // requerido y no con default: un olvido silencioso haria que una foto
  // intentara animar, y el fallo aparecería recién en el filtergraph.
  esImagen: boolean;
  // Duracion del clip de entrada, en segundos. Ausente en una foto (no tiene
  // linea de tiempo) y entonces la animacion no se emite.
  duracionClipS?: number;
}

// Margen de seguridad histórico cuando el chip no declara max_width ni
// margen (render.service.ts).
//
// Exportadas (no solo locales) porque `/medir` (paginas/medir.controller.ts)
// tiene que espejar EXACTAMENTE estos mismos defaults al calcular el ancho
// de un chip sin `max_width` y el presupuesto de líneas de una bajada sin
// `lineas` — repetir estos números ahí sería la misma clase de divergencia
// código-vs-render que este archivo existe para evitar (ver Task 6 report).
export const DEFAULT_SIDE_MARGIN_PX = 40;
export const SUBTITLE_LINE_HEIGHT_BUDGET = 1;

// Todo-o-nada: una placa solo se arma cuando sus 5 campos están juntos
// (criterio heredado del `resolvePlacaConfig` que vivía en
// render.service.ts antes de la poda del camino legacy).
function resolverPlaca(capa: CapaTexto): PlacaConfig | undefined {
  if (
    !capa.placa ||
    capa.placa === 'ninguna' ||
    capa.placa_color === undefined ||
    capa.placa_alfa === undefined ||
    capa.placa_pad === undefined ||
    capa.placa_alto === undefined ||
    capa.interlineado === undefined
  ) {
    return undefined;
  }
  return {
    tipo: capa.placa,
    color: capa.placa_color,
    alfa: capa.placa_alfa,
    padPx: capa.placa_pad,
    altoPx: capa.placa_alto,
    lhPx: capa.interlineado,
  };
}

function resolverHalo(
  capa: CapaTexto,
): { color: string; radioPx: number } | undefined {
  if (
    !capa.halo ||
    capa.halo_color === undefined ||
    capa.halo_radio === undefined
  ) {
    return undefined;
  }
  return { color: capa.halo_color, radioPx: capa.halo_radio };
}

// Todo-o-nada como `resolverHalo`: una sombra a medias (sin color, o sin
// ningún desplazamiento) no se dibuja en vez de dibujarse con valores
// inventados. `sombra_alfa` es 0..255 —la escala de `placa_alfa`, no la de
// `opacidad`— y se compone dentro del color con la sintaxis de FFmpeg
// (`#000000@0.600`), que es donde drawtext espera la transparencia.
function resolverSombraTexto(capa: {
  sombra?: boolean;
  sombra_dx?: number;
  sombra_dy?: number;
  sombra_color?: string;
  sombra_alfa?: number;
}): { dxPx: number; dyPx: number; color: string } | undefined {
  if (!capa.sombra || capa.sombra_color === undefined) return undefined;
  const dxPx = capa.sombra_dx ?? 0;
  const dyPx = capa.sombra_dy ?? 0;
  if (dxPx === 0 && dyPx === 0) return undefined;
  const color =
    capa.sombra_alfa === undefined
      ? capa.sombra_color
      : `${capa.sombra_color}@${(capa.sombra_alfa / 255).toFixed(3)}`;
  return { dxPx, dyPx, color };
}

// El render ancla a UN borde de la caja: 'abajo' al pie (y+h), 'arriba' al
// techo (y). Tiene que calcularse sobre la capa SIN escalar y redondear una
// sola vez sobre la suma — no sumar capa.y y capa.h ya escalados por
// separado (escalarCapaTexto redondea cada campo individualmente). Esos dos
// caminos no son equivalentes en general: round(y·s) + round(h·s) puede
// diferir de round((y+h)·s) (revisión de Task 9, Critical 1 — medido: 24.4%
// de las alturas de entrada reales divergían en 1px del zonaYPx histórico).
// Como la migración garantiza y+h === text_y para anchor 'abajo' (y ===
// text_y para 'arriba'), redondear la suma canónica UNA vez reproduce
// exacto scaled.textYPx/subtitleYPx de render.service.ts —
// round(text_y·scale) — para cualquier escala, no solo scale===1.
function zonaYExacta(capaCanonica: CapaTexto, scale: number): number {
  return capaCanonica.anchor === 'abajo'
    ? Math.round((capaCanonica.y + capaCanonica.h) * scale)
    : Math.round(capaCanonica.y * scale);
}


// Resuelve la animacion de una capa de texto dinamico. Devuelve `undefined`
// cuando no hay nada que animar, para que la zona salga exactamente como
// antes.
//
// LA TRAMPA PRINCIPAL DE TODO ESTO: se anima la posicion YA RESUELTA. El
// titular paso antes por `wrapTextToFit`, por el achique de fuente contra el
// presupuesto de altura y por el anclaje por abajo. Lo unico que se le suma
// es un offset; nada de eso se recalcula. Metido antes, romperia la
// geometria que costo dos incidentes calibrar.
function animacionDeZona(
  capa: Capa,
  opts: ConstruirPasosOptions,
): AnimacionZona | undefined {
  if (!capa.animacion || opts.esImagen || opts.duracionClipS === undefined) {
    return undefined;
  }
  const resuelta = recortarAnimacion(capa.animacion, opts.duracionClipS);
  const lienzo = { width: opts.canvasWidth, height: opts.canvasHeight };
  return {
    alpha: expresionAlpha(resuelta),
    offsetX: expresionOffset(resuelta, 'x', lienzo),
    offsetY: expresionOffset(resuelta, 'y', lienzo),
    filtrosPlaca: filtrosDeOpacidad(resuelta),
  };
}

export async function construirPasos(
  opts: ConstruirPasosOptions,
): Promise<{ pasos: PasoRender[]; tempFilePaths: string[] }> {
  const scale = opts.canvasWidth / opts.canonicalWidth;
  const tramos = planificarTramos(opts.capas, { esImagen: opts.esImagen });
  const pasos: PasoRender[] = [];
  const tempFilePaths: string[] = [];

  for (const tramo of tramos) {
    if (tramo.tipo === 'plancha') {
      const pngPath = await obtenerPlanchaPng({
        capas: tramo.capas,
        canonicalWidth: opts.canonicalWidth,
        canonicalHeight: opts.canonicalHeight,
        canvasWidth: opts.canvasWidth,
        cacheDir: opts.cacheDir,
      });
      pasos.push({ tipo: 'plancha', pngPath });
      continue;
    }

    // Una capa animada se rasteriza SOLA (una plancha de una sola capa, por
    // el mismo cache direccionado por contenido) para poder moverla en el
    // tiempo sin arrastrar a sus vecinas. Componer N capas en una plancha o
    // superponerlas una por una da los mismos pixeles —el alpha compositing
    // es asociativo—, asi que hasta que se emitan las expresiones de tiempo
    // (Task 6) esto rinde exactamente igual que antes, solo con un overlay
    // mas.
    if (tramo.tipo === 'animada') {
      const pngPath = await obtenerPlanchaPng({
        capas: [tramo.capa],
        canonicalWidth: opts.canonicalWidth,
        canonicalHeight: opts.canonicalHeight,
        canvasWidth: opts.canvasWidth,
        cacheDir: opts.cacheDir,
      });

      // Sin duracion no hay linea de tiempo contra la cual animar: la capa
      // se superpone quieta, que es exactamente el resultado anterior.
      if (opts.duracionClipS === undefined) {
        pasos.push({ tipo: 'plancha', pngPath });
        continue;
      }

      const resuelta = recortarAnimacion(tramo.capa.animacion!, opts.duracionClipS);
      const lienzo = { width: opts.canvasWidth, height: opts.canvasHeight };
      pasos.push({
        tipo: 'plancha_animada',
        pngPath,
        filtros: filtrosDeOpacidad(resuelta),
        x: expresionOffset(resuelta, 'x', lienzo),
        y: expresionOffset(resuelta, 'y', lienzo),
      });
      continue;
    }

    if (tramo.tipo === 'contenido') {
      // Lienzo completo se decide en espacio CANÓNICO, contra la capa sin
      // escalar — nunca comparando el rect ya escalado contra
      // opts.canvasWidth/canvasHeight en píxeles. canvasWidth/canvasHeight
      // no salen de este mismo `scale`: geometry.ts los redondea cada uno
      // por separado a partir de la resolución del archivo de entrada
      // (`resolveRenderCanvas`), así que `Math.round(canonicalHeight *
      // scale)` y `canvasHeight` solo coinciden quand el redondeo de
      // ambos cae igual — para la mayoría de las alturas de entrada NO
      // coinciden (medido: ~69% de las alturas 400-2200 en el bucket
      // vertical). Comparar en canónico es exacto por construcción: es
      // literalmente lo que la migración escribe para "ocupa todo el
      // formato". Bug real encontrado en revisión — sin este fix, una
      // página migrada con un input cuya altura no cae "linda" salía
      // recortada (ventana ficticia, scale+crop) en vez de con letterbox
      // (scale+pad), rompiendo la garantía SSIM que esta fase existe para
      // sostener.
      const esLienzoCompleto =
        tramo.capa.x === 0 &&
        tramo.capa.y === 0 &&
        tramo.capa.w === opts.canonicalWidth &&
        tramo.capa.h === opts.canonicalHeight;
      const rect = escalarRect(tramo.capa, scale);
      pasos.push(
        esLienzoCompleto
          ? { tipo: 'contenido', ajuste: tramo.capa.ajuste }
          : { tipo: 'contenido', ventana: rect, ajuste: tramo.capa.ajuste },
      );
      continue;
    }

    const capa = escalarCapaTexto(tramo.capa, scale);

    if (capa.tipo === 'titulo') {
      const resultado = await buildZonaTexto({
        texto: replaceEmojis(opts.texto),
        fontFilePath: capa.fuente,
        fontColor: capa.color,
        baseFontSizePx: capa.tamano,
        // `?? undefined`, no `capa.lineas` crudo: un `lineas: null`
        // persistido (Task 5 — un `save()` con el schema nuevo escribe
        // `null` donde el cliente no mandó nada) llegaba tal cual al
        // parámetro `lineasBudget` de `buildZonaTexto`/`wrapTextToFit` —
        // un default de parámetro de JS SOLO sustituye `undefined`, nunca
        // `null`, así que `heightBudgetPx = null * fontSizePx` se evaluaba
        // a 0 y el chequeo de presupuesto quedaba inalcanzable: la fuente
        // se achicaba hasta el piso absoluto en vez del presupuesto real de
        // 2 líneas. Medido (revisión de la Task 6 de `/medir`): mismo
        // texto/ancho/tamaño, 47px con `undefined` vs 34px (el piso) con
        // `null` crudo. Seguro para la garantía SSIM de la fase 1: 0 de 343
        // capas reales tienen `lineas: null` hoy, así que no cambia ningún
        // render existente — solo deja de estar roto el caso que hoy ya
        // produce un render con el titular más chico de lo debido. Mismo
        // criterio que ya usa la rama de `bajada` unas líneas más abajo
        // (`capa.lineas ?? SUBTITLE_LINE_HEIGHT_BUDGET`) y que usa
        // `medir.controller.ts` — con este cambio, los dos coinciden por
        // construcción para título.
        lineasBudget: capa.lineas ?? undefined,
        maxWidthPx: capa.w,
        anchorAbajo: capa.anchor === 'abajo',
        align: capa.align === 'izquierda' ? undefined : capa.align,
        halo: resolverHalo(capa),
        sombra: resolverSombraTexto(capa),
        opacidad: capa.opacidad,
        mayusculas: capa.mayusculas,
        zonaXPx: capa.x,
        zonaYPx: zonaYExacta(tramo.capa, scale),
        outputDir: opts.outputDir,
        runId: opts.runId,
        filePrefix: 'text',
        placa: resolverPlaca(capa),
      });
      tempFilePaths.push(...resultado.tempFilePaths);
      pasos.push({
        tipo: 'texto',
        zona: { ...resultado.zona, animacion: animacionDeZona(tramo.capa, opts) },
      });
      continue;
    }

    if (capa.tipo === 'bajada') {
      if (!opts.subtitulo) continue;
      const resultado = await buildZonaTexto({
        texto: replaceEmojis(opts.subtitulo),
        fontFilePath: capa.fuente,
        fontColor: capa.color,
        baseFontSizePx: capa.tamano,
        lineasBudget: capa.lineas ?? SUBTITLE_LINE_HEIGHT_BUDGET,
        maxWidthPx: capa.w,
        anchorAbajo: capa.anchor === 'abajo',
        align: capa.align === 'izquierda' ? undefined : capa.align,
        halo: resolverHalo(capa),
        sombra: resolverSombraTexto(capa),
        opacidad: capa.opacidad,
        mayusculas: capa.mayusculas,
        zonaXPx: capa.x,
        zonaYPx: zonaYExacta(tramo.capa, scale),
        outputDir: opts.outputDir,
        runId: opts.runId,
        filePrefix: 'subtitle',
        placa: resolverPlaca(capa),
      });
      tempFilePaths.push(...resultado.tempFilePaths);
      pasos.push({
        tipo: 'texto',
        zona: { ...resultado.zona, animacion: animacionDeZona(tramo.capa, opts) },
      });
      continue;
    }

    if (!opts.categoria) continue;
    const chip = capa;
    const anclajeDerecha =
      chip.anclaje === 'derecha'
        ? {
            canvasWidthPx: opts.canvasWidth,
            margenPx: chip.margen ?? DEFAULT_SIDE_MARGIN_PX,
          }
        : undefined;
    const maxWidthPx =
      chip.max_width ??
      (anclajeDerecha
        ? opts.canvasWidth - anclajeDerecha.margenPx - DEFAULT_SIDE_MARGIN_PX
        : opts.canvasWidth - chip.x - DEFAULT_SIDE_MARGIN_PX);
    const resultado = await buildZonaChip({
      texto: replaceEmojis(opts.categoria),
      fontFilePath: chip.fuente,
      fontColor: chip.color,
      baseFontSizePx: chip.tamano,
      maxWidthPx,
      topYPx: chip.y,
      alturaPx: chip.h,
      padPx: chip.pad_x ?? 0,
      sombra: resolverSombraTexto(chip),
      opacidad: chip.opacidad,
      mayusculas: chip.mayusculas,
      outputDir: opts.outputDir,
      runId: opts.runId,
      placa:
        chip.relleno_color !== undefined
          ? { color: chip.relleno_color, radioPx: chip.radio ?? 0, cola: !!chip.cola }
          : undefined,
      xPx: chip.x,
      anclajeDerecha,
    });
    tempFilePaths.push(...resultado.tempFilePaths);
    pasos.push({ tipo: 'chip', chip: resultado.chip });
  }

  return { pasos, tempFilePaths };
}
