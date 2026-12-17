import 'dotenv/config';
import mongoose from 'mongoose';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AspectRatioBucket } from '../render/geometry';
import {
  arrastrarPilaEditada,
  sincronizarCapasDeFormatos,
} from './capas-desde-formato';
import { reescalarCapas } from './copiar-formato';
import { sanitizePathSegment } from './linea-grafica.service';
import { OverlayFormat, Pagina, PaginaSchema } from './paginas.schema';

// ARQUETIPOS es la entrega vigente (7 arquetipos, reemplaza al diseño de
// franja única de NUEVAS — ver ARQUETIPOS/LEEME.md). NUEVAS sigue siendo la
// fuente del nombre real de cada medio (medios.json): paquete-index.json de
// ARQUETIPOS no trae nombre de pantalla, solo el slug.
const ARQUETIPOS_DIR = process.env.ARQUETIPOS_DIR ?? './ARQUETIPOS';
const NUEVAS_DIR = process.env.NUEVAS_DIR ?? './NUEVAS';
const PAQUETE_DIR = join(ARQUETIPOS_DIR, '03-PAQUETE');
const PAQUETE_INDEX = join(PAQUETE_DIR, 'paquete-index.json');
const MEDIOS_JSON = join(NUEVAS_DIR, '04-WORDPRESS', 'medios.json');
const FUENTES_DIR = './assets/_fuentes-google';

// DRY_RUN=1 corre todo (copia de archivos incluida) menos el guardado real
// en Mongo.
const DRY_RUN = process.env.DRY_RUN === '1';

const ALL_BUCKETS: AspectRatioBucket[] = [
  'vertical',
  'horizontal',
  'square',
  'vertical_foto',
  'ventana_horizontal',
  'ventana_square',
  'ventana_foto',
];

// Sufijo de archivo en el paquete de ARQUETIPOS vs. convención de archivo en
// disco de render-service — distintos por historia de cada lado. Los buckets
// ventana_* leen su propio sufijo de paquete/disco (convención nueva, para no
// pisar los del bucket físico de origen) — todavía no llegan en el paquete
// real, el `if (!f) continue;` del bucle los saltea hasta que el diseñador
// los entregue.
const PAQUETE_SUFFIX: Partial<Record<AspectRatioBucket, string>> = {
  vertical: '9X16',
  horizontal: '16X9',
  square: '1X1',
  vertical_foto: '4X5',
  ventana_horizontal: 'VENTANA 16X9',
  ventana_square: 'VENTANA 1X1',
  ventana_foto: 'VENTANA 4X5',
};
const BUCKET_SUFFIX: Partial<Record<AspectRatioBucket, string>> = {
  vertical: '9x16',
  horizontal: '16x9',
  square: '1x1',
  vertical_foto: '4x5',
  ventana_horizontal: 'ventana-16x9',
  ventana_square: 'ventana-1x1',
  ventana_foto: 'ventana-4x5',
};

interface MedioNombre {
  nombre: string;
}

interface ZonaTexto {
  x: number;
  y: number;
  w: number;
  lineas: number;
  lh: number;
  fam: string;
  peso: string;
  size: number;
  color: string;
  alin?: string;
  placa?: 'caja' | 'pildora';
  placa_relleno?: string;
  placa_alfa?: number;
  placa_pad?: number;
  placa_h?: number;
  halo?: boolean;
  halo_color?: string;
  halo_radio?: number;
}

interface ZonaChip {
  x: number | null;
  y: number;
  h: number;
  pad_x: number;
  radio: number;
  relleno: string | null;
  tinta: string;
  fam: string;
  peso: string;
  size: number;
  anclaje?: string;
  margen?: number;
  cola?: boolean;
}

interface ZonaVentana {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Formato {
  w: number;
  h: number;
  zonas: {
    titular: ZonaTexto;
    bajada: ZonaTexto;
    chip: ZonaChip;
    ventana?: ZonaVentana;
  };
}

interface MedioIndice {
  region: string;
  arquetipo: string;
  formatos: Record<string, Formato>;
}

function slugFontFamily(family: string): string {
  return family.replace(/[^A-Za-z0-9]+/g, '');
}

function fontPath(fam: string, peso: string): string {
  return join(FUENTES_DIR, `${slugFontFamily(fam)}-${peso}.ttf`);
}

async function migrar() {
  const mongoUrl = process.env.MONGO_URL;
  if (!mongoUrl) {
    throw new Error('MONGO_URL no está definida');
  }

  const indice: Record<string, MedioIndice> = JSON.parse(
    readFileSync(PAQUETE_INDEX, 'utf-8'),
  );
  const medios: Record<string, MedioNombre> = JSON.parse(
    readFileSync(MEDIOS_JSON, 'utf-8'),
  );

  await mongoose.connect(mongoUrl);
  const PaginaModel = mongoose.model(Pagina.name, PaginaSchema);

  let actualizadas = 0;
  const noEncontradas: string[] = [];
  const conError: string[] = [];

  for (const [slug, medio] of Object.entries(indice)) {
    const nombre = medios[slug]?.nombre;
    if (!nombre) {
      noEncontradas.push(`${slug} (sin nombre en medios.json)`);
      continue;
    }

    const pagina = await PaginaModel.findOne({ nombre });
    if (!pagina) {
      noEncontradas.push(nombre);
      continue;
    }

    const paginaDir = join('./assets', sanitizePathSegment(pagina.nombre));
    mkdirSync(paginaDir, { recursive: true });

    const overlayFormats: OverlayFormat[] = [];

    // Non-null: bucket viene de ALL_BUCKETS, que coincide exactamente con
    // las claves pobladas en PAQUETE_SUFFIX/BUCKET_SUFFIX (Partial solo por
    // el tipo ensanchado de AspectRatioBucket, no porque falte alguna clave).
    for (const bucket of ALL_BUCKETS) {
      const suf = PAQUETE_SUFFIX[bucket]!;
      const f = medio.formatos[suf];
      if (!f) continue;

      const fondoSrc = join(PAQUETE_DIR, slug, `FONDO ${suf}.svg`);
      const logoSrc = join(PAQUETE_DIR, slug, `LOGO ${suf}.svg`);
      const creditoSrc = join(PAQUETE_DIR, slug, `CREDITO ${suf}.svg`);
      const fondoDst = join(paginaDir, `fondo-${BUCKET_SUFFIX[bucket]!}.svg`);
      const logoDst = join(paginaDir, `logo-${BUCKET_SUFFIX[bucket]!}.svg`);
      const creditoDst = join(
        paginaDir,
        `credito-${BUCKET_SUFFIX[bucket]!}.svg`,
      );
      copyFileSync(fondoSrc, fondoDst);
      copyFileSync(logoSrc, logoDst);
      copyFileSync(creditoSrc, creditoDst);

      const zt = f.zonas.titular;
      const zb = f.zonas.bajada;
      const zc = f.zonas.chip;
      const zv = f.zonas.ventana;

      const nuevo = {
        aspect_ratio: bucket,
        franja_svg_path: fondoDst,
        logo_svg_path: logoDst,
        // credito_svg_path NO se setea por defecto — el crédito de red es
        // opcional, se activa caso por caso (ver
        // Automatizacion/CLAUDE.md). El archivo ya queda copiado en disco
        // (creditoDst) por si se activa después.
        canonical_width: f.w,
        canonical_height: f.h,

        text_x: zt.x,
        text_y: zt.y,
        font_size: zt.size,
        title_w: zt.w,
        title_lh: zt.lh,
        title_lineas: zt.lineas,
        title_font_path: fontPath(zt.fam, zt.peso),
        // Los 7 arquetipos de ARQUETIPOS anclan el título arriba, siempre
        // (ver Automatizacion/CLAUDE.md — hallazgo del agente Explore).
        title_anchor: 'arriba',
        title_align: zt.alin === 'centro' ? 'centro' : undefined,
        title_placa_tipo: zt.placa ?? 'ninguna',
        title_placa_color: zt.placa_relleno,
        title_placa_alfa: zt.placa_alfa,
        title_placa_pad: zt.placa_pad,
        title_placa_alto: zt.placa_h,
        title_halo: zt.halo,
        title_halo_color: zt.halo_color,
        title_halo_radio: zt.halo_radio,

        subtitle_y: zb.y,
        subtitle_w: zb.w,
        subtitle_lh: zb.lh,
        subtitle_lineas: zb.lineas,
        subtitle_font_size: zb.size,
        subtitle_font_color: zb.color,
        subtitle_font_path: fontPath(zb.fam, zb.peso),
        subtitle_anchor: 'arriba',
        subtitle_align: zb.alin === 'centro' ? 'centro' : undefined,
        subtitle_placa_tipo: zb.placa ?? 'ninguna',
        subtitle_placa_color: zb.placa_relleno,
        subtitle_placa_alfa: zb.placa_alfa,
        subtitle_placa_pad: zb.placa_pad,
        subtitle_placa_alto: zb.placa_h,
        subtitle_halo: zb.halo,
        subtitle_halo_color: zb.halo_color,
        subtitle_halo_radio: zb.halo_radio,

        chip_x: zc.x ?? undefined,
        chip_y: zc.y,
        chip_h: zc.h,
        chip_font_size: zc.size,
        chip_font_color: zc.tinta,
        chip_font_path: fontPath(zc.fam, zc.peso),
        chip_pad_x: zc.pad_x,
        chip_relleno: zc.relleno ?? undefined,
        chip_radio: zc.radio,
        chip_cola: zc.cola,
        chip_anclaje: zc.anclaje === 'derecha' ? 'derecha' : undefined,
        chip_margen: zc.margen,

        ventana_x: zv?.x,
        ventana_y: zv?.y,
        ventana_w: zv?.w,
        ventana_h: zv?.h,
      } as OverlayFormat;

      // Se resuelve ACÁ, de `pagina.overlay_formats` (el documento tal como
      // vino de Mongo, todavía sin tocar) — no del array `overlayFormats`
      // local, que recién se está armando. Es ANTES de la reasignación de
      // más abajo (`pagina.overlay_formats = overlayFormats`): ese es
      // justo el punto donde una pila editada a mano se perdería si nadie
      // la arrastrara antes — `nuevo` no trae `capas` ni `capas_editadas_en`
      // en absoluto, y una vez reasignado ya no queda ningún subdocumento
      // viejo del que rescatarlos.
      const existente = pagina.overlay_formats.find(
        (formato) => formato.aspect_ratio === bucket,
      );
      const conPilaArrastrada = arrastrarPilaEditada(nuevo, existente);
      // Mismo bug que en `linea-grafica.service.ts`: `arrastrarPilaEditada`
      // preserva `capas`/`capas_editadas_en` del formato viejo tal cual, pero
      // `nuevo` ya trae su propio `canonical_width/height` — los del
      // arquetipo que se está importando, no los del lienzo bajo el que se
      // sellaron esas capas. Si el paquete cambió el lienzo de este bucket,
      // la pila editada a mano quedaría apuntando a un lienzo que ya no
      // existe (`esLienzoCompleto` pasa a `false`, el render abandona
      // scale+pad por scale+crop y recorta el contenido del usuario). Se
      // reescala en proporción al lienzo nuevo, misma función que usa
      // "copiar formato" — el arreglo hand-made se conserva relativo.
      if (
        conPilaArrastrada.capas_editadas_en &&
        conPilaArrastrada.capas &&
        existente &&
        (existente.canonical_width !== conPilaArrastrada.canonical_width ||
          existente.canonical_height !== conPilaArrastrada.canonical_height)
      ) {
        conPilaArrastrada.capas = reescalarCapas(
          conPilaArrastrada.capas,
          { w: existente.canonical_width, h: existente.canonical_height },
          {
            w: conPilaArrastrada.canonical_width,
            h: conPilaArrastrada.canonical_height,
          },
        );
      }
      overlayFormats.push(conPilaArrastrada);
    }

    // Fallback a nivel página — cada formato ya trae su propio
    // title_font_path/color explícito (ver arriba), así que esto solo
    // importa si algún código viejo todavía lee pagina.font_path/font_color
    // directo. Toma el título del primer formato disponible: el color es
    // consistente entre formatos para cada medio (verificado en
    // paquete-index.json).
    const primerFormato = Object.values(medio.formatos)[0];
    if (primerFormato) {
      pagina.font_path = fontPath(
        primerFormato.zonas.titular.fam,
        primerFormato.zonas.titular.peso,
      );
      pagina.font_color = primerFormato.zonas.titular.color;
    }

    pagina.overlay_formats = overlayFormats;

    // Este script REEMPLAZA el array entero por objetos planos recién
    // armados, así que todo formato que toca queda sin `capas` — SALVO el
    // que traiga la pila editada a mano arrastrada más arriba
    // (`arrastrarPilaEditada`), que sí la trae desde antes de esta
    // reasignación. Sin esta escritura, una corrida que imprime ✓ para las
    // 49 páginas deja la producción entera sin poder renderizar hasta que
    // alguien vuelva a correr `migrate:capas`, y nada en la salida lo dice.
    //
    // LOS FORMATOS SE RESUELVEN DE `pagina.overlay_formats`, NO DE
    // `overlayFormats`: al asignar el array, Mongoose CASTEA cada objeto
    // plano a un subdocumento NUEVO. Mutar el local no toca lo que se
    // guarda — la misma trampa que ya se pagó en `linea-grafica.service.ts`.
    // Por la misma razón el `existente` de más arriba se leyó de
    // `pagina.overlay_formats` ANTES de esta línea: es el único momento en
    // que ese array todavía apunta a los subdocumentos originales.
    const { errores, escritos, candidatos, salteadosPorEdicion } =
      sincronizarCapasDeFormatos(
        pagina.overlay_formats,
        pagina.font_path,
        pagina.font_color,
        { existeArchivo: (ruta) => existsSync(ruta) },
      );
    if (errores.length > 0) {
      conError.push(nombre);
      console.error(
        `✗   ${nombre}: 0 de ${candidatos} formatos con capas — la página NO se guardó\n    ${errores.join('\n    ')}`,
      );
      continue;
    }

    pagina.markModified('overlay_formats');
    if (!DRY_RUN) {
      await pagina.save();
    }
    actualizadas++;
    // Mismo criterio que `linea-grafica.service.ts`: un formato salteado no
    // es un error, pero un operador leyendo un muro de "OK" tiene que poder
    // distinguir "se reescribió con lo del paquete nuevo" de "se conservó
    // la composición editada a mano" — si no, el paquete de diseño trae un
    // logo nuevo y nadie entiende por qué esa página en particular no lo
    // refleja en el render.
    const notaEditados = salteadosPorEdicion.length
      ? ` — pila editada a mano preservada en: ${salteadosPorEdicion.join(', ')}`
      : '';
    console.log(
      `${DRY_RUN ? '[DRY_RUN] ' : ''}OK  ${nombre} (${medio.arquetipo}, ${escritos} formatos con capas)${notaEditados}`,
    );
  }

  console.log();
  console.log(
    `Actualizadas: ${actualizadas}  Sin página en Mongo: ${noEncontradas.length}  Con error: ${conError.length}`,
  );
  if (noEncontradas.length) {
    console.log('  Sin página:', noEncontradas.join(', '));
  }
  if (conError.length) {
    console.log('  Con error:', conError.join(', '));
  }

  await mongoose.disconnect();

  // Salida distinta de 0 si alguna página quedó afuera: el operador lee un
  // muro de ✓ y no distingue las 3 líneas de ✗ del medio. Un exit 0 con
  // páginas caídas es lo que hace que un deploy siga adelante con medios que
  // no pueden renderizar (misma regla que `migrate:capas`).
  if (conError.length > 0) {
    process.exit(1);
  }
}

migrar().catch((err) => {
  console.error('Migración falló:', err);
  process.exit(1);
});
