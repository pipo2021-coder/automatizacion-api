import { departamentosHermanos, regionesDelGrupo, RegionNoticia } from './regiones';

export const CUPO_REGIONAL = 3;
export const CUPO_NACIONAL = 10;

// Piso de alcance: un hecho que cubrió un solo medio igual se publica, pero en
// pocas páginas.
export const ALCANCE_MINIMO = 3;
// Techo de red para una noticia nacional. En 1 está DESACTIVADO por decisión
// de producto (2026-07-29): si un hecho lo cubrieron muchos medios, va a todas
// las páginas — la variedad entre sitios la aporta la curva de cobertura (los
// hechos de cobertura parcial siguen llegando a subconjuntos rotados por carga
// reciente), no un recorte sobre los hechos más importantes. Un valor < 1
// (p.ej. 0.8) lo reactiva.
export const TECHO_NACIONAL_RATIO = 1;
// Lo internacional ('mundo') no es noticia local de ningún sitio de la red:
// llega a pocas páginas por más cobertura que tenga en los medios.
export const ALCANCE_MAXIMO_INTERNACIONAL = 4;

// Fracción de las fuentes activas a partir de la cual un hecho se considera
// "lo cubrió todo el mundo" y llega a toda la red. Calibrada para que, con las
// 14 fuentes activas de hoy, una cobertura de 6 medios caiga justo en 10
// páginas: el cupo nacional fijo que este cálculo reemplaza.
export const FRACCION_COBERTURA_TOTAL = 0.55;

/**
 * Cuántas páginas publican un hecho, en función de cuántos medios lo
 * cubrieron. Un cupo fijo trata igual a un hecho que levantaron 8 medios que a
 * una nota suelta; la cobertura es la única señal de importancia que el
 * sistema tiene sin intervención humana.
 *
 * Interpola entre ALCANCE_MINIMO (un solo medio) y toda la red (cobertura >=
 * 60% de las fuentes activas). Los dos extremos se ajustan solos al crecer la
 * red o la cantidad de fuentes: con 14 fuentes y 13 páginas da 3 → 13, y una
 * cobertura de 6 medios cae justo en 10, el cupo fijo que había antes.
 */
// Única fuente de verdad del umbral "lo cubrió todo el mundo" — lo usan tanto
// la curva de alcance como esCoberturaTotal; si viven como fórmulas copiadas,
// divergen en silencio (hallazgo de review 2026-07-30).
export function umbralCoberturaTotal(fuentesActivas: number): number {
  return Math.max(2, Math.ceil(fuentesActivas * FRACCION_COBERTURA_TOTAL));
}

// "Lo cubrió todo el mundo": mismo umbral que usa la curva de alcance para
// llegar a toda la red. A partir de acá una noticia REGIONAL también rompe el
// tope de su macro-región (decisión de producto 2026-07-30) — la macro limita
// solo a las de cobertura media/baja.
export function esCoberturaTotal(cobertura: number, fuentesActivas: number): boolean {
  return cobertura >= umbralCoberturaTotal(fuentesActivas);
}

export function alcancePorCobertura(
  cobertura: number,
  fuentesActivas: number,
  elegibles: number,
  opciones: { esNacional?: boolean; esInternacional?: boolean } = {},
): number {
  if (elegibles <= ALCANCE_MINIMO) return elegibles;
  const umbral = umbralCoberturaTotal(fuentesActivas);
  const avance = Math.min(1, Math.max(0, (cobertura - 1) / (umbral - 1)));
  const porCobertura = Math.round(ALCANCE_MINIMO + (elegibles - ALCANCE_MINIMO) * avance);

  let techo = elegibles;
  if (opciones.esInternacional) {
    techo = Math.min(techo, ALCANCE_MAXIMO_INTERNACIONAL);
  } else if (opciones.esNacional) {
    techo = Math.min(techo, Math.max(ALCANCE_MINIMO, Math.floor(elegibles * TECHO_NACIONAL_RATIO)));
  }
  return Math.max(1, Math.min(porCobertura, techo));
}

// Histórico: acá vivía la normalización 'El Alto' → 'La Paz'. Desde el
// 2026-07-30 El Alto es región propia (ver REGIONES_NOTICIA) — la tabla
// queda vacía a propósito como punto de extensión si aparece otra ciudad
// con páginas dedicadas que todavía no sea región.
export const CIUDAD_A_DEPARTAMENTO: Record<string, string> = {};

export function regionDePagina(region: string | undefined): string | undefined {
  if (!region) return undefined;
  return CIUDAD_A_DEPARTAMENTO[region] ?? region;
}

export interface OpcionesSeleccion {
  // Alcance ya calculado (ver alcancePorCobertura). Sin esto cae al cupo fijo.
  cupo?: number;
  // Notas que cada página publicó en las últimas horas, por id. Las que menos
  // publicaron van primero: el azar puro, sin memoria, deja páginas con 7
  // notas y otras con 3 en la misma jornada (visto en producción).
  publicacionesRecientes?: Map<string, number>;
  // Páginas donde este hecho YA salió — para ampliar sin repetir.
  excluir?: Set<string>;
  // Cobertura plena (ver esCoberturaTotal): la noticia regional sale de su
  // macro y puede llegar a toda la red — región primero, macro después, resto
  // al final.
  coberturaTotal?: boolean;
  rng?: () => number;
}


// Candidatas de una noticia departamental en dos tiers: las páginas de SU
// región — o de su grupo regional, ver GRUPOS_REGION: La Paz y El Alto
// comparten plaza — (primarias) y las del resto de su macro-región (hermanas,
// ver MACRO_REGIONES). Las hermanas solo aportan el desborde — fallback cuando
// la región no tiene páginas y ampliación cuando la cobertura pide más alcance
// del que la región tiene; nunca compiten con las primarias ni se cruza de
// macro (una noticia de Oruro jamás cae en Pando).
export function elegiblesConMacro<T extends { region?: string }>(
  regionNoticia: RegionNoticia,
  paginas: T[],
): { primarias: T[]; hermanas: T[] } {
  if (regionNoticia === 'nacional') {
    return { primarias: [...paginas], hermanas: [] };
  }
  const grupo = regionesDelGrupo(regionNoticia);
  const hermanos = departamentosHermanos(regionNoticia).filter((d) => !grupo.includes(d));
  const primarias: T[] = [];
  const hermanas: T[] = [];
  for (const pagina of paginas) {
    const region = regionDePagina(pagina.region);
    if (region && grupo.includes(region)) {
      primarias.push(pagina);
    } else if (region && hermanos.includes(region)) {
      hermanas.push(pagina);
    }
  }
  return { primarias, hermanas };
}

export function seleccionarPaginas<T extends { _id?: unknown; region?: string }>(
  regionNoticia: RegionNoticia,
  paginas: T[],
  opciones: OpcionesSeleccion = {},
): T[] {
  const { publicacionesRecientes, excluir, rng = Math.random } = opciones;
  const esNacional = regionNoticia === 'nacional';
  const { primarias, hermanas } = elegiblesConMacro(regionNoticia, paginas);

  // Cada tier se baraja y balancea POR SEPARADO: el orden entre tiers es
  // fijo (primarias siempre antes), el orden dentro de cada tier lo deciden
  // la carga reciente y el azar, igual que siempre.
  const ordenarTier = (tier: T[]): T[] => {
    const candidatas = tier.filter((p) => !excluir?.has(String(p._id)));
    // Fisher-Yates con rng inyectable (determinista en tests). Sigue siendo el
    // desempate: entre páginas con la misma carga reciente, la elección es al azar.
    for (let i = candidatas.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [candidatas[i], candidatas[j]] = [candidatas[j], candidatas[i]];
    }
    if (publicacionesRecientes) {
      // sort() de JS es estable, así que el barajado previo se conserva dentro
      // de cada nivel de carga.
      candidatas.sort(
        (a, b) =>
          (publicacionesRecientes.get(String(a._id)) ?? 0) -
          (publicacionesRecientes.get(String(b._id)) ?? 0),
      );
    }
    return candidatas;
  };

  let ordenadas: T[];
  if (esNacional) {
    ordenadas = ordenarTier(primarias);
  } else {
    ordenadas = [...ordenarTier(primarias), ...ordenarTier(hermanas)];
    if (opciones.coberturaTotal) {
      // Cobertura plena: el resto de la red entra como tercer tier.
      const yaIncluidas = new Set([...primarias, ...hermanas]);
      const resto = paginas.filter((p) => !yaIncluidas.has(p));
      ordenadas = [...ordenadas, ...ordenarTier(resto)];
    }
  }

  const cupo = opciones.cupo ?? (esNacional ? CUPO_NACIONAL : CUPO_REGIONAL);
  return ordenadas.slice(0, Math.max(0, cupo));
}
