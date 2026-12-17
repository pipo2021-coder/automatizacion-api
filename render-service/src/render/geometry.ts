export type AspectRatioBucket =
  | 'vertical'
  | 'horizontal'
  | 'square'
  | 'vertical_foto'
  | 'ventana_horizontal'
  | 'ventana_square'
  | 'ventana_foto';

// Espejo en runtime del tipo de arriba — un `type` no existe en runtime, así
// que no hay forma de derivar esta lista automáticamente. Vive PEGADA a la
// declaración del tipo (mismo archivo, línea siguiente) para que agregar o
// sacar un bucket sea un solo lugar a tocar. Es la fuente de verdad de los
// SIETE buckets — `capas.controller.ts` valida el `:formato` de la API de
// capas contra esta lista, a propósito distinta de `FORMATOS_VALIDOS` de
// `linea-grafica.controller.ts` (que solo cubre los 4 buckets físicos que
// produce el clasificador del .zip: el editor de capas opera también sobre
// los 3 `ventana_*`, que ese clasificador nunca produce).
export const ASPECT_RATIO_BUCKETS: readonly AspectRatioBucket[] = [
  'vertical',
  'horizontal',
  'square',
  'vertical_foto',
  'ventana_horizontal',
  'ventana_square',
  'ventana_foto',
];

// Partial: los 3 buckets ventana_* no tienen relación de aspect ratio propia
// — son puramente formatos de render (ver VENTANA_BUCKET_FOR más abajo),
// nunca deberían tener una entrada acá ni ser devueltos por
// classifyAspectRatio.
const BUCKET_RATIOS: Partial<Record<AspectRatioBucket, number>> = {
  vertical: 9 / 16,
  square: 1,
  horizontal: 16 / 9,
  // Formato "foto" 4:5 (distinto del 9:16 de video) — ver
  // REGLAS-TRANSVERSALES.md de NUEVAS/Polimatia §2, que separa video
  // (9:16, 16:9) de foto (4:5, 1:1) como tratamientos editoriales
  // distintos. Antes de esto, un input 4:5 real cayía en 'square' por
  // ser el bucket log-más-cercano (ver geometry.spec.ts).
  vertical_foto: 4 / 5,
};

// Los 3 buckets `ventana_*` no tienen relación de aspect ratio propia — son
// puramente formatos de render, nunca resultado de clasificar el archivo de
// origen (por eso no están en BUCKET_RATIOS ni classifyAspectRatio los
// devuelve jamás). Se resuelven acá: si el trabajo pide modo_render:
// 'ventana', este mapeo traduce el bucket físico real del archivo al bucket
// de render que corresponde. `vertical` no tiene entrada — ya es vertical,
// no hay nada que forzar.
export const VENTANA_BUCKET_FOR: Partial<
  Record<AspectRatioBucket, AspectRatioBucket>
> = {
  horizontal: 'ventana_horizontal',
  square: 'ventana_square',
  vertical_foto: 'ventana_foto',
};

export function classifyAspectRatio(
  width: number,
  height: number,
): AspectRatioBucket {
  const ratio = width / height;
  let bestBucket: AspectRatioBucket = 'vertical';
  let bestDistance = Infinity;

  (Object.keys(BUCKET_RATIOS) as AspectRatioBucket[]).forEach((bucket) => {
    // Non-null: bucket viene de Object.keys(BUCKET_RATIOS), así que la
    // entrada siempre existe pese al tipo Partial.
    const distance = Math.abs(
      Math.log(ratio) - Math.log(BUCKET_RATIOS[bucket]!),
    );
    if (distance < bestDistance) {
      bestDistance = distance;
      bestBucket = bucket;
    }
  });

  return bestBucket;
}

export interface RenderCanvas {
  width: number;
  height: number;
}

export function resolveRenderCanvas(
  format: { canonical_width: number; canonical_height: number },
  frameHeight: number,
): RenderCanvas {
  const targetAspect = format.canonical_width / format.canonical_height;
  const rawWidth = frameHeight * targetAspect;
  return {
    // FFmpeg's default .mp4 output (libx264 + yuv420p) requires even
    // dimensions on both axes; round to the nearest even integer instead of
    // a plain Math.round, which can yield an odd value.
    width: 2 * Math.round(rawWidth / 2),
    height: 2 * Math.round(frameHeight / 2),
  };
}
