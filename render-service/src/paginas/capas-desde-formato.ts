// La pila de capas equivalente a un OverlayFormat "viejo" (3 SVG + ~40
// campos numéricos sueltos). Vive en su propio módulo, y no dentro del
// script de migración, porque tiene DOS consumidores con ciclos de vida
// distintos: el script que migró las 49 páginas una vez, y el módulo de
// administración de línea gráfica, que la usa en cada alta/edición de un
// formato — desde que se borró el camino legacy del render, un formato sin
// `capas` no se puede renderizar, así que producirlo es parte de crearlo.
// (Antes esto vivía en migrar-a-capas.ts, que arranca con `import
// "dotenv/config"` y abre una conexión a Mongo: no es algo que un service
// de Nest deba arrastrar a su grafo de imports solo para llamar a una
// función pura.)

import {
  Capa,
  CapaBase,
  ZonaAlign,
  ZonaAnchor,
} from '../render/capas/capa.types';
import { validarCapas } from '../render/capas/validar-capas';
import { OverlayFormat } from './paginas.schema';

// Alto de la caja de una zona de texto. NO es decorativo: el render ancla a
// UN borde (y+h con anchor 'abajo', y con 'arriba' — construir-pasos.ts),
// así que a cualquier escala ≠ 1 este valor participa del pixel final que
// se manda a FFmpeg. La migración lo elige para que, en espacio canónico,
// y+h reconstruya exacto el text_y histórico (anchor 'abajo') — es
// construir-pasos.ts el que tiene que redondear esa suma UNA sola vez sobre
// la capa sin escalar, no sumar y/h ya escalados por separado (ver
// zonaYExacta ahí — revisión de Task 9, Critical 1: redondear cada campo
// aparte y sumar diverge del histórico en ~24% de las alturas de entrada
// reales). Se estima con el presupuesto de líneas por el interlineado, que
// es lo que ocupa el bloque en la práctica.
function altoDeCaja(
  lineas: number,
  tamano: number,
  lh: number | undefined,
): number {
  return lineas * (lh ?? Math.round(tamano * 1.2));
}

function comun(
  id: string,
  nombre: string,
  x: number,
  y: number,
  w: number,
  h: number,
): CapaBase {
  return { id, nombre, visible: true, bloqueada: false, x, y, w, h };
}

// Función pura: toma un OverlayFormat (más la fuente/color de fallback de la
// página dueña) y devuelve la pila de capas equivalente. No toca Mongo, ni
// el filesystem, ni process.env — por eso es testeable sin infraestructura
// (Task 9, brief §Interfaces). El runner de más abajo es el único que habla
// con Mongo.
export function construirCapasDesdeFormato(
  format: OverlayFormat,
  fontPathPagina: string,
  fontColorPagina: string,
): Capa[] {
  const capas: Capa[] = [];
  const esVentana = format.aspect_ratio.startsWith('ventana_');
  const tieneRect =
    format.ventana_x !== undefined &&
    format.ventana_y !== undefined &&
    format.ventana_w !== undefined &&
    format.ventana_h !== undefined;

  // La capa de contenido va ABAJO DE TODO, incluso en los formatos ventana:
  // hoy el fondo de ventana va encima del video con un agujero transparente,
  // y esta migración es fiel al render actual. Que el modelo nuevo permita
  // ponerlo debajo es expresividad para diseños nuevos, no un cambio a
  // aplicar retroactivamente (spec §7.1).
  //
  // ajuste: EXACTO 'contener' quando el rect es el lienzo completo (x:0,
  // y:0, w:canonical_width, h:canonical_height) y 'cubrir' para el rect de
  // ventana — construirPasos decide scale+pad vs scale+crop a partir de
  // este campo, y decide "lienzo completo" comparando el rect contra
  // canonical_width/height EXACTO (construir-pasos.ts). Escribir cualquier
  // otra cosa acá (una aproximación, o 'cubrir' en el caso de lienzo
  // completo) hace que el render nuevo diverja del histórico.
  capas.push({
    ...comun(
      'contenido',
      'Video',
      esVentana && tieneRect ? format.ventana_x! : 0,
      esVentana && tieneRect ? format.ventana_y! : 0,
      esVentana && tieneRect ? format.ventana_w! : format.canonical_width,
      esVentana && tieneRect ? format.ventana_h! : format.canonical_height,
    ),
    tipo: 'contenido',
    ajuste: esVentana && tieneRect ? 'cubrir' : 'contener',
  });

  const lienzo = (id: string, nombre: string, archivo: string): Capa => ({
    ...comun(id, nombre, 0, 0, format.canonical_width, format.canonical_height),
    tipo: 'imagen',
    archivo,
    ajuste: 'contener',
  });

  capas.push(lienzo('fondo', 'Fondo', format.franja_svg_path));
  capas.push(lienzo('logo', 'Logo', format.logo_svg_path));
  if (format.credito_svg_path) {
    capas.push(lienzo('credito', 'Crédito', format.credito_svg_path));
  }

  // ---- Título ----
  const tituloAnchor: ZonaAnchor =
    format.title_anchor === 'arriba' ? 'arriba' : 'abajo';
  const tituloAlign: ZonaAlign =
    format.title_align === 'centro' ? 'centro' : 'izquierda';
  const tituloLineas = format.title_lineas ?? 2;
  // Cuando title_w SÍ viene declarado (caso ARQUETIPOS, la mayoría de los
  // formatos), el ancho escala igual que el legacy — round(title_w·scale)
  // de los dos lados — y coincide exacto.
  //
  // Cuando ESTÁ AUSENTE, esto deriva el ancho simétrico en espacio
  // canónico (canonical_width - 2*text_x) y construir-pasos.ts lo escala
  // como un campo más (round(w·scale)). El legacy en cambio escala primero
  // cada operando y resta después: canvas.width - 2*round(text_x·scale).
  // round(a)-2·round(b) no siempre es igual a round(a-2b) — medido: 1px de
  // diferencia en el techo de wrap (maxWidthPx) en ~50% de las alturas de
  // entrada reales (revisión de Task 9, Critical 2). Aceptado a propósito:
  // cerrarlo requeriría que construirPasos reconociera "caja simétrica" y
  // re-derivara el ancho a partir de x/canonicalWidth en vez de leer w
  // directo — resucitando la regla implícita de derivación simétrica que
  // el modelo de capas (spec §4.3) elimina adrede porque no valía para el
  // arquetipo 'pildoras'. Cambiar el modelo explícito de vuelta a uno
  // implícito para ganar paridad de píxel con código que se está borrando
  // es el trade-off equivocado — se documenta y se deja que la
  // comparación SSIM lo destape si algún día corre una línea de más.
  const tituloW = format.title_w ?? format.canonical_width - 2 * format.text_x;
  const tituloH = altoDeCaja(tituloLineas, format.font_size, format.title_lh);

  capas.push({
    ...comun(
      'titulo',
      'Título',
      format.text_x,
      tituloAnchor === 'abajo' ? format.text_y - tituloH : format.text_y,
      tituloW,
      tituloH,
    ),
    tipo: 'titulo',
    fuente: format.title_font_path ?? fontPathPagina,
    tamano: format.font_size,
    color: fontColorPagina,
    lineas: format.title_lineas,
    interlineado: format.title_lh,
    anchor: tituloAnchor,
    align: tituloAlign,
    placa: format.title_placa_tipo,
    placa_color: format.title_placa_color,
    placa_alfa: format.title_placa_alfa,
    placa_pad: format.title_placa_pad,
    placa_alto: format.title_placa_alto,
    halo: format.title_halo,
    halo_color: format.title_halo_color,
    halo_radio: format.title_halo_radio,
  });

  // ---- Bajada ----
  // Todo-o-nada, igual que render.service.ts: sin los 3 campos, hoy no se
  // dibuja, y migrada tampoco.
  if (
    format.subtitle_y !== undefined &&
    format.subtitle_font_size !== undefined &&
    format.subtitle_font_color !== undefined
  ) {
    const anchor: ZonaAnchor =
      format.subtitle_anchor === 'abajo' ? 'abajo' : 'arriba';
    const lineas = format.subtitle_lineas ?? 1;
    const h = altoDeCaja(lineas, format.subtitle_font_size, format.subtitle_lh);
    capas.push({
      ...comun(
        'bajada',
        'Bajada',
        format.text_x,
        anchor === 'abajo' ? format.subtitle_y - h : format.subtitle_y,
        format.subtitle_w ?? tituloW,
        h,
      ),
      tipo: 'bajada',
      fuente: format.subtitle_font_path ?? fontPathPagina,
      tamano: format.subtitle_font_size,
      color: format.subtitle_font_color,
      lineas: format.subtitle_lineas,
      interlineado: format.subtitle_lh,
      anchor,
      align: format.subtitle_align === 'centro' ? 'centro' : 'izquierda',
      placa: format.subtitle_placa_tipo,
      placa_color: format.subtitle_placa_color,
      placa_alfa: format.subtitle_placa_alfa,
      placa_pad: format.subtitle_placa_pad,
      placa_alto: format.subtitle_placa_alto,
      halo: format.subtitle_halo,
      halo_color: format.subtitle_halo_color,
      halo_radio: format.subtitle_halo_radio,
    });
  }

  // ---- Chip ----
  // Todo-o-nada, igual que render.service.ts. `h` reproduce el fallback
  // histórico `scaled.chipHPx ?? scaled.chipFontSizePx`: sin chip_h, la
  // altura cae al tamaño de fuente — construirPasos usa `h` directo como
  // `alturaPx`, sin ningún fallback propio.
  if (
    format.chip_y !== undefined &&
    format.chip_font_size !== undefined &&
    format.chip_font_color !== undefined
  ) {
    const h = format.chip_h ?? format.chip_font_size;
    capas.push({
      ...comun(
        'chip',
        'Chip',
        format.chip_x ?? 0,
        format.chip_y,
        format.chip_max_width ?? format.canonical_width - (format.chip_x ?? 0),
        h,
      ),
      tipo: 'chip',
      fuente: format.chip_font_path ?? fontPathPagina,
      tamano: format.chip_font_size,
      color: format.chip_font_color,
      anchor: 'arriba',
      align: 'izquierda',
      pad_x: format.chip_pad_x,
      relleno_color: format.chip_relleno,
      radio: format.chip_radio,
      cola: format.chip_cola,
      anclaje: format.chip_anclaje,
      margen: format.chip_margen,
      // Separado de `w`: `max_width` es el techo que ve construirPasos
      // (fallback propio cuando ausente, ver capa.types.ts) — solo se
      // escribe cuando el formato lo tenía configurado.
      max_width: format.chip_max_width,
    });
  }

  return capas;
}

export interface OpcionesSincronizacion {
  existeArchivo(ruta: string): boolean;
  // Formatos que NO hay que tocar (los que ya tienen pila, en la migración
  // idempotente). No entran ni al conteo ni a la validación.
  omitir?(formato: OverlayFormat): boolean;
}

export interface ResultadoSincronizacion {
  // Un string por formato que no validó, prefijado con su aspect_ratio.
  errores: string[];
  // Formatos a los que se les escribió la pila. Cero si hubo cualquier
  // error, por el todo-o-nada de abajo.
  escritos: number;
  // Formatos que se intentaron (los no omitidos) — para poder decir "0 de 7"
  // en vez de solo "falló".
  candidatos: number;
  // Formatos que NO se rearmaron porque su pila está editada a mano. No es
  // un error: es información que el llamador tiene que poder mostrar, si no
  // el operador sube un .zip, ve el logo nuevo en disco y no entiende por
  // qué el render no cambió.
  salteadosPorEdicion: string[];
}

// Cuando un script en bloque RECONSTRUYE `overlay_formats` desde cero
// (`importar-arquetipos.ts` arma un array de objetos planos nuevos a partir
// del paquete de diseño, no edita los que ya había), el objeto nuevo no
// puede saber por sí solo que el formato que va a reemplazar tenía la pila
// editada a mano — esa información vive en el documento viejo, y el nuevo
// se arma sin mirarlo. Sin este paso, la pila editada a mano se destruía
// ANTES de que el guard de `sincronizarCapasDeFormatos` (abajo) llegara
// siquiera a verla: el reemplazo entero del array pasa ANTES de esa llamada,
// así que el guard no tenía nada que saltear.
//
// Rechazar el formato entero acá bloquearía re-importar un paquete completo
// porque UN formato de UNA página se editó a mano en el medio — en cambio,
// esto deja que el script actualice los campos legacy y las rutas de SVG
// como siempre (título, franja, logo — lo que el paquete de diseño trae), y
// que el guard de `sincronizarCapasDeFormatos` saltee después el rearmado de
// la composición: el mismo trato que ya recibe el `.zip`.
export function arrastrarPilaEditada(
  nuevo: OverlayFormat,
  existente: OverlayFormat | undefined,
): OverlayFormat {
  if (!existente?.capas_editadas_en) return nuevo;
  return {
    ...nuevo,
    capas: existente.capas,
    capas_editadas_en: existente.capas_editadas_en,
  };
}

// Arma y valida la pila de TODOS los formatos de una página, y recién
// entonces las escribe: todo-o-nada. Una página con 6 formatos buenos y 1
// con un asset faltante no se guarda a medias — un formato con capas
// renderiza y uno sin capas responde 400, así que media página migrada es
// peor de diagnosticar que una página entera sin migrar. Arreglar el asset y
// volver a correr es idempotente.
//
// Vive acá, junto a `construirCapasDesdeFormato`, porque el par
// "construir + validar antes de persistir" lo necesitan los DOS scripts que
// escriben `overlay_formats` en bloque (`migrar-a-capas.ts` e
// `importar-arquetipos.ts`), y tener el par escrito dos veces es exactamente
// cómo `importar-arquetipos.ts` terminó pisando `capas` sin reescribirla. El
// módulo de administración de línea gráfica (`linea-grafica.service.ts`) ya
// no llama al par por separado tampoco — delega acá con un array de un solo
// elemento, mismo motivo: un tercer lugar con la misma lógica es la deriva
// que este comentario describe abajo.
//
// El chequeo de `capas_editadas_en` vive ACÁ ADENTRO, no en un `omitir` que
// cada llamador tenga que acordarse de pasar — es la propiedad de seguridad
// de toda la fase 2 (editor de línea gráfica, Task 1): con `omitir` del lado
// del llamador, olvidarse es silencioso, y es exactamente la clase de deriva
// que este módulo ya pagó tres veces (el stripper contra el inyector de
// atributos, las listas de campos de la migración, el conjunto de tipos de
// texto enumerado dos veces). Poniéndolo adentro, protege el único cuello de
// botella por donde se escribe una pila — sin que ningún llamador tenga que
// acordarse de nada — CON UNA CONDICIÓN: el formato que le llega tiene que
// seguir cargando su `capas_editadas_en`. `importar-arquetipos.ts` arma
// formatos nuevos que no lo cargan solos (ver `arrastrarPilaEditada` arriba,
// que es lo que se lo devuelve antes de llamar acá); `migrar-a-capas.ts` ni
// siquiera llega a este chequeo — su propio `omitir` (idempotencia de la
// migración) ya saltea cualquier formato con pila, editada a mano o no.
export function sincronizarCapasDeFormatos(
  formatos: OverlayFormat[],
  fontPathPagina: string,
  fontColorPagina: string,
  opts: OpcionesSincronizacion,
): ResultadoSincronizacion {
  const errores: string[] = [];
  const pendientes: { formato: OverlayFormat; capas: Capa[] }[] = [];
  const salteadosPorEdicion: string[] = [];

  for (const formato of formatos) {
    if (opts.omitir?.(formato)) continue;
    // Una pila editada a mano desde el editor (fase 3) no se rearma nunca
    // acá, ni siquiera si el formato vino tocado por un .zip nuevo: el .zip
    // sigue reemplazando los archivos en disco (eso pasa antes de llamar a
    // esta función), pero la composición ya calibrada a mano queda intacta.
    if (formato.capas_editadas_en) {
      salteadosPorEdicion.push(formato.aspect_ratio);
      continue;
    }
    const capas = construirCapasDesdeFormato(
      formato,
      fontPathPagina,
      fontColorPagina,
    );
    const problemas = validarCapas(capas, {
      existeArchivo: opts.existeArchivo,
    });
    if (problemas.length > 0) {
      errores.push(`${formato.aspect_ratio}: ${problemas.join(' | ')}`);
      continue;
    }
    pendientes.push({ formato, capas });
  }

  if (errores.length > 0) {
    return {
      errores,
      escritos: 0,
      candidatos: pendientes.length + errores.length,
      salteadosPorEdicion,
    };
  }

  for (const { formato, capas } of pendientes) {
    formato.capas = capas;
  }
  return {
    errores,
    escritos: pendientes.length,
    candidatos: pendientes.length,
    salteadosPorEdicion,
  };
}
