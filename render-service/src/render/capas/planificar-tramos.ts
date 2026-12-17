import {
  Capa,
  CapaContenido,
  CapaGrafica,
  CapaTexto,
  esCapaGrafica,
} from './capa.types';

// Un tramo es una unidad que el pipeline de FFmpeg sabe consumir: una
// plancha (un PNG de lienzo completo → un overlay), el contenido (el input
// de video/foto) o una zona de texto (un drawtext, posiblemente con placas).
export type Tramo =
  | { tipo: 'plancha'; capas: CapaGrafica[] }
  | { tipo: 'contenido'; capa: CapaContenido }
  | { tipo: 'texto'; capa: CapaTexto }
  // Una capa grafica con animacion no se puede fundir en una plancha: entra
  // al filtergraph como input propio para que `fade`/`overlay` la muevan en
  // el tiempo.
  | { tipo: 'animada'; capa: CapaGrafica };

export interface PlanificarTramosOptions {
  // En un render de foto la animacion se ignora entera (spec §3.5), asi que
  // una capa animada vuelve a ser una grafica cualquiera y se funde con sus
  // vecinas. Una imagen fija no tiene linea de tiempo.
  esImagen: boolean;
}

// Recorre la pila de abajo hacia arriba y agrupa las capas gráficas
// contiguas. Cortan el grupo: la capa de contenido y cada capa de texto
// dinámico — son las dos cosas que no se pueden pre-rasterizar, porque una
// es el archivo de entrada y la otra cambia en cada render.
//
// Una capa invisible se saltea SIN cortar el grupo: apagar el ojo de una
// capa en el editor no debería partir una plancha en dos y encarecer el
// render.
export function planificarTramos(
  capas: Capa[],
  opts: PlanificarTramosOptions,
): Tramo[] {
  const tramos: Tramo[] = [];
  let acumuladas: CapaGrafica[] = [];

  const cerrarPlancha = (): void => {
    if (acumuladas.length > 0) {
      tramos.push({ tipo: 'plancha', capas: acumuladas });
      acumuladas = [];
    }
  };

  for (const capa of capas) {
    if (!capa.visible) continue;

    if (esCapaGrafica(capa)) {
      const animada = !opts.esImagen && capa.animacion !== undefined;
      if (!animada) {
        acumuladas.push(capa);
        continue;
      }
      cerrarPlancha();
      tramos.push({ tipo: 'animada', capa });
      continue;
    }

    cerrarPlancha();
    if (capa.tipo === 'contenido') {
      tramos.push({ tipo: 'contenido', capa });
    } else {
      tramos.push({ tipo: 'texto', capa });
    }
  }

  cerrarPlancha();
  return tramos;
}
