import { measureTextWidth } from './text-wrap';

export interface LineaConPlaca {
  texto: string;
  anchoTextoPx: number;
  xTextoPx: number;
  xPlacaPx: number;
  yPlacaPx: number;
  anchoPlacaPx: number;
}

export interface LayoutPlacaOptions {
  // Líneas ya wrappeadas (wrapTextToFit(...).text.split('\n')) — esta
  // función no wrappea, solo posiciona.
  lineas: string[];
  fontFilePath: string;
  fontSizePx: number;
  zonaXPx: number;
  // Top del bloque completo (primera línea) — top-anchor siempre; el modo
  // placa no existe combinado con anchor='abajo' en ningún arquetipo real
  // (ver Automatizacion/CLAUDE.md).
  zonaYPx: number;
  zonaAnchoPx: number;
  // Separación entre el top de una línea y el top de la siguiente.
  altoLineaPx: number;
  placaPadPx: number;
  align: 'izquierda' | 'centro' | 'derecha';
}

// Calcula la posición/tamaño de cada placa dinámica, una por línea — puro,
// sin I/O (no rasteriza nada, ver plate-svg.ts para eso). El texto dentro de
// cada placa siempre queda a placaPadPx de su borde izquierdo, sea cual sea
// el align: lo que cambia con align es dónde se posiciona la placa misma
// dentro de zonaAnchoPx, no la relación interna placa↔texto.
export function layoutLineasConPlaca(
  options: LayoutPlacaOptions,
): LineaConPlaca[] {
  const {
    lineas,
    fontFilePath,
    fontSizePx,
    zonaXPx,
    zonaYPx,
    zonaAnchoPx,
    altoLineaPx,
    placaPadPx,
    align,
  } = options;

  return lineas.map((texto, i) => {
    const anchoTextoPx = Math.round(
      measureTextWidth(texto, fontFilePath, fontSizePx),
    );
    const anchoPlacaPx = anchoTextoPx + 2 * placaPadPx;
    // Acá los tres valores anclan a la CAJA (zonaXPx..zonaXPx+zonaAnchoPx),
    // incluido 'centro' — a diferencia del modo simple, donde 'centro' ancla
    // a `x` a secas por la convención heredada de `text_x`. La diferencia es
    // vieja y no se unificó: ver ZonaAlign en capa.types.ts.
    const xPlacaPx =
      align === 'centro'
        ? Math.round(zonaXPx + zonaAnchoPx / 2 - anchoPlacaPx / 2)
        : align === 'derecha'
          ? zonaXPx + zonaAnchoPx - anchoPlacaPx
          : zonaXPx;

    return {
      texto,
      anchoTextoPx,
      xTextoPx: xPlacaPx + placaPadPx,
      xPlacaPx,
      yPlacaPx: zonaYPx + i * altoLineaPx,
      anchoPlacaPx,
    };
  });
}
