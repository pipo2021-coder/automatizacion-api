// El documento de capas de un formato: una lista ordenada donde el índice 0
// es la capa de más abajo. Todo en coordenadas canónicas (canonical_width /
// canonical_height del formato) — el render escala al lienzo real, que
// depende de la resolución del archivo de entrada (ver geometry.ts).

export type TipoCapa =
  | 'imagen'
  | 'forma'
  | 'texto_fijo'
  | 'contenido'
  | 'titulo'
  | 'bajada'
  | 'chip';

export type ZonaAnchor = 'arriba' | 'abajo';
// OJO con el punto que ancla cada valor, porque NO es el mismo:
// - 'izquierda' y 'derecha' anclan a la CAJA de la capa (x y x+w).
// - 'centro' ancla a `x` a secas en modo simple (`x-text_w/2`), no al centro
//   de la caja. Es la convención heredada: en los formatos legacy `text_x`
//   ERA el punto central cuando el título salía centrado, y la migración lo
//   copió tal cual para conservar el render pixel a pixel (fase 1). En modo
//   placa, en cambio, 'centro' sí usa la caja (`zona-plate-layout.ts`).
// 'derecha' se agregó con la semántica de CAJA en los dos modos —es la
// única que se comporta igual en ambos— porque ningún documento la usaba
// todavía y unificar 'centro' cambiaría el render de las 9 páginas con
// titular centrado. Ver el comentario de `buildZonaSimple` en
// ffmpeg-command.ts.
export type ZonaAlign = 'izquierda' | 'centro' | 'derecha';
export type PlacaTipo = 'ninguna' | 'caja' | 'pildora';
export type ChipAnclaje = 'fija' | 'derecha';

export interface Efectos {
  sombra?: {
    dx: number;
    dy: number;
    desenfoque: number;
    color: string;
    alfa: number;
  };
  desenfoque?: number;
}

export type TipoTransicion = 'aparecer' | 'deslizar';
export type DireccionDeslizar = 'izquierda' | 'derecha' | 'arriba' | 'abajo';

export interface Transicion {
  tipo: TipoTransicion;
  // Solo con 'deslizar'. En un 'aparecer' se rechaza en vez de ignorarse:
  // aceptarlo en silencio guardaria un dato que el render no mira.
  desde?: DireccionDeslizar;
  retardo_ms: number;
  duracion_ms: number;
}

// `salida` se ancla al FINAL del clip, no al retardo. Sin tope superior de
// duracion a proposito: el largo del clip no se conoce al disenar, asi que el
// recorte vive en el render (recortar-animacion.ts), no en la validacion.
export interface Animacion {
  entrada?: Transicion;
  salida?: Transicion;
}

export interface CapaBase {
  id: string;
  nombre: string;
  visible: boolean;
  bloqueada: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  animacion?: Animacion;
  opacidad?: number;
  rotacion?: number;
  efectos?: Efectos;
}

export interface CapaImagen extends CapaBase {
  tipo: 'imagen';
  // Ruta tal cual se guarda hoy en franja_svg_path/logo_svg_path, leída con
  // readFile sin reescritura (ver Global Constraints).
  archivo: string;
  // Para una pieza .svg, x/y/w/h POSICIONAN y ESCALAN el arte — no lo
  // recortan, ni siquiera con `ajuste: 'contener'`. Si el contenido de la
  // pieza excede su propio viewBox (p.ej. un motivo decorativo pensado para
  // sangrar fuera del lienzo, como los círculos concéntricos del fondo de
  // RADAR ILLIMANI), ese excedente se ve igual dentro de la plancha en vez
  // de cortarse en el borde de la caja de la capa — incluida una caja más
  // chica que el lienzo completo (un logo, un ícono, una placa). No es un
  // descuido: resvg 2.6.2 panica (abort nativo del proceso, no una
  // excepción atrapable) al calcular el recorte por defecto contra ciertos
  // trazos reales así, y el recorte quedó desactivado a propósito para toda
  // pieza .svg (ver `plancha-svg.ts::embeberSvgAnidado`, `overflow`).
  ajuste: 'contener' | 'estirar';
}

export type Relleno =
  | { modo: 'solido'; color: string; alfa?: number }
  | {
      modo: 'degradado';
      angulo: number;
      stops: { offset: number; color: string; alfa?: number }[];
    };

export interface CapaForma extends CapaBase {
  tipo: 'forma';
  relleno: Relleno;
  radio?: number;
}

export interface CapaTextoFijo extends CapaBase {
  tipo: 'texto_fijo';
  texto: string;
  fuente: string;
  tamano: number;
  color: string;
  align: ZonaAlign;
}

export interface CapaContenido extends CapaBase {
  tipo: 'contenido';
  // 'contener' = scale+pad (criterio histórico a lienzo completo);
  // 'cubrir' = scale+crop (criterio de la ventana, ver ffmpeg-command.ts).
  ajuste: 'contener' | 'cubrir';
}

export interface ZonaTextoComun {
  fuente: string;
  tamano: number;
  color: string;
  lineas?: number;
  interlineado?: number;
  anchor: ZonaAnchor;
  align: ZonaAlign;
  placa?: PlacaTipo;
  placa_color?: string;
  placa_alfa?: number;
  placa_pad?: number;
  placa_alto?: number;
  halo?: boolean;
  halo_color?: string;
  halo_radio?: number;
  // El texto se pasa a mayúsculas ANTES de medirlo y envolverlo, no al
  // dibujarlo: en mayúsculas el mismo titular es más ancho y corta en otro
  // lado. Aplicado después, `/medir` y el editor mostrarían un corte de
  // línea que el render no produce — la divergencia editor-vs-render que
  // `/medir` existe para eliminar.
  mayusculas?: boolean;
  // Sombra NATIVA de drawtext (`shadowx`/`shadowy`/`shadowcolor`), la
  // hermana de `halo` (`borderw`/`bordercolor`). No tiene nada que ver con
  // `efectos.sombra` de las capas gráficas, que se dibuja en el SVG de la
  // plancha y sigue estando prohibida en texto: el desenfoque de esa sombra
  // exigiría rasterizar el texto aparte.
  sombra?: boolean;
  sombra_dx?: number;
  sombra_dy?: number;
  sombra_color?: string;
  // 0..255, mismo criterio que `placa_alfa` — no 0..1 como `opacidad`.
  sombra_alfa?: number;
}

export interface CapaTitulo extends CapaBase, ZonaTextoComun {
  tipo: 'titulo';
}

export interface CapaBajada extends CapaBase, ZonaTextoComun {
  tipo: 'bajada';
}

export interface CapaChip extends CapaBase, ZonaTextoComun {
  tipo: 'chip';
  pad_x?: number;
  // Un color (string), sin relación con el tipo `Relleno` de CapaForma (un
  // objeto sólido/degradado) — renombrado desde `relleno` a propósito: mismo
  // nombre, tipo distinto, y confuso para quien lee. Sin ambigüedad para el
  // compilador (los dos tipos de capa nunca se unifican), pero la fase 3 ata
  // un panel de propiedades polimórfico a estos nombres, que es el momento
  // en que muerde.
  relleno_color?: string;
  radio?: number;
  cola?: boolean;
  anclaje?: ChipAnclaje;
  margen?: number;
  // Separado de `w` a propósito: hoy chip_max_width ausente dispara un
  // fallback derivado del ancho del lienzo (render.service.ts). `w` es la
  // caja que ve el editor; `max_width` es el techo que ve el render, y solo
  // existe cuando estaba configurado.
  max_width?: number;
}

export type CapaGrafica = CapaImagen | CapaForma | CapaTextoFijo;
export type CapaTexto = CapaTitulo | CapaBajada | CapaChip;
export type Capa = CapaGrafica | CapaContenido | CapaTexto;

const TIPOS_GRAFICOS: TipoCapa[] = ['imagen', 'forma', 'texto_fijo'];
const TIPOS_TEXTO: TipoCapa[] = ['titulo', 'bajada', 'chip'];

export function esCapaGrafica(capa: Capa): capa is CapaGrafica {
  return TIPOS_GRAFICOS.includes(capa.tipo);
}

export function esCapaTexto(capa: Capa): capa is CapaTexto {
  return TIPOS_TEXTO.includes(capa.tipo);
}
