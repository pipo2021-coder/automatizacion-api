export interface SvgDimensions {
  width: number;
  height: number;
}

const VIEWBOX_PATTERN =
  /viewBox="[\s]*[\d.]+[\s]+[\d.]+[\s]+([\d.]+)[\s]+([\d.]+)[\s]*"/i;

// canonical_width/canonical_height se leen directo del viewBox del SVG en
// vez de pedírselos a quien sube el archivo — el viewBox ya es la fuente de
// verdad del tamaño de artboard que usó el diseñador.
export function readSvgDimensions(svgContent: string): SvgDimensions {
  const match = VIEWBOX_PATTERN.exec(svgContent);
  if (!match) {
    throw new Error(
      'El SVG no tiene un atributo viewBox válido (se necesita para conocer el tamaño del artboard).',
    );
  }
  return {
    width: Math.round(parseFloat(match[1])),
    height: Math.round(parseFloat(match[2])),
  };
}
