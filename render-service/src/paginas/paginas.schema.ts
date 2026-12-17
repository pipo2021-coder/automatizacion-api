import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema } from 'mongoose';
import { Capa } from '../render/capas/capa.types';

export type AspectRatioBucket =
  | 'vertical'
  | 'horizontal'
  | 'square'
  | 'vertical_foto'
  | 'ventana_horizontal'
  | 'ventana_square'
  | 'ventana_foto';

export type ZonaAnchor = 'arriba' | 'abajo';
export type ZonaAlign = 'izquierda' | 'centro';
export type PlacaTipo = 'ninguna' | 'caja' | 'pildora';
export type ChipAnclaje = 'fija' | 'derecha';

export type PaginaDocument = HydratedDocument<Pagina>;

@Schema({ _id: false })
export class OverlayFormat {
  @Prop({
    required: true,
    enum: [
      'vertical',
      'horizontal',
      'square',
      'vertical_foto',
      'ventana_horizontal',
      'ventana_square',
      'ventana_foto',
    ],
  })
  aspect_ratio: AspectRatioBucket;

  @Prop({ required: true })
  franja_svg_path: string;

  @Prop({ required: true })
  logo_svg_path: string;

  // Opcional a propósito: el crédito de red ("PARTE DE LA RED · POLIMATIA")
  // es su propia capa, separada del fondo — muchas páginas no lo usan (ver
  // Automatizacion/CLAUDE.md). Sin este campo, el render sigue igual que
  // siempre (ver ffmpeg-command.ts).
  @Prop({ required: false })
  credito_svg_path?: string;

  @Prop({ required: true })
  canonical_width: number;

  @Prop({ required: true })
  canonical_height: number;

  @Prop({ required: true })
  text_x: number;

  @Prop({ required: true })
  text_y: number;

  // Ancho máximo de wrap del título, opcional. Sin este campo, se deriva
  // simétricamente de text_x (canvasWidth - 2*text_x) — comportamiento
  // histórico, válido cuando el título está alineado a la izquierda con
  // márgenes simétricos. Deja de valer para 'centro' con text_x=0
  // (arquetipo 'pildoras'): ahí sí hace falta el ancho real de la zona,
  // que la derivación simétrica no puede reconstruir.
  @Prop({ required: false })
  title_w?: number;

  // Interlineado (distancia entre el top de una línea y el top de la
  // siguiente) — solo se usa en modo placa (title_placa_tipo != 'ninguna'),
  // para apilar cada línea con su propia placa. En modo simple FFmpeg ya
  // resuelve el interlineado solo dentro de un único drawtext multilínea,
  // así que este campo no hace falta ahí. No se deriva de font_size porque
  // la proporción real varía por arquetipo (1.15x-1.23x en los datos
  // reales) y ARQUETIPOS ya trae el valor exacto calibrado.
  @Prop({ required: false })
  title_lh?: number;

  @Prop({ required: true })
  font_size: number;

  // Todos opcionales — sin ellos el título renderiza exactamente como antes de
  // ARQUETIPOS (bottom-anchor, izquierda, un solo drawtext multilínea, fuente
  // de la página). Vienen de zonas.titular en ARQUETIPOS/03-PAQUETE/
  // paquete-index.json, transcritos sin heurística por
  // importar-arquetipos.ts.
  //
  // title_font_path: la familia del título puede ser distinta a la del
  // subtítulo dentro del mismo medio (ej. LP Today: Playfair Display en el
  // título, Source Sans 3 en la bajada) — por eso no alcanza con el
  // font_path único de la página.
  // title_anchor: 'abajo' (default) es el truco ya existente
  // (y=text_y-text_h, crece hacia arriba). 'arriba' es nuevo: y=text_y
  // directo, el bloque crece hacia abajo — los 7 arquetipos de ARQUETIPOS
  // usan 'arriba'.
  // title_align: 'izquierda' (default) es el comportamiento actual.
  // 'centro' reusa el mismo truco de x-text_w/2 que ya usa el chip.
  // title_lineas: presupuesto de líneas para wrapTextToFit — reemplaza el
  // LINE_HEIGHT_BUDGET=2 hardcodeado cuando está presente.
  // title_placa_tipo: si no es 'ninguna', cada línea ya wrappeada se dibuja
  // sobre su propia placa (rect o píldora, ver plate-svg.ts) en vez de un
  // único drawtext multilínea — necesita también placa_color/alfa/pad/alto.
  // title_halo: contorno de texto (drawtext bordercolor/borderw nativos) en
  // vez de placa — necesita halo_color/halo_radio. No coexiste con placa en
  // ningún arquetipo real, pero el campo no lo impide.
  @Prop({ required: false })
  title_font_path?: string;

  @Prop({ required: false, enum: ['arriba', 'abajo'] })
  title_anchor?: ZonaAnchor;

  @Prop({ required: false, enum: ['izquierda', 'centro'] })
  title_align?: ZonaAlign;

  @Prop({ required: false })
  title_lineas?: number;

  @Prop({ required: false, enum: ['ninguna', 'caja', 'pildora'] })
  title_placa_tipo?: PlacaTipo;

  @Prop({ required: false })
  title_placa_color?: string;

  @Prop({ required: false })
  title_placa_alfa?: number;

  @Prop({ required: false })
  title_placa_pad?: number;

  @Prop({ required: false })
  title_placa_alto?: number;

  @Prop({ required: false })
  title_halo?: boolean;

  @Prop({ required: false })
  title_halo_color?: string;

  @Prop({ required: false })
  title_halo_radio?: number;

  // Subtítulo: bloque de texto opcional, de menor jerarquía visual, debajo del
  // título. Los 3 campos son opcionales en conjunto — un formato solo se
  // considera "con subtítulo configurado" cuando los 3 están presentes (ver
  // render.service.ts). subtitle_y es TOP-anchor (a diferencia de text_y, que
  // es bottom-anchor): es el borde superior del bloque, que crece hacia abajo.
  // No existe subtitle_x — reusa text_x (misma columna izquierda que el
  // título).
  @Prop({ required: false })
  subtitle_y?: number;

  // Mismo criterio que title_w — opcional, deriva simétricamente de text_x
  // si no viene.
  @Prop({ required: false })
  subtitle_w?: number;

  // Mismo criterio que title_lh.
  @Prop({ required: false })
  subtitle_lh?: number;

  @Prop({ required: false })
  subtitle_font_size?: number;

  @Prop({ required: false })
  subtitle_font_color?: string;

  // Mismo set que title_* (ver arriba) pero para la bajada — independiente:
  // puede tener su propia familia, alineación, placa o halo, distintos del
  // título dentro del mismo medio.
  @Prop({ required: false })
  subtitle_font_path?: string;

  @Prop({ required: false, enum: ['arriba', 'abajo'] })
  subtitle_anchor?: ZonaAnchor;

  @Prop({ required: false, enum: ['izquierda', 'centro'] })
  subtitle_align?: ZonaAlign;

  @Prop({ required: false })
  subtitle_lineas?: number;

  @Prop({ required: false, enum: ['ninguna', 'caja', 'pildora'] })
  subtitle_placa_tipo?: PlacaTipo;

  @Prop({ required: false })
  subtitle_placa_color?: string;

  @Prop({ required: false })
  subtitle_placa_alfa?: number;

  @Prop({ required: false })
  subtitle_placa_pad?: number;

  @Prop({ required: false })
  subtitle_placa_alto?: number;

  @Prop({ required: false })
  subtitle_halo?: boolean;

  @Prop({ required: false })
  subtitle_halo_color?: string;

  @Prop({ required: false })
  subtitle_halo_radio?: number;

  // Chip de categoría: etiqueta corta (ej. "DEPORTES"), nunca envuelve a más
  // de una línea (shrinkTextToWidth, render/text-wrap.ts). Los 5 campos
  // originales son opcionales EN CONJUNTO — un formato solo se considera
  // "con chip configurado" cuando los 5 están presentes (ver
  // render.service.ts).
  //
  // Desde ARQUETIPOS el chip ya no viene con su píldora horneada en el
  // fondo — FONDO nunca trae chip (verificar_paquete.py lo garantiza), así
  // que el fondo de la píldora también se dibuja en render time (ver
  // plate-svg.ts), igual que título/bajada con placa.
  //
  // chip_x es ahora el BORDE IZQUIERDO de la píldora (no el centro) cuando
  // chip_anclaje es 'fija' o está ausente — la píldora crece a la derecha
  // desde ahí, ancho = texto real + 2*chip_pad_x. Con chip_anclaje:'derecha',
  // chip_x se ignora: la píldora ancla su borde derecho a
  // canvasWidth-chip_margen y crece hacia la izquierda. chip_max_width sigue
  // siendo un techo de seguridad opcional (antes era el ancho de una
  // píldora fija; ahora, si no viene, se infiere de canvasWidth en render
  // time).
  @Prop({ required: false })
  chip_x?: number;

  @Prop({ required: false })
  chip_y?: number;

  // Alto real de la zona del chip (con o sin placa visible) — el texto se
  // centra dentro con el truco nativo de text_h:
  // y = chip_y + (chip_h-text_h)/2. Sin este campo, se usa chip_font_size
  // como aproximación (comportamiento histórico, menos preciso).
  @Prop({ required: false })
  chip_h?: number;

  @Prop({ required: false })
  chip_font_size?: number;

  @Prop({ required: false })
  chip_max_width?: number;

  @Prop({ required: false })
  chip_font_color?: string;

  @Prop({ required: false })
  chip_font_path?: string;

  // Padding horizontal entre el borde de la píldora y el texto — la píldora
  // mide texto_real + 2*chip_pad_x de ancho.
  @Prop({ required: false })
  chip_pad_x?: number;

  // Color de relleno de la píldora. Ausente/null = sin píldora, solo texto
  // (caso 'tarjeta': chip con tracking, sin fondo).
  @Prop({ required: false })
  chip_relleno?: string;

  // Radio de esquina en px — 0 = rectángulo recto, >0 = píldora redondeada.
  @Prop({ required: false })
  chip_radio?: number;

  // Colita triangular apuntando hacia afuera (solo arquetipo 'pildoras').
  @Prop({ required: false })
  chip_cola?: boolean;

  @Prop({ required: false, enum: ['fija', 'derecha'] })
  chip_anclaje?: ChipAnclaje;

  // Distancia al borde derecho del canvas — solo tiene efecto con
  // chip_anclaje:'derecha'.
  @Prop({ required: false })
  chip_margen?: number;

  // Rectángulo donde entra el contenido de origen cuando este bucket es
  // ventana_* — el canvas sigue siendo vertical completo
  // (canonical_width/height), pero el video/foto solo ocupa este rect en vez
  // de pantalla completa. Los 4 campos son opcionales EN CONJUNTO — un
  // formato ventana_* sin los 4 se trata como incompleto (ver
  // render.service.ts), igual que subtítulo/chip/placa.
  @Prop({ required: false })
  ventana_x?: number;

  @Prop({ required: false })
  ventana_y?: number;

  @Prop({ required: false })
  ventana_w?: number;

  @Prop({ required: false })
  ventana_h?: number;

  // El documento de capas de este formato (spec del 2026-08-29). Mixed y no
  // un sub-schema tipado: son 7 tipos de capa con campos distintos, y una
  // unión discriminada en Mongoose cuesta más de lo que da. La validación
  // real vive en validarCapas() (render/capas/validar-capas.ts), que corre
  // en la migración y —desde la fase 2— en el PUT del editor.
  //
  // OBLIGATORIO DE HECHO, aunque el schema lo marque opcional: el camino
  // de render histórico ya se borró, así que un formato sin `capas`
  // responde 400 ("sin migrar a capas") en CADA render. No existe ningún
  // fallback legacy — si estás leyendo esto buscando uno, no está.
  //
  // Sigue `required: false` en Mongoose solo porque los ~40 props legacy de
  // arriba todavía son `required: true` y hay documentos históricos vivos;
  // el commit de seguimiento de CLAUDE.md §7.3 invierte las dos cosas a la
  // vez. Hasta entonces, todo camino que escriba `overlay_formats` tiene
  // que escribir también `capas`: los tres del módulo de administración
  // (linea-grafica.service.ts) y los dos scripts en bloque
  // (migrar-a-capas.ts, importar-arquetipos.ts, vía
  // `sincronizarCapasDeFormatos`).
  @Prop({ type: [MongooseSchema.Types.Mixed], required: false })
  capas?: Capa[];

  // Sello de la última edición a mano desde el editor (fase 2, PUT del
  // documento de capas). Su única función es defensiva: mientras exista el
  // `.zip` —que es el único camino que tienen las 44 páginas sin calibrar
  // hasta que el editor esté— el rearmado automático de la pila NO puede
  // pisar lo que alguien acomodó a mano. Un formato con este sello se
  // saltea en `sincronizarCapasDeFormatos`.
  //
  // Es una fecha y no un booleano porque el editor de la fase 3 va a querer
  // mostrar "editado el ..." y porque un booleano no dice nada cuando hay
  // que decidir si una pila quedó vieja respecto de un asset nuevo.
  @Prop({ required: false })
  capas_editadas_en?: Date;
}

export const OverlayFormatSchema = SchemaFactory.createForClass(OverlayFormat);

@Schema({
  collection: 'paginas',
  timestamps: true,
})
export class Pagina {
  @Prop({ required: true })
  nombre: string;

  @Prop({ required: true })
  fb_page_id: string;

  // Opcional a propósito: una página puede publicar solo en Facebook. La
  // lógica de publicación (orchestrator) ya trata esto como opcional
  // (`if (pagina.ig_business_id) plataformas.push('instagram')` en
  // publicaciones.service.ts) — el schema tenía que reflejarlo, si no
  // Mongoose rechaza guardar una página sin Instagram por el camino normal.
  @Prop({ required: false })
  ig_business_id?: string;

  @Prop({ type: [OverlayFormatSchema], required: true })
  overlay_formats: OverlayFormat[];

  @Prop({ required: true })
  font_path: string;

  @Prop({ required: true })
  font_color: string;

  @Prop({ required: false })
  region?: string;

  @Prop({ required: false })
  linea_editorial?: string;

  @Prop({ required: false })
  publico?: string;

  // Credenciales del sitio WordPress de esta página (Módulo C, publicación
  // de notas de prensa) — opcional a propósito, mismo criterio que
  // ig_business_id: no todas las páginas tienen sitio todavía. El
  // Application Password llega ya cifrado desde orchestrator (dueño de la
  // clave de cifrado, WORDPRESS_CREDENTIALS_ENCRYPTION_KEY) — este servicio
  // solo lo persiste tal cual, nunca lo descifra.
  @Prop({ required: false })
  wordpress_url?: string;

  @Prop({ required: false })
  wordpress_usuario?: string;

  @Prop({ required: false })
  wordpress_app_password_cifrado?: string;
}

export const PaginaSchema = SchemaFactory.createForClass(Pagina);
