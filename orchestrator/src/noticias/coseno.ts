// Análogo al cosineSimilarity de trends, reimplementado acá: los proyectos
// no comparten código entre carpetas (regla de aislamiento).
export function similitudCoseno(a: number[], b: number[]): number {
  if (a.length !== b.length) {
    throw new Error(`Vectores de largo distinto: ${a.length} vs ${b.length}`);
  }
  let punto = 0;
  let normaA = 0;
  let normaB = 0;
  for (let i = 0; i < a.length; i++) {
    punto += a[i] * b[i];
    normaA += a[i] * a[i];
    normaB += b[i] * b[i];
  }
  if (normaA === 0 || normaB === 0) return 0;
  return punto / (Math.sqrt(normaA) * Math.sqrt(normaB));
}
