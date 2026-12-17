// El Alto es región propia (pedido de producto 2026-07-30): tiene páginas
// dedicadas en la red y sus hechos no deben diluirse en "La Paz" —
// administrativamente es parte del departamento, editorialmente no.
export const REGIONES_NOTICIA = [
  'La Paz', 'El Alto', 'Santa Cruz', 'Cochabamba', 'Oruro', 'Potosí',
  'Chuquisaca', 'Tarija', 'Beni', 'Pando', 'nacional',
] as const;

export type RegionNoticia = (typeof REGIONES_NOTICIA)[number];

export function esRegionValida(valor: unknown): valor is RegionNoticia {
  return typeof valor === 'string' && (REGIONES_NOTICIA as readonly string[]).includes(valor);
}

// Macro-regiones de la red (decisión de producto 2026-07-30): la expansión de
// una noticia departamental sale de acá — una noticia de Oruro puede llegar a
// La Paz/Potosí (occidente) pero jamás a Pando (oriente).
export const MACRO_REGIONES: Record<string, string[]> = {
  occidente: ['La Paz', 'El Alto', 'Oruro', 'Potosí'],
  valles: ['Cochabamba', 'Tarija', 'Chuquisaca'],
  oriente: ['Santa Cruz', 'Pando', 'Beni'],
};

// Los otros departamentos de la macro-región de `depto` (sin incluirlo).
// 'nacional' o un valor desconocido no pertenecen a ninguna macro → [].
export function departamentosHermanos(depto: string): string[] {
  for (const grupo of Object.values(MACRO_REGIONES)) {
    if (grupo.includes(depto)) {
      return grupo.filter((d) => d !== depto);
    }
  }
  return [];
}

// Regiones que comparten tier primario en la selección de páginas (pedido de
// producto 2026-07-30, mismo día que El Alto se volvió región propia): medido
// en producción, casi ningún hecho salía clasificado "El Alto" (1 en 516 — la
// red no tiene fuentes paceñas/alteñas que den la pista region_fuente y el
// clasificador escora a "nacional"), así que sus 2 páginas vivían solo del
// pool nacional. La Paz y El Alto son una sola plaza editorial: la noticia de
// cualquiera de las dos llega a las páginas de ambas como primarias. La región
// sigue siendo distinta para clasificar/auditar — el grupo aplica SOLO al
// reparto.
export const GRUPOS_REGION: string[][] = [['La Paz', 'El Alto']];

// El tier primario de `region`: su grupo si pertenece a uno, si no ella sola.
export function regionesDelGrupo(region: string): string[] {
  for (const grupo of GRUPOS_REGION) {
    if (grupo.includes(region)) return grupo;
  }
  return [region];
}
