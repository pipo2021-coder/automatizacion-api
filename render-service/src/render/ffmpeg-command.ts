import { VideoEncoder } from './gpu-encoder';

export interface HaloOptions {
  color: string;
  radioPx: number;
}

// La sombra NATIVA de drawtext, hermana del halo: `borderw`/`bordercolor`
// tienen al lado `shadowx`/`shadowy`/`shadowcolor` en el mismo filtro. Nada
// que ver con `efectos.sombra` de las capas gráficas, que se dibuja en el
// SVG de la plancha (con desenfoque) y sigue prohibida en texto.
//
// `color` ya viene con su alfa incorporado si corresponde (`#000000@0.6`,
// sintaxis de color de FFmpeg) — igual que `fontColor`, este módulo no
// compone colores.
export interface SombraTextoOptions {
  dxPx: number;
  dyPx: number;
  color: string;
}

// Una línea ya wrappeada, con su propia placa (caja o píldora) dibujada
// debajo — ver plate-svg.ts. placaAltoPx es el alto REAL del PNG ya
// rasterizado (incluye la colita si la tiene, ver BuiltPlate.height en
// plate-svg.ts) — se usa tal cual para el overlay; el centrado vertical del
// texto usa por separado el alto "lógico" de la placa (sin colita), que el
// llamador ya tuvo en cuenta al calcular placaYPx/textYCentroAltoPx.
export interface PlacaLineaOptions {
  textFilePath: string;
  textXPx: number;
  placaPngPath: string;
  placaXPx: number;
  placaYPx: number;
  // Alto "lógico" de la placa (sin colita) — el texto se centra dentro de
  // este alto con el truco nativo de text_h, no con una estimación de Node.
  placaAltoPx: number;
}

// Común a título y bajada. Dos modos, mutuamente excluyentes:
// - simple: un único drawtext (posiblemente multilínea vía \n en el
//   archivo), comportamiento históricamente ya soportado.
// - placa: un drawtext por línea, cada uno sobre su propia placa — ver
//   PlacaLineaOptions. Reemplaza por completo al modo simple cuando viene.
export interface ZonaTextoOptions {
  fontFilePath: string;
  fontColor: string;
  fontSizePx: number;
  // true = comportamiento histórico (y-text_h, el bloque crece hacia
  // arriba). false = nuevo (y directo, el bloque crece hacia abajo) — ver
  // paginas.schema.ts::title_anchor. Solo aplica al modo simple: en modo
  // placa el layout de líneas ya viene resuelto top-down (ver
  // zona-plate-layout.ts), no hay bloque que anclar.
  anchorAbajo: boolean;
  // 'centro' reusa el truco ya existente de x-text_w/2; 'derecha' es
  // x-text_w. Ausente = izquierda (comportamiento histórico). Solo aplica al
  // modo simple — en modo placa el centrado ya está resuelto en
  // textXPx/placaXPx.
  //
  // En los dos casos `xPx` es el PUNTO DE ANCLAJE, no el borde izquierdo de
  // la caja: quien llama (zona-texto-builder) ya lo resolvió sabiendo el
  // ancho de la zona. Acá no se conoce la caja y no se puede derivar.
  align?: 'centro' | 'derecha';
  halo?: HaloOptions;
  sombra?: SombraTextoOptions;
  // Opacidad ESTÁTICA del texto (0..1). Se multiplica con el alpha de la
  // animación si las dos están: son dos cosas distintas (un texto al 50%
  // que además aparece con un fundido tiene que terminar en 50%, no en
  // 100%).
  opacidad?: number;
  // Modo simple.
  textFilePath?: string;
  xPx?: number;
  yPx?: number;
  // Modo placa — si viene (y no está vacío), reemplaza al modo simple.
  placaLineas?: PlacaLineaOptions[];
  // Animación ya resuelta. El texto dinámico NO pasa por `overlay`, así que
  // no puede llevar un `fade` delante: `drawtext` anima con su propia
  // expresión de `alpha`, y la posición se desplaza sumándole un offset a la
  // x/y YA RESUELTA — nunca recalculándola. El wrap, el achique de fuente y
  // el anclaje por abajo ya corrieron antes y no se tocan.
  animacion?: AnimacionZona;
}

export interface AnimacionZona {
  alpha?: string;
  offsetX: string;
  offsetY: string;
  // Fades para el PNG de cada placa: una placa es un input propio, así que
  // se funde como cualquier otra imagen. Sin esto, en un `aparecer` el texto
  // se desvanecería y su placa quedaría fija.
  filtrosPlaca: string[];
}

export interface ChipDrawtextOptions {
  textFilePath: string;
  // x del TEXTO ya resuelto (borde izquierdo real del glifo, no requiere
  // -text_w/2) — el llamador ya lo calculó considerando anclaje/placa/pad.
  xPx: number;
  fontFilePath: string;
  fontColor: string;
  fontSizePx: number;
  // Alto de la zona del chip (con o sin placa visible) — el texto se
  // centra dentro con el mismo truco nativo de text_h que las placas de
  // título/bajada: y = topYPx + (alturaPx-text_h)/2.
  topYPx: number;
  alturaPx: number;
  // Ausente = sin placa visible (caso 'tarjeta': chip de solo texto).
  placaPngPath?: string;
  placaXPx?: number;
  placaYPx?: number;
  // Mismo drawtext que título/bajada, así que la sombra nativa y la opacidad
  // estática valen igual acá. El chip no tiene animación propia (no pasa por
  // `animacionDeZona`), por eso `argsAlpha` recibe `undefined` de expresión.
  sombra?: SombraTextoOptions;
  opacidad?: number;
}

// Un paso es una capa ya compilada, lista para el filtergraph: una plancha
// (PNG de lienzo completo), el contenido (el input de video/foto) o una zona
// de texto. Van en orden Z, de abajo hacia arriba — el orden de la pila del
// editor, sin traducción.
export type PasoRender =
  | { tipo: 'plancha'; pngPath: string }
  | {
      tipo: 'contenido';
      ventana?: { x: number; y: number; w: number; h: number };
      // 'contener' (scale+pad, letterbox) o 'cubrir' (scale+crop) — ver
      // CapaContenido.ajuste en capa.types.ts.
      //
      // Opcional en el TIPO, pero en producción siempre viene: su único
      // productor es `construir-pasos.ts`, que lo copia de
      // `CapaContenido.ajuste`, que es un campo requerido. El camino legacy
      // de render.service.ts —el que no lo seteaba nunca— está borrado, así
      // que el `??` de `buildBaseLayer` solo lo alcanzan los tests que
      // arman pasos a mano. Se conserva opcional porque el default que
      // aplica (cubrir con ventana, contener sin ella) es el criterio
      // histórico correcto para un caller que no sepa de `ajuste`; si algún
      // día se vuelve requerido, hay que actualizar los ~20 pasos armados a
      // mano en ffmpeg-command.spec.ts.
      ajuste?: 'contener' | 'cubrir';
    }
  // Una capa animada: su plancha de una sola capa mas los filtros de opacidad
  // y las expresiones de posicion ya resueltas por `expresiones-animacion.ts`.
  // Aca solo se emiten; la aritmetica no vive en este archivo.
  | {
      tipo: 'plancha_animada';
      pngPath: string;
      filtros: string[];
      x: string;
      y: string;
    }
  | { tipo: 'texto'; zona: ZonaTextoOptions }
  | { tipo: 'chip'; chip: ChipDrawtextOptions };

export interface BuildFfmpegArgsOptions {
  inputPath: string;
  outputPath: string;
  isImage: boolean;
  canvasWidth: number;
  canvasHeight: number;
  pasos: PasoRender[];
  // Ignorado si isImage=true. Default 'libx264'.
  videoEncoder?: VideoEncoder;
  // Decodificación del video de entrada acelerada por GPU (NVDEC). Va como
  // opción de entrada (antes del -i). Si el hardware no puede con ese
  // stream, ffmpeg avisa por stderr y cae solo a decode por software, así
  // que nunca hace fallar un render. Ignorado si isImage=true.
  decodeHwaccel?: 'cuda';
  // Límite de hilos del decoder (-threads como opción de entrada) y del
  // filtergraph (-filter_complex_threads). Sin esto ffmpeg abre ~nproc
  // hilos por filtro (~105 hilos por proceso con la pila típica) y con
  // varios renders concurrentes eso sobre-suscribe los cores: medido en
  // srv-render, capar a 2-4 baja el costo de CPU por render entre 5% y 18%.
  threads?: number;
}

// El titular se pasa a drawtext vía `textfile=<path>` (contenido leído crudo
// de disco) en lugar de `text=<valor inline>`. Esto evita por completo el
// parser de delimitadores del filtergraph (`:`, `,`, `;`, `[`, `]`, `'`), que
// requeriría escapar esos caracteres DOS veces (una por el parser del grafo,
// otra por el parser de opciones de cada filtro) — confirmado empíricamente
// que un solo nivel de escape para `:` rompe el parseo. Un salto de línea
// real en el archivo ya funciona como separador de línea sin escapar nada.
// Lo único que `drawtext` sigue interpretando en el contenido del archivo es
// su propio escape de `\` y `%`, así que son los únicos dos caracteres que
// hace falta escapar acá.
export function escapeDrawtextFileContent(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\\/g, '\\\\')
    .replace(/%/g, '\\%');
}

function haloArgs(halo: HaloOptions | undefined): string {
  return halo ? `:bordercolor=${halo.color}:borderw=${halo.radioPx}` : '';
}

// Suma el offset de animación a una coordenada ya resuelta y la deja lista
// para el filtergraph. Se ENCIERRA ENTRE COMILLAS SIMPLES porque el offset
// lleva comas (`max(0,t-1)`) y la coma separa opciones del filtro.
function conOffset(expr: string, offset: string | undefined): string {
  return offset === undefined || offset === '0' ? expr : `'(${expr})+(${offset})'`;
}

function sombraArgs(sombra: SombraTextoOptions | undefined): string {
  return sombra
    ? `:shadowx=${sombra.dxPx}:shadowy=${sombra.dyPx}:shadowcolor=${sombra.color}`
    : '';
}

// Combina la opacidad estática con la expresión de alpha de la animación.
// Multiplicarlas es lo correcto y no es cosmético: un texto al 50% que
// además entra con un fundido tiene que terminar en 50%, no en 100%. Si solo
// hay una de las dos, se emite esa.
function argsAlpha(alpha: string | undefined, opacidad?: number): string {
  const estatico =
    opacidad === undefined || opacidad === 1 ? undefined : String(opacidad);
  if (alpha === undefined && estatico === undefined) return '';
  if (alpha === undefined) return `:alpha='${estatico}'`;
  if (estatico === undefined) return `:alpha='${alpha}'`;
  return `:alpha='(${alpha})*${estatico}'`;
}

// Arma los filtros de una zona simple (uno o varios drawtext multilínea en
// un solo call). Devuelve el label de salida.
function buildZonaSimple(
  zona: ZonaTextoOptions,
  inputLabel: string,
  outputLabel: string,
  filters: string[],
): void {
  const xExpr =
    zona.align === 'centro'
      ? `${zona.xPx}-text_w/2`
      : zona.align === 'derecha'
        ? `${zona.xPx}-text_w`
        : `${zona.xPx}`;
  const yExpr = zona.anchorAbajo ? `${zona.yPx}-text_h` : `${zona.yPx}`;
  const x = conOffset(xExpr, zona.animacion?.offsetX);
  const y = conOffset(yExpr, zona.animacion?.offsetY);
  filters.push(
    `[${inputLabel}]drawtext=fontfile=${zona.fontFilePath}:textfile=${zona.textFilePath}:fontcolor=${zona.fontColor}:fontsize=${zona.fontSizePx}:x=${x}:y=${y}${argsAlpha(zona.animacion?.alpha, zona.opacidad)}${haloArgs(zona.halo)}${sombraArgs(zona.sombra)}[${outputLabel}]`,
  );
}

// Arma los filtros de una zona en modo placa: un overlay + drawtext por
// línea, encadenados. inputIndexRef.current se usa como el índice del
// próximo input de ffmpeg (-i) — se incrementa una vez por placa.
function buildZonaPlaca(
  zona: ZonaTextoOptions,
  inputLabel: string,
  outputLabel: string,
  filters: string[],
  extraInputs: string[],
  inputIndexRef: { current: number },
): void {
  const lineas = zona.placaLineas ?? [];
  let currentLabel = inputLabel;
  lineas.forEach((linea, i) => {
    const isLast = i === lineas.length - 1;
    const overlayLabel = `${outputLabel}_plate${i}`;
    const textLabel = isLast ? outputLabel : `${outputLabel}_line${i}`;
    const inputIndex = inputIndexRef.current++;
    extraInputs.push(linea.placaPngPath);

    const fades = zona.animacion?.filtrosPlaca ?? [];
    let etiquetaPlaca = `${inputIndex}:v`;
    if (fades.length > 0) {
      etiquetaPlaca = `${overlayLabel}_fade`;
      filters.push(
        `[${inputIndex}:v]${['format=rgba', ...fades].join(',')}[${etiquetaPlaca}]`,
      );
    }

    // Sin animación se emite la forma POSICIONAL histórica (`overlay=X:Y`),
    // no la nombrada: son equivalentes para ffmpeg, pero este proyecto
    // verifica renders byte a byte y no se cambia una salida que ya está
    // validada solo por uniformidad de estilo.
    const desplaza =
      (zona.animacion?.offsetX ?? '0') !== '0' ||
      (zona.animacion?.offsetY ?? '0') !== '0';
    const posicion = desplaza
      ? `x=${conOffset(`${linea.placaXPx}`, zona.animacion?.offsetX)}:y=${conOffset(`${linea.placaYPx}`, zona.animacion?.offsetY)}`
      : `${linea.placaXPx}:${linea.placaYPx}`;
    filters.push(
      `[${currentLabel}][${etiquetaPlaca}]overlay=${posicion}[${overlayLabel}]`,
    );

    const yExpr = `${linea.placaYPx}+(${linea.placaAltoPx}-text_h)/2`;
    const x = conOffset(`${linea.textXPx}`, zona.animacion?.offsetX);
    const y = conOffset(yExpr, zona.animacion?.offsetY);
    filters.push(
      `[${overlayLabel}]drawtext=fontfile=${zona.fontFilePath}:textfile=${linea.textFilePath}:fontcolor=${zona.fontColor}:fontsize=${zona.fontSizePx}:x=${x}:y=${y}${argsAlpha(zona.animacion?.alpha, zona.opacidad)}${haloArgs(zona.halo)}${sombraArgs(zona.sombra)}[${textLabel}]`,
    );
    currentLabel = textLabel;
  });
}

function buildZona(
  zona: ZonaTextoOptions,
  inputLabel: string,
  outputLabel: string,
  filters: string[],
  extraInputs: string[],
  inputIndexRef: { current: number },
): void {
  if (zona.placaLineas && zona.placaLineas.length > 0) {
    buildZonaPlaca(
      zona,
      inputLabel,
      outputLabel,
      filters,
      extraInputs,
      inputIndexRef,
    );
  } else {
    buildZonaSimple(zona, inputLabel, outputLabel, filters);
  }
}

// Extraído tal cual estaba inline en buildFfmpegArgs — la única diferencia
// es que el label de salida del drawtext (antes siempre '[vout]', porque el
// chip era siempre el último paso posible) ahora es un parámetro, porque un
// paso 'chip' puede tener otros pasos encima en la pila.
function buildChip(
  chip: ChipDrawtextOptions,
  inputLabel: string,
  outputLabel: string,
  filters: string[],
  extraInputs: string[],
  inputIndexRef: { current: number },
): void {
  let currentLabel = inputLabel;
  if (chip.placaPngPath !== undefined) {
    const inputIndex = inputIndexRef.current++;
    extraInputs.push(chip.placaPngPath);
    filters.push(
      `[${currentLabel}][${inputIndex}:v]overlay=${chip.placaXPx}:${chip.placaYPx}[${outputLabel}_plate]`,
    );
    currentLabel = `${outputLabel}_plate`;
  }
  const yExpr = `${chip.topYPx}+(${chip.alturaPx}-text_h)/2`;
  filters.push(
    `[${currentLabel}]drawtext=fontfile=${chip.fontFilePath}:textfile=${chip.textFilePath}:fontcolor=${chip.fontColor}:fontsize=${chip.fontSizePx}:x=${chip.xPx}:y=${yExpr}${argsAlpha(undefined, chip.opacidad)}${sombraArgs(chip.sombra)}[${outputLabel}]`,
  );
}

// Arma la capa [base] sobre la que corre el resto de la pila (pasos
// 'encima') sin cambios. El modo (*contain* = scale+pad, letterbox; *cover*
// = scale+crop) lo decide `ajuste` — NUNCA la presencia de `ventana`: son
// dos decisiones independientes en el editor (dónde va el contenido y cómo
// llena su rectángulo), y antes de este fix estaban acopladas por accidente
// (revisión de la Task 7+8: un `ajuste:'cubrir'` a lienzo completo salía
// como contain igual, y un `ajuste:'contener'` con ventana salía como
// cover). `ajuste` ausente cae al criterio histórico: cover si hay ventana,
// contain si no — así que un caller que no sabe de `ajuste` sigue viendo el
// mismo comportamiento de siempre. Ojo: ese fallback ya NO lo alcanza
// ningún camino de producción (`construir-pasos.ts` siempre lo setea y el
// camino legacy de render.service.ts está borrado); hoy solo lo ejercitan
// los tests que arman pasos a mano. Ver PasoRender arriba.
//
// Sin ventana, sin planchas debajo, y modo *contain*: el input llena todo
// el canvas con un único filtro, sin el truco de fondo+overlay. Esta rama
// tiene que salir BYTE POR BYTE igual a la de siempre — es lo que permite
// que la verificación SSIM de la Task 11 compare "antes" y "después" y dé
// 1. No tocar esta condición ni esta cadena.
//
// Con ventana y/o planchas debajo (fondo detrás del contenido, ej. el
// arquetipo de ventana picture-in-picture con ilustración alrededor): se
// arma un fondo de color, se van apilando las planchas de abajo encima de
// ese fondo, y por último el contenido (escalado según `ajuste` dentro de
// su rectángulo — el lienzo completo si no hay ventana) se compone encima
// de todo eso — mismo idiom que `object-fit` en CSS. El `,null` extra
// después de cada overlay evita el mismo bug real de FFmpeg que ya motivó
// el `,null` del caso sin ventana (2 overlays encadenados sobre un buffer
// recién filtrado pueden fallar con "Invalid argument" si no se copia el
// frame entre medio) — con planchas de abajo la cadena puede tener tantos
// overlays como planchas haya, así que el resguardo aplica a cada uno.
function buildBaseLayer(
  canvasWidth: number,
  canvasHeight: number,
  ventana: { x: number; y: number; w: number; h: number } | undefined,
  ajuste: 'contener' | 'cubrir' | undefined,
  debajo: PasoRender[],
  extraInputs: string[],
  inputIndexRef: { current: number },
): string[] {
  const planchasDebajo = debajo.filter(
    (p): p is { tipo: 'plancha'; pngPath: string } => p.tipo === 'plancha',
  );
  const modo = ajuste ?? (ventana ? 'cubrir' : 'contener');
  // Sin esto (ni ventana ni planchas debajo) el contenido puede resolverse
  // con un único filtro directo a [base] — no hace falta el fondo de color
  // ni el overlay, porque no hay nada debajo que componer.
  const necesitaFondo = !!ventana || planchasDebajo.length > 0;

  // Camino histórico, byte por byte: sin nada debajo del contenido, sin
  // ventana, y modo *contain* (el default cuando `ajuste` no viene). No
  // tocar — es lo que hace que la migración pueda verificarse con SSIM = 1.
  if (!necesitaFondo && modo === 'contener') {
    return [
      `[0:v]scale=${canvasWidth}:${canvasHeight}:force_original_aspect_ratio=decrease,pad=${canvasWidth}:${canvasHeight}:(ow-iw)/2:(oh-ih)/2:color=black,null[base]`,
    ];
  }

  // Sin fondo pero modo *cover* (lienzo completo, sin precedente
  // histórico — ningún formato migrado lo produce hoy, pero el editor de
  // la fase 3 sí puede): un solo scale+crop directo a [base], mismo
  // criterio de "sin nada debajo, un único filtro" que la rama de arriba.
  if (!necesitaFondo && modo === 'cubrir') {
    return [
      `[0:v]scale=${canvasWidth}:${canvasHeight}:force_original_aspect_ratio=increase,crop=${canvasWidth}:${canvasHeight},null[base]`,
    ];
  }

  const filters: string[] = [];
  const rect = ventana ?? { x: 0, y: 0, w: canvasWidth, h: canvasHeight };

  if (modo === 'cubrir') {
    // Criterio *cover* (scale+crop) dentro del rectángulo: una franja negra
    // dentro de un recuadro chico y prominente se lee como defecto de
    // diseño, no como decisión editorial.
    filters.push(
      `[0:v]scale=${rect.w}:${rect.h}:force_original_aspect_ratio=increase,crop=${rect.w}:${rect.h},null[scaled]`,
    );
  } else {
    filters.push(
      `[0:v]scale=${rect.w}:${rect.h}:force_original_aspect_ratio=decrease,pad=${rect.w}:${rect.h}:(ow-iw)/2:(oh-ih)/2:color=black,null[scaled]`,
    );
  }

  filters.push(`color=c=black:s=${canvasWidth}x${canvasHeight}[bg]`);

  let fondoLabel = 'bg';
  planchasDebajo.forEach((plancha, i) => {
    const inputIndex = inputIndexRef.current++;
    extraInputs.push(plancha.pngPath);
    const salida = `fondo${i}`;
    filters.push(`[${fondoLabel}][${inputIndex}:v]overlay=0:0,null[${salida}]`);
    fondoLabel = salida;
  });

  // `shortest=1` es OBLIGATORIO: `color` es una fuente SIN duración
  // (infinita) y es el input principal del overlay, así que sin esto la
  // salida hereda la duración del fondo y el encode nunca termina (bug real:
  // un clip de 48s encodeaba indefinidamente).
  filters.push(
    `[${fondoLabel}][scaled]overlay=${rect.x}:${rect.y}:shortest=1,null[base]`,
  );

  return filters;
}

export function buildFfmpegArgs(options: BuildFfmpegArgsOptions): string[] {
  const {
    inputPath,
    outputPath,
    isImage,
    canvasWidth,
    canvasHeight,
    pasos,
    videoEncoder = 'libx264',
    decodeHwaccel,
    threads,
  } = options;

  const indiceContenido = pasos.findIndex((p) => p.tipo === 'contenido');
  const cantidadContenido = pasos.filter((p) => p.tipo === 'contenido').length;
  if (cantidadContenido !== 1) {
    throw new Error(
      `La pila debe tener exactamente un paso de contenido (tiene ${cantidadContenido}).`,
    );
  }

  const debajo = pasos.slice(0, indiceContenido);
  const encima = pasos.slice(indiceContenido + 1);
  const contenido = pasos[indiceContenido] as {
    tipo: 'contenido';
    ventana?: { x: number; y: number; w: number; h: number };
    ajuste?: 'contener' | 'cubrir';
  };

  const filters: string[] = [];
  const extraInputs: string[] = [];
  // El índice 0 es el archivo de entrada; los inputs extra arrancan en 1.
  const inputIndexRef = { current: 1 };

  filters.push(
    ...buildBaseLayer(
      canvasWidth,
      canvasHeight,
      contenido.ventana,
      contenido.ajuste,
      debajo,
      extraInputs,
      inputIndexRef,
    ),
  );

  if (encima.length === 0) {
    // Una pila sin nada arriba del contenido (ej. solo bajada/chip, y
    // ninguno de los dos vino con su texto en este render) nunca pasa por
    // el forEach de abajo, que es el único lugar que asigna el label
    // '[vout]' — sin este paso, -map [vout] apunta a un label que no
    // existe y ffmpeg muere con "Output with label 'vout' does not exist"
    // en vez de un error inteligible. `null` es el mismo pasa-manos de
    // siempre, no toca píxeles.
    filters.push(`[base]null[vout]`);
  }

  let currentLabel = 'base';
  encima.forEach((paso, i) => {
    const esUltimo = i === encima.length - 1;
    const outputLabel = esUltimo ? 'vout' : `paso${i}`;

    if (paso.tipo === 'plancha') {
      const inputIndex = inputIndexRef.current++;
      extraInputs.push(paso.pngPath);
      filters.push(
        `[${currentLabel}][${inputIndex}:v]overlay=0:0,null[${outputLabel}]`,
      );
    } else if (paso.tipo === 'plancha_animada') {
      const inputIndex = inputIndexRef.current++;
      extraInputs.push(paso.pngPath);
      const etiquetaAnimada = `anim${i}`;
      // `format=rgba` primero: `fade` con alpha=1 necesita un canal alfa que
      // exista, y un PNG sin transparencia entra sin el.
      const cadena = ['format=rgba', ...paso.filtros].join(',');
      filters.push(`[${inputIndex}:v]${cadena}[${etiquetaAnimada}]`);
      // Las expresiones VAN ENTRE COMILLAS SIMPLES, no es cosmetico: llevan
      // comas (`max(0,t-1)`) y la coma separa filtros en el filtergraph. Sin
      // comillas, `overlay=x=max(0` es un filtro y el resto otro.
      filters.push(
        `[${currentLabel}][${etiquetaAnimada}]overlay=x='${paso.x}':y='${paso.y}',null[${outputLabel}]`,
      );
    } else if (paso.tipo === 'texto') {
      buildZona(
        paso.zona,
        currentLabel,
        outputLabel,
        filters,
        extraInputs,
        inputIndexRef,
      );
    } else if (paso.tipo === 'chip') {
      // El validador de arriba ya garantiza que 'encima' no puede contener
      // otro paso 'contenido' (el conteo total en toda la pila es 1), así
      // que a esta altura solo queda 'chip' — pero TS no lo infiere de un
      // conteo en runtime, de ahí el chequeo explícito en vez de un `else`.
      buildChip(
        paso.chip,
        currentLabel,
        outputLabel,
        filters,
        extraInputs,
        inputIndexRef,
      );
    }

    currentLabel = outputLabel;
  });

  const filterComplex = filters.join(';');

  const args = ['-y'];
  // Opciones de ENTRADA: tienen que ir antes del -i al que aplican.
  if (!isImage && decodeHwaccel) {
    args.push('-hwaccel', decodeHwaccel);
  }
  if (threads) {
    args.push('-threads', String(threads));
  }
  args.push('-i', inputPath);
  for (const extraInput of extraInputs) {
    args.push('-i', extraInput);
  }
  if (threads) {
    args.push('-filter_complex_threads', String(threads));
  }
  args.push('-filter_complex', filterComplex, '-map', '[vout]');

  if (isImage) {
    args.push('-frames:v', '1');
  } else {
    if (videoEncoder === 'h264_nvenc') {
      // cq 23 apunta a la misma calidad visual que el default implícito de
      // libx264 (crf 23, preset medium) que este comando usaba antes de
      // que existiera -c:v explícito — p4 es el preset NVENC de velocidad
      // comparable a "medium".
      args.push(
        '-c:v',
        'h264_nvenc',
        '-preset',
        'p4',
        '-rc',
        'vbr',
        '-cq',
        '23',
      );
    } else {
      args.push('-c:v', 'libx264');
    }
    args.push('-map', '0:a?', '-c:a', 'copy');
  }

  args.push(outputPath);
  return args;
}
