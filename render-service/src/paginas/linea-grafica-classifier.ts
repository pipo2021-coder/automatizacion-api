import { extname } from 'node:path';
import { AspectRatioBucket } from '../render/geometry';

export type LineaGraficaKind = 'fondo' | 'logo' | 'credito' | 'font';

export interface LineaGraficaClassification {
  kind: LineaGraficaKind;
  bucket?: AspectRatioBucket;
}

const FONT_EXTENSIONS = new Set(['.ttf', '.otf']);

// El diseñador nombra los archivos con palabras clave libres (visto en la
// entrega real: "FONDO VERTICAL.svg", "LOGO HORIZONTAL.svg", "FONDO
// CUADRADO.svg") en vez de una convención estricta. Clasificamos por
// keyword case-insensitive en el nombre, no por estructura de carpetas.
export function classifyLineaGraficaEntry(
  fileName: string,
): LineaGraficaClassification | null {
  const ext = extname(fileName).toLowerCase();

  if (FONT_EXTENSIONS.has(ext)) {
    return { kind: 'font' };
  }

  if (ext !== '.svg') {
    return null;
  }

  const normalized = fileName.toUpperCase();
  let kind: LineaGraficaKind | undefined;
  if (normalized.includes('FONDO') || normalized.includes('FRANJA')) {
    kind = 'fondo';
  } else if (normalized.includes('LOGO')) {
    kind = 'logo';
  } else if (normalized.includes('CREDITO')) {
    // Capa opcional, separada del fondo — el crédito de red no siempre se
    // usa (ver Automatizacion/CLAUDE.md), así que se sube y se guarda
    // aparte en vez de venir horneado en "FONDO".
    kind = 'credito';
  }
  if (!kind) {
    return null;
  }

  let bucket: AspectRatioBucket | undefined;
  // 4X5/4:5/FOTO se chequea antes que VERTICAL/9X16: es un bucket "vertical"
  // distinto (foto, no video — ver render/geometry.ts) y su propio nombre no
  // contiene "VERTICAL", así que el orden acá no genera ambigüedad real.
  if (
    normalized.includes('4X5') ||
    normalized.includes('4:5') ||
    normalized.includes('FOTO')
  ) {
    bucket = 'vertical_foto';
  } else if (normalized.includes('VERTICAL') || normalized.includes('9X16')) {
    bucket = 'vertical';
  } else if (
    normalized.includes('HORIZONTAL') ||
    normalized.includes('16X9')
  ) {
    bucket = 'horizontal';
  } else if (
    normalized.includes('CUADRADO') ||
    normalized.includes('SQUARE') ||
    normalized.includes('1X1')
  ) {
    bucket = 'square';
  }

  return { kind, bucket };
}
