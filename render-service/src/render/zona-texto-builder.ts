import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ChipDrawtextOptions,
  ZonaTextoOptions,
  PlacaLineaOptions,
  SombraTextoOptions,
} from './ffmpeg-command';
import { escapeDrawtextFileContent } from './ffmpeg-command';
import { rasterizePlate } from './plate-svg';
import { measureTextWidth, shrinkTextToWidth, wrapTextToFit } from './text-wrap';
import { layoutLineasConPlaca } from './zona-plate-layout';

export interface PlacaConfig {
  tipo: 'caja' | 'pildora';
  color: string;
  alfa: number;
  padPx: number;
  altoPx: number;
  lhPx: number;
}

export interface BuildZonaTextoInput {
  texto: string;
  fontFilePath: string;
  fontColor: string;
  baseFontSizePx: number;
  lineasBudget: number | undefined;
  maxWidthPx: number;
  anchorAbajo: boolean;
  align?: 'centro' | 'derecha';
  halo?: { color: string; radioPx: number };
  sombra?: SombraTextoOptions;
  opacidad?: number;
  // Se aplica ACÁ, antes de `wrapTextToFit`: en mayúsculas el mismo texto es
  // más ancho y corta en otro lado. Aplicarlo al dibujar dejaría a `/medir`
  // (y por lo tanto al editor) mostrando un corte de línea que el render no
  // produce.
  mayusculas?: boolean;
  zonaXPx: number;
  zonaYPx: number;
  outputDir: string;
  runId: string;
  // Prefijo para nombrar los temporales de esta zona (ej. "text", "subtitle")
  // — evita colisiones cuando título y bajada corren en el mismo render.
  filePrefix: string;
  placa?: PlacaConfig;
}

export interface BuildZonaTextoResult {
  zona: ZonaTextoOptions;
  tempFilePaths: string[];
}

// Wrappea el texto, y arma la zona en modo simple (un drawtext multilínea) o
// modo placa (un overlay+drawtext por línea, con su propia placa
// rasterizada) según si viene `placa`. Todo el I/O (rasterizar placas,
// escribir los .txt de texto) queda hecho acá — el llamador solo necesita
// pasar el resultado a buildFfmpegArgs y limpiar tempFilePaths al final.
export async function buildZonaTexto(
  input: BuildZonaTextoInput,
): Promise<BuildZonaTextoResult> {
  const {
    texto,
    fontFilePath,
    fontColor,
    baseFontSizePx,
    lineasBudget,
    maxWidthPx,
    anchorAbajo,
    align,
    halo,
    sombra,
    opacidad,
    mayusculas,
    zonaXPx,
    zonaYPx,
    outputDir,
    runId,
    filePrefix,
    placa,
  } = input;

  const { text: wrappedText, fontSizePx } = wrapTextToFit(
    mayusculas ? texto.toLocaleUpperCase('es') : texto,
    fontFilePath,
    baseFontSizePx,
    maxWidthPx,
    lineasBudget,
  );

  const tempFilePaths: string[] = [];

  if (!placa) {
    const textFilePath = join(outputDir, `${runId}-${filePrefix}.txt`);
    await writeFile(textFilePath, escapeDrawtextFileContent(wrappedText));
    tempFilePaths.push(textFilePath);

    return {
      zona: {
        fontFilePath,
        fontColor,
        fontSizePx,
        anchorAbajo,
        align,
        halo,
        sombra,
        opacidad,
        textFilePath,
        // El punto de anclaje que espera `buildZonaSimple`, resuelto acá
        // porque es acá donde se conoce el ancho de la caja: 'derecha' ancla
        // al borde derecho (x+w) y 'centro' sigue anclando a `x` a secas —
        // la convención heredada de `text_x` (ver ZonaAlign en
        // capa.types.ts). No unificar sin decidirlo: cambiar 'centro'
        // mueve el render de las 9 páginas con titular centrado.
        xPx: align === 'derecha' ? zonaXPx + maxWidthPx : zonaXPx,
        yPx: zonaYPx,
      },
      tempFilePaths,
    };
  }

  const lineasTexto = wrappedText.split('\n');
  const layout = layoutLineasConPlaca({
    lineas: lineasTexto,
    fontFilePath,
    fontSizePx,
    zonaXPx,
    zonaYPx,
    zonaAnchoPx: maxWidthPx,
    altoLineaPx: placa.lhPx,
    placaPadPx: placa.padPx,
    align: align ?? 'izquierda',
  });

  const placaLineas: PlacaLineaOptions[] = [];
  for (let i = 0; i < layout.length; i++) {
    const linea = layout[i];
    const textFilePath = join(
      outputDir,
      `${runId}-${filePrefix}-line${i}.txt`,
    );
    await writeFile(textFilePath, escapeDrawtextFileContent(linea.texto));
    tempFilePaths.push(textFilePath);

    const placaPngPath = join(
      outputDir,
      `${runId}-${filePrefix}-plate${i}.png`,
    );
    await rasterizePlate(
      {
        width: linea.anchoPlacaPx,
        height: placa.altoPx,
        radio: placa.tipo === 'pildora' ? Math.round(placa.altoPx / 2) : 0,
        color: placa.color,
        alfa: placa.alfa,
      },
      placaPngPath,
    );
    tempFilePaths.push(placaPngPath);

    placaLineas.push({
      textFilePath,
      textXPx: linea.xTextoPx,
      placaPngPath,
      placaXPx: linea.xPlacaPx,
      placaYPx: linea.yPlacaPx,
      placaAltoPx: placa.altoPx,
    });
  }

  return {
    zona: {
      fontFilePath,
      fontColor,
      fontSizePx,
      anchorAbajo,
      halo,
      sombra,
      opacidad,
      placaLineas,
    },
    tempFilePaths,
  };
}

export interface BuildZonaChipInput {
  texto: string;
  fontFilePath: string;
  fontColor: string;
  baseFontSizePx: number;
  maxWidthPx: number;
  topYPx: number;
  alturaPx: number;
  padPx: number;
  sombra?: SombraTextoOptions;
  opacidad?: number;
  // Igual que en la zona de texto: se aplica antes de medir. En un chip pesa
  // más todavía, porque el ancho de la píldora sale de la medición.
  mayusculas?: boolean;
  outputDir: string;
  runId: string;
  // Ausente = sin placa (caso 'tarjeta': chip de solo texto con tracking,
  // ver paginas.schema.ts::chip_relleno).
  placa?: {
    color: string;
    radioPx: number;
    cola: boolean;
  };
  // Borde izquierdo de la placa/texto cuando ancla 'fija'. Ignorado (junto
  // con este mismo campo) cuando se ancla por margen desde la derecha.
  xPx?: number;
  // Cuando viene, ancla el borde derecho de la placa a
  // canvasWidthPx-margenPx en vez de usar xPx como borde izquierdo fijo.
  anclajeDerecha?: { canvasWidthPx: number; margenPx: number };
}

export interface BuildZonaChipResult {
  chip: ChipDrawtextOptions;
  tempFilePaths: string[];
}

// El chip nunca wrappea a más de una línea (shrinkTextToWidth, no
// wrapTextToFit) — a diferencia de título/bajada, encoge la fuente antes de
// partir en líneas. Chip plates son siempre opacas (alfa 255): ARQUETIPOS
// nunca declara placa_alfa para chip, a diferencia de título/bajada.
export async function buildZonaChip(
  input: BuildZonaChipInput,
): Promise<BuildZonaChipResult> {
  const {
    texto,
    fontFilePath,
    fontColor,
    baseFontSizePx,
    maxWidthPx,
    topYPx,
    alturaPx,
    padPx,
    outputDir,
    runId,
    placa,
    xPx,
    anclajeDerecha,
    sombra,
    opacidad,
    mayusculas,
  } = input;

  const { text: shrunkTexto, fontSizePx } = shrinkTextToWidth(
    mayusculas ? texto.toLocaleUpperCase('es') : texto,
    fontFilePath,
    baseFontSizePx,
    maxWidthPx,
  );

  const textFilePath = join(outputDir, `${runId}-chip.txt`);
  await writeFile(textFilePath, escapeDrawtextFileContent(shrunkTexto));
  const tempFilePaths = [textFilePath];

  if (!placa) {
    return {
      chip: {
        textFilePath,
        xPx: xPx ?? 0,
        fontFilePath,
        fontColor,
        fontSizePx,
        topYPx,
        alturaPx,
        sombra,
        opacidad,
      },
      tempFilePaths,
    };
  }

  const anchoTextoPx = Math.round(
    measureTextWidth(shrunkTexto, fontFilePath, fontSizePx),
  );
  const anchoPlacaPx = anchoTextoPx + 2 * padPx;
  const placaXPx = anclajeDerecha
    ? anclajeDerecha.canvasWidthPx - anclajeDerecha.margenPx - anchoPlacaPx
    : (xPx ?? 0);

  const placaPngPath = join(outputDir, `${runId}-chip-plate.png`);
  await rasterizePlate(
    {
      width: anchoPlacaPx,
      height: alturaPx,
      radio: placa.radioPx,
      color: placa.color,
      alfa: 255,
      cola: placa.cola,
    },
    placaPngPath,
  );
  tempFilePaths.push(placaPngPath);

  return {
    chip: {
      textFilePath,
      xPx: placaXPx + padPx,
      fontFilePath,
      fontColor,
      fontSizePx,
      topYPx,
      alturaPx,
      sombra,
      opacidad,
      placaPngPath,
      placaXPx,
      placaYPx: topYPx,
    },
    tempFilePaths,
  };
}
