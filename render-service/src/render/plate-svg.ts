import { Resvg } from '@resvg/resvg-js';
import { writeFile } from 'node:fs/promises';

export interface PlateOptions {
  width: number;
  height: number;
  // 0 = rectángulo recto ("caja"). height/2 da una píldora totalmente
  // redondeada — el llamador decide el radio exacto, esta función no asume
  // ningún arquetipo.
  radio: number;
  color: string;
  // 0-255, mismo rango que ARQUETIPOS/paquete-index.json (placa_alfa).
  alfa: number;
  // Colita triangular tipo globo de diálogo, abajo-izquierda — solo el chip
  // del arquetipo 'pildoras' la usa. Referencia visual real:
  // ARQUETIPOS/02-MEDIOS/NOTICIERO-MILLENIALS/mockups/9X16.jpg.
  cola?: boolean;
}

export interface BuiltPlate {
  svg: string;
  width: number;
  // Alto total del SVG generado — crece respecto a `height` cuando `cola`
  // está activa, porque la colita cuelga hacia abajo sin desplazar el
  // rectángulo principal (que sigue empezando en y=0 dentro de este SVG).
  height: number;
}

// Proporciones de la colita, relativas al tamaño de la píldora — no vienen
// del contrato de datos (ARQUETIPOS no las declara en zonas.chip, solo
// cola:true/false), así que son una aproximación visual verificada contra
// el mockup real de Noticiero Millenials. Ajustar acá si al comparar contra
// más mockups de 'pildoras' no calza.
const COLA_ALTO_RATIO = 0.4;
const COLA_ANCHO_RATIO = 0.3;
const COLA_INSET_RATIO = 0.15;
const COLA_INCLINACION_RATIO = 0.15;

export function buildPlateSvg(options: PlateOptions): BuiltPlate {
  const { width, height, radio, color, alfa, cola = false } = options;
  const fillOpacity = (alfa / 255).toFixed(3);
  const colaAlto = cola ? Math.round(height * COLA_ALTO_RATIO) : 0;
  const totalHeight = height + colaAlto;

  let colaPath = '';
  if (cola) {
    const x1 = Math.round(width * COLA_INSET_RATIO);
    const x2 = x1 + Math.round(height * COLA_ANCHO_RATIO);
    const tipX = Math.max(0, x1 - Math.round(height * COLA_INCLINACION_RATIO));
    colaPath = `<polygon points="${x1},${height} ${x2},${height} ${tipX},${totalHeight}" fill="${color}" fill-opacity="${fillOpacity}"/>`;
  }

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${totalHeight}" width="${width}" height="${totalHeight}">` +
    `<rect width="${width}" height="${height}" rx="${radio}" ry="${radio}" fill="${color}" fill-opacity="${fillOpacity}"/>` +
    `${colaPath}</svg>`;

  return { svg, width, height: totalHeight };
}

// Rasteriza con resvg desde un string generado en memoria, no desde un
// archivo en disco — la placa no existe
// como asset persistente, se arma de cero en cada render según el ancho
// real del texto.
export async function rasterizePlate(
  options: PlateOptions,
  outputPngPath: string,
): Promise<BuiltPlate> {
  const built = buildPlateSvg(options);
  const resvg = new Resvg(built.svg, {
    fitTo: { mode: 'width', value: built.width },
  });
  const rendered = resvg.render();
  await writeFile(outputPngPath, rendered.asPng());
  return built;
}
