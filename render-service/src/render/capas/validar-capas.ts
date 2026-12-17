import { Capa, esCapaGrafica, esCapaTexto, Transicion } from './capa.types';

export interface ContextoValidacion {
  // Inyectado en vez de tocar `fs` acá: mantiene la función pura y
  // testeable, y deja que el llamador decida contra qué filesystem valida.
  existeArchivo(ruta: string): boolean;
}

export function validarCapas(capas: Capa[], ctx: ContextoValidacion): string[] {
  const errores: string[] = [];

  const contenidos = capas.filter((c) => c.tipo === 'contenido');
  if (contenidos.length !== 1) {
    errores.push(
      `La pila debe tener exactamente una capa de contenido (tiene ${contenidos.length}).`,
    );
  }

  // NO se exige una capa `titulo`. Un diseño puede legítimamente no tener
  // zona de titular — una placa que es solo logo y video, por ejemplo — y el
  // render lo soporta sin cambios: `construir-pasos.ts` recorre las capas que
  // EXISTEN, así que sin una `titulo` simplemente no emite ese paso, igual
  // que `bajada` cuando el trabajo no trae subtítulo. Exigirla era una regla
  // más estricta que el renderizador, y el editor de capas (fase 3) la
  // convertía en una capa imborrable sin motivo técnico.
  //
  // Consecuencia aceptada: si un trabajo manda titular y el formato no tiene
  // dónde ponerlo, ese texto no se dibuja. Es una decisión explícita de quien
  // arma la pila, no un fallo silencioso del sistema.

  const vistos = new Set<string>();
  for (const capa of capas) {
    if (vistos.has(capa.id)) {
      errores.push(`Hay más de una capa con el id duplicado "${capa.id}".`);
    }
    vistos.add(capa.id);

    // La animacion SI va en capas de texto dinamico (a diferencia de los
    // efectos, ver abajo): `drawtext` sabe interpolar alpha/x/y con el
    // tiempo. Las dos reglas se parecen y son opuestas, por eso cada mensaje
    // dice cual es cual.
    const animacion = capa.animacion;
    if (animacion !== undefined) {
      if (capa.tipo === 'contenido') {
        errores.push(
          `La capa "${capa.nombre}" es la de contenido y no se puede animar: es el video del usuario, no un adorno.`,
        );
      }

      const transiciones: [string, Transicion | undefined][] = [
        ['entrada', animacion.entrada],
        ['salida', animacion.salida],
      ];

      for (const [cual, transicion] of transiciones) {
        if (!transicion) continue;

        if (transicion.tipo === 'deslizar' && !transicion.desde) {
          errores.push(
            `La ${cual} de la capa "${capa.nombre}" es "deslizar" y necesita "desde".`,
          );
        }
        if (transicion.tipo === 'aparecer' && transicion.desde) {
          errores.push(
            `La ${cual} de la capa "${capa.nombre}" es "aparecer" y no admite "desde".`,
          );
        }
        if (!(transicion.duracion_ms > 0)) {
          errores.push(
            `La ${cual} de la capa "${capa.nombre}" necesita una duración mayor a cero.`,
          );
        }
        if (!(transicion.retardo_ms >= 0)) {
          errores.push(
            `El retardo de la ${cual} de la capa "${capa.nombre}" no puede ser negativo.`,
          );
        }
      }
    }

    // Los efectos (sombra, desenfoque) existen en CapaBase para las capas
    // gráficas (imagen, forma, texto_fijo), pero el render de capas de texto
    // (título, bajada, chip) no los aplica. Para texto, el campo equivalente
    // es `halo` que SÍ se soporta. Aceptar efectos en silencio sería guardar
    // un documento que no hace lo que dice.
    //
    // El conjunto de tipos de texto sale de `esCapaTexto` (capa.types.ts),
    // no de una lista repetida acá: enumerar el mismo conjunto en dos
    // lugares ya se pagó dos veces en esta fase (ATRIBUTOS_IMPUESTOS, que
    // dejó pasar un bug real, y las listas de campos de la migración). Con
    // la lista inline, un tipo de texto nuevo se saltea esta regla sin que
    // nada lo avise.
    if (
      esCapaTexto(capa) &&
      (capa as { efectos?: unknown }).efectos !== undefined
    ) {
      errores.push(
        `La capa de texto "${capa.nombre}" tiene efectos, pero solo las capas gráficas los renderizan. Para texto, usa el campo "halo" en su lugar.`,
      );
    }

    // `opacidad` y `rotacion` viven en CapaBase —o sea, en TODAS las capas—
    // pero su único consumidor es `plancha-svg.ts`, que solo ve capas
    // gráficas. Una `titulo` con `opacidad: 0.5` (o el contenido rotado)
    // valida, se guarda y no hace absolutamente nada. Es el mismo agujero
    // que ya cierran las reglas de `animacion` y de `efectos` en texto: el
    // documento tiene que decir lo que el render hace.
    if (!esCapaGrafica(capa)) {
      // `opacidad` SÍ se aplica en texto desde que `drawtext` la recibe por
      // `:alpha` (el mismo parámetro que ya usaba la animación). Sigue
      // prohibida en `contenido`, que no pasa por drawtext ni por la
      // plancha: ahí seguiría siendo un campo que se guarda y no hace nada.
      if (capa.opacidad !== undefined && !esCapaTexto(capa)) {
        errores.push(
          `La capa "${capa.nombre}" tiene opacidad, pero solo las capas gráficas (imagen, forma, texto fijo) y las de texto la aplican.`,
        );
      }
      if (capa.rotacion !== undefined) {
        errores.push(
          `La capa "${capa.nombre}" tiene rotación, pero solo las capas gráficas (imagen, forma, texto fijo) la aplican.`,
        );
      }
    }

    // Una capa de contenido oculta no tiene sentido: si el usuario la marca
    // invisible, planificarTramos la salta (ignorar), y buildFfmpegArgs falla
    // porque no encuentra un paso de contenido. Es mejor atrapar el error acá
    // en validación que dejar que tire un error críptico en render.
    if (capa.tipo === 'contenido' && !capa.visible) {
      errores.push(
        `La capa de contenido "${capa.nombre}" no se puede ocultar.`,
      );
    }

    if (capa.tipo === 'imagen' && !ctx.existeArchivo(capa.archivo)) {
      errores.push(
        `La capa "${capa.nombre}" referencia un archivo que no existe: ${capa.archivo}`,
      );
    }

    if (capa.tipo === 'forma' && capa.relleno.modo === 'degradado') {
      const stops = capa.relleno.stops;

      if (stops.length < 2 || stops.length > 8) {
        errores.push(
          `El degradado de la capa "${capa.nombre}" necesita entre 2 y 8 paradas (tiene ${stops.length}).`,
        );
      }

      if (stops.some((s) => s.offset < 0 || s.offset > 1)) {
        errores.push(
          `El degradado de la capa "${capa.nombre}" tiene una parada con el offset fuera de rango: tiene que estar entre 0 y 1.`,
        );
      }

      // El orden se VALIDA, no se corrige: un SVG dibuja las paradas en el
      // orden del documento, así que unas descendentes producen un degradado
      // equivocado sin ningún error. Ordenarlas en silencio escondería el
      // error de quien las mandó mal — mismo criterio que el resto del
      // validador (efectos en capas de texto, `desde` en un `aparecer`).
      const ascendente = stops.every(
        (s, i) => i === 0 || stops[i - 1].offset < s.offset,
      );
      if (!ascendente) {
        errores.push(
          `Las paradas del degradado de la capa "${capa.nombre}" tienen que venir en orden ascendente por offset.`,
        );
      }
    }

    if (
      (capa.tipo === 'texto_fijo' || !esCapaGrafica(capa)) &&
      'fuente' in capa &&
      !ctx.existeArchivo(capa.fuente)
    ) {
      errores.push(
        `La capa "${capa.nombre}" referencia una fuente que no existe: ${capa.fuente}`,
      );
    }
  }

  return errores;
}
