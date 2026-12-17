import {
  BadRequestException,
  Body,
  Controller,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import {
  DEFAULT_SIDE_MARGIN_PX,
  SUBTITLE_LINE_HEIGHT_BUDGET,
} from '../render/capas/construir-pasos';
import { CapaChip, esCapaTexto } from '../render/capas/capa.types';
import { replaceEmojis } from '../render/emoji-map';
import { shrinkTextToWidth, wrapTextToFit } from '../render/text-wrap';
import { CapasService } from './capas.service';
import { MedirDto } from './dto/medir.dto';
import { validarFormatoBucket } from './validar-formato-bucket';

export interface MedirResultado {
  lineas: string[];
  fontSizePx: number;
}

// El navegador no puede reproducir exacto lo que hace `drawtext` de FFmpeg
// (spec §6.4) — ese desfase ya costó caro en el Módulo E, con titulares
// impresos cortados a mitad de frase porque el layout se calculaba en un
// lugar y se dibujaba en otro. Este endpoint existe para cerrar esa
// brecha: el editor dibuja exactamente lo que este endpoint devuelve,
// nunca lo que calcule por su cuenta.
//
// La regla dura NO es "llamá a wrapTextToFit" — es "espejá el despacho de
// construir-pasos.ts EXACTAMENTE": para cada tipo de capa, la misma
// función de medición que usa el render, con los mismos argumentos (mismos
// defaults incluidos) que usa el render. Título y bajada wrappean con
// `wrapTextToFit`; el chip NUNCA wrappea — se achica con `shrinkTextToWidth`
// contra un ancho que sale de `max_width` o, si no está configurado, del
// mismo fallback que calcula `construirPasos` (con o sin anclaje a la
// derecha). Reimplementar cualquiera de estos cálculos acá (aunque sea "más
// simple") reintroduce la clase de bug que este endpoint existe para
// eliminar — por eso cada rama de abajo llama a la función real del render
// con los mismos argumentos, nunca una aproximación local.
//
// Espacio: TODO en coordenadas canónicas (`documento.canonical_width`,
// `capa.w`, `capa.x`...) — el editor trabaja ahí, nunca contra el canvas
// real (que depende de la resolución del archivo de entrada, ver
// geometry.ts). `wrapTextToFit`/`shrinkTextToWidth` son proporcionales EN
// TEORÍA bajo escala uniforme (`getAdvanceWidth` es lineal en el tamaño de
// fuente, y el margen/paso/piso de achique son fracciones del ancho, no
// píxeles fijos — confirmado empíricamente para las dos funciones, no
// asumido: ver Task 6 report). En la PRÁCTICA no da el mismo resultado que
// el canvas real, y el margen fijo de 40px del fallback del chip (ver
// DEFAULT_SIDE_MARGIN_PX más abajo) NO es el único motivo ni el principal.
//
// El motivo real, medido: `escalarCapaTexto` (construir-pasos.ts) redondea
// `tamano` y `w`/`max_width` a ENTEROS por separado
// (`Math.round(valor*scale)` campo por campo, no un factor aplicado al
// resultado) antes de que el render los use — así que la razón
// ancho/fuente que ve el render NO es exactamente `scale` veces la razón
// canónica que mide este endpoint. Como el achique avanza en escalones
// discretos de ×0.9, ese desvío de redondeo a veces alcanza para que el
// resultado caiga en un escalón distinto: medido con `max_width` fijo (sin
// ningún término de 40px de por medio) y varias combinaciones de
// tamaño/ancho/escala, el resultado en canónico no siempre coincide con
// `round(resultado_canónico × scale)` — ejemplo real medido:
// `canonicalTamano=28, canonicalMaxWidth=200, scale=1.1` da 13px en
// canónico; el render (tamano=31, max_width=220, ambos redondeados por
// separado) da 15px — no los 14px que predeciría escalar 13 directo. La
// divergencia es de a lo sumo un escalón de achique (~10% del tamaño),
// visible pero acotada — no crece sin límite. `/medir` no puede evitar
// esto sin conocer el `scale` real (que depende de la resolución del
// archivo que suba el usuario, no del formato), así que queda como la
// mejor aproximación posible operando en canónico — declarado, no oculto.
@Controller('paginas')
export class MedirController {
  constructor(private readonly capasService: CapasService) {}

  @Post(':id/linea-grafica/:formato/medir')
  async medir(
    @Param('id') id: string,
    @Param('formato') formato: string,
    @Body() body: MedirDto,
  ): Promise<MedirResultado> {
    validarFormatoBucket(formato);

    const documento = await this.capasService.obtener(id, formato);
    const capa = documento.capas.find((c) => c.id === body.capaId);
    if (!capa) {
      throw new NotFoundException(
        `La capa "${body.capaId}" no existe en el formato ${formato}.`,
      );
    }
    if (!esCapaTexto(capa)) {
      throw new BadRequestException(
        `La capa "${body.capaId}" no es de texto (título/bajada/chip) — es "${capa.tipo}".`,
      );
    }

    // `mayusculas` se aplica ACÁ y no al dibujar, igual que en
    // `zona-texto-builder.ts`: en mayúsculas el texto es más ancho, corta en
    // otro lado y puede disparar el achique de fuente. Si este endpoint
    // midiera el texto sin transformar, el editor dibujaría un corte de
    // línea que el render no produce — exactamente la divergencia
    // editor-vs-render que `/medir` existe para eliminar.
    const texto = capa.mayusculas
      ? replaceEmojis(body.texto).toLocaleUpperCase('es')
      : replaceEmojis(body.texto);

    if (capa.tipo === 'chip') {
      // El chip nunca wrappea a más de una línea (mismo criterio que
      // `buildZonaChip` en zona-texto-builder.ts, ver su comentario
      // ":193-194") — encoge la fuente antes de partir en líneas, así que
      // acá tampoco se parte nunca en líneas.
      const maxWidthPx = this.anchoMaximoChip(capa, documento.canonical_width);
      const shrunk = shrinkTextToWidth(texto, capa.fuente, capa.tamano, maxWidthPx);
      return { lineas: [shrunk.text], fontSizePx: shrunk.fontSizePx };
    }

    // Título y bajada difieren SOLO en el default de `lineasBudget` cuando
    // la capa no trae `lineas` configurado — construir-pasos.ts pasa
    // `capa.lineas` crudo para título (deja que wrapTextToFit aplique su
    // propio default interno, LINE_HEIGHT_BUDGET=2) pero para bajada
    // sustituye explícitamente `capa.lineas ?? SUBTITLE_LINE_HEIGHT_BUDGET`
    // (1) ANTES de llamar — nunca deja que el default de 2 de
    // wrapTextToFit se aplique a una bajada. Un `null` persistido desde
    // Mongo (Task 5) no es `undefined`: `capa.lineas ?? X` normaliza los
    // dos casos (null Y undefined) al mismo valor, que es exactamente lo
    // que hace falta acá — `??` (a diferencia de un parámetro por default
    // de JS, que SOLO dispara con `undefined` literal) ya trata `null` como
    // ausente.
    const lineasBudget =
      capa.tipo === 'bajada'
        ? (capa.lineas ?? SUBTITLE_LINE_HEIGHT_BUDGET)
        : (capa.lineas ?? undefined);
    const wrapped = wrapTextToFit(
      texto,
      capa.fuente,
      capa.tamano,
      capa.w,
      lineasBudget,
    );
    return { lineas: wrapped.text.split('\n'), fontSizePx: wrapped.fontSizePx };
  }

  // Espeja EXACTAMENTE la rama del chip en construir-pasos.ts (:190-201):
  // `max_width` configurado gana siempre; si no está, el techo sale del
  // ancho disponible menos DEFAULT_SIDE_MARGIN_PX (40), calculado distinto
  // según si el chip ancla por izquierda (`x` fijo) o por margen desde la
  // derecha.
  //
  // Otro punto (no el único, ver el comentario grande de arriba del
  // controller) donde la proporcionalidad canónico↔real no es exacta: el
  // render resta 40px REALES (post-escala) de `canvasWidth`/`chip.x`
  // (también reales), mientras acá se restan 40 canónicos de
  // `canonical_width`/`capa.x` (también canónicos) — si `scale !== 1`
  // (canvas real de tamaño distinto al canónico del formato), el resultado
  // difiere en `40 * (scale - 1)` px reales, porque el margen de 40 NO se
  // reescala con el resto de la fórmula (es una constante en píxeles, no
  // una fracción). `/medir` no puede conocer el `scale` futuro (depende de
  // la resolución del archivo que suba el usuario en el momento del
  // render, no del formato) así que esto queda como la mejor aproximación
  // posible operando en canónico — declarado, no oculto.
  private anchoMaximoChip(capa: CapaChip, canonicalWidth: number): number {
    // `??` (no un default de parámetro de JS) en cada paso — trata `null`
    // igual que `undefined`, así que un `max_width`/`margen` persistido
    // como `null` (Task 5) cae al fallback correcto en vez de propagarse
    // como un `null` crudo hacia la aritmética de abajo.
    return (
      capa.max_width ??
      (capa.anclaje === 'derecha'
        ? canonicalWidth - (capa.margen ?? DEFAULT_SIDE_MARGIN_PX) - DEFAULT_SIDE_MARGIN_PX
        : canonicalWidth - capa.x - DEFAULT_SIDE_MARGIN_PX)
    );
  }
}
