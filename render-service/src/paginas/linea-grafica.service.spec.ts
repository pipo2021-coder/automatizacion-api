import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import * as fsPromises from 'node:fs/promises';
import AdmZip from 'adm-zip';
import mongoose from 'mongoose';
import { Pagina, PaginaDocument, PaginaSchema } from './paginas.schema';
import { generateFontPreviewPng } from './font-preview';
import { LineaGraficaService } from './linea-grafica.service';
import { PaginasService } from './paginas.service';
import { CapaContenido } from '../render/capas/capa.types';

jest.mock('node:fs/promises', () => ({
  access: jest.fn(),
  mkdir: jest.fn(),
  readFile: jest.fn(),
  writeFile: jest.fn(),
}));
jest.mock('adm-zip');
jest.mock('./font-preview', () => ({
  generateFontPreviewPng: jest.fn(),
}));

const VERTICAL_SVG = '<svg viewBox="0 0 1080 1920"><rect/></svg>';
const HORIZONTAL_SVG = '<svg viewBox="0 0 1920 1080"><rect/></svg>';
const FOTO_SVG = '<svg viewBox="0 0 1080 1350"><rect/></svg>';
// A logo with real visible artwork near the top of the artboard (bottom
// edge around y=150 of 1920) — used to verify the geometry calibration
// actually reacts to where the logo sits, instead of always falling back
// to the fixed-ratio heuristic like the trivial empty-rect fixtures above.
const LOGO_WITH_SHAPE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1920"><rect x="40" y="50" width="300" height="100" fill="black"/></svg>';

// Archivos versionados de verdad (los únicos assets que viajan en el repo).
// `recalibrar` reconstruye la pila de capas y `validarCapas` comprueba en
// disco cada ruta referenciada, así que sus fixtures no pueden usar rutas
// inventadas como el resto de los tests, que nunca llegan a esa validación
// con rutas ajenas a las que el propio upload acaba de escribir.
const FONDO_REAL = './assets/RADAR ILLIMANI/fondo-9x16.svg';
const LOGO_REAL = './assets/RADAR ILLIMANI/logo-9x16.svg';
const FUENTE_REAL = './assets/default/DejaVuSans-Bold.ttf';

// Capa "vieja" plausible con la que sembrar un formato: sirve para
// distinguir "se rearmo la pila" de "quedo como estaba". Tipada de verdad
// (CapaContenido) porque `paginaDeMongoose` recibe un Partial<Pagina>, no un
// literal suelto.
function capaVieja(id: string): CapaContenido {
  return {
    id,
    nombre: id,
    visible: true,
    bloqueada: false,
    x: 0,
    y: 0,
    w: 1,
    h: 1,
    tipo: 'contenido',
    ajuste: 'contener',
  };
}

function fakeEntry(entryName: string, content: string, isDirectory = false) {
  return {
    entryName,
    isDirectory,
    getData: () => Buffer.from(content, 'utf-8'),
  };
}

describe('LineaGraficaService', () => {
  let service: LineaGraficaService;
  const findByIdMock = jest.fn();

  beforeEach(async () => {
    findByIdMock.mockReset();
    (fsPromises.access as jest.Mock)
      .mockReset()
      .mockRejectedValue(new Error('ENOENT'));
    (fsPromises.mkdir as jest.Mock).mockReset().mockResolvedValue(undefined);
    // Default: any pre-existing-on-disk franja/logo the service reads back
    // (rather than a freshly uploaded buffer) resolves to a usable SVG —
    // individual tests override this when the exact content matters.
    (fsPromises.readFile as jest.Mock)
      .mockReset()
      .mockResolvedValue(Buffer.from(VERTICAL_SVG));
    (fsPromises.writeFile as jest.Mock)
      .mockReset()
      .mockResolvedValue(undefined);
    (generateFontPreviewPng as jest.Mock)
      .mockReset()
      .mockResolvedValue(Buffer.from('fake-png'));
    (AdmZip as unknown as jest.Mock).mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LineaGraficaService,
        { provide: PaginasService, useValue: { findById: findByIdMock } },
      ],
    }).compile();

    service = module.get<LineaGraficaService>(LineaGraficaService);
  });

  function mockZipEntries(entries: ReturnType<typeof fakeEntry>[]) {
    (AdmZip as unknown as jest.Mock).mockImplementation(() => ({
      getEntries: () => entries,
    }));
  }

  // Documento de Mongoose DE VERDAD, no un objeto plano. `new Model()`
  // castea sin necesitar conexión, que es lo único que hace falta acá — y
  // es lo único que puede distinguir el bug de su arreglo: al asignar
  // `pagina.overlay_formats = <array con objetos planos>`, Mongoose castea
  // cada plano a un subdocumento NUEVO, así que mutar el objeto local NO
  // toca lo que se va a guardar. Con `fakePagina` (un literal) esa
  // diferencia no existe: la identidad se preserva siempre y el test pasa
  // con el bug puesto.
  function paginaDeMongoose(
    overrides: Partial<Pagina> = {},
  ): PaginaDocument & { save: jest.Mock } {
    const Model =
      (mongoose.models.PaginaSpecLineaGrafica as mongoose.Model<Pagina>) ??
      mongoose.model<Pagina>('PaginaSpecLineaGrafica', PaginaSchema);
    const doc = new Model({
      nombre: 'Pagina Test',
      fb_page_id: '123',
      overlay_formats: [],
      ...overrides,
    }) as PaginaDocument & { save: jest.Mock };
    // Sin conexión no se puede guardar; lo que se comprueba es qué quedó en
    // el documento, no que Mongo lo haya recibido.
    doc.save = jest.fn().mockResolvedValue(doc);
    return doc;
  }

  function fakePagina(overrides: Record<string, unknown> = {}) {
    return {
      id: 'pagina-1',
      nombre: 'Pagina Test',
      overlay_formats: [] as Record<string, unknown>[],
      font_path: undefined as string | undefined,
      font_color: undefined as string | undefined,
      save: jest.fn().mockResolvedValue(undefined),
      markModified: jest.fn(),
      ...overrides,
    };
  }

  it('enables a brand new bucket when both fondo and logo are present, with heuristic geometry', async () => {
    const pagina = fakePagina();
    findByIdMock.mockResolvedValue(pagina);
    mockZipEntries([
      fakeEntry('FONDO VERTICAL.svg', VERTICAL_SVG),
      fakeEntry('LOGO VERTICAL.svg', VERTICAL_SVG),
    ]);

    const result = await service.aplicar('pagina-1', Buffer.from(''));

    expect(result.formatosHabilitados).toEqual(['vertical']);
    expect(result.formatosIncompletos).toEqual([]);
    expect(pagina.overlay_formats).toHaveLength(1);
    expect(pagina.overlay_formats[0]).toMatchObject({
      aspect_ratio: 'vertical',
      canonical_width: 1080,
      canonical_height: 1920,
      text_x: 80,
    });
    expect(pagina.save).toHaveBeenCalled();
  });

  it('enables a brand new vertical_foto (4:5) bucket, same as the other 3 buckets', async () => {
    const pagina = fakePagina();
    findByIdMock.mockResolvedValue(pagina);
    mockZipEntries([
      fakeEntry('FONDO 4X5.svg', FOTO_SVG),
      fakeEntry('LOGO 4X5.svg', FOTO_SVG),
    ]);

    const result = await service.aplicar('pagina-1', Buffer.from(''));

    expect(result.formatosHabilitados).toEqual(['vertical_foto']);
    expect(pagina.overlay_formats[0]).toMatchObject({
      aspect_ratio: 'vertical_foto',
      canonical_width: 1080,
      canonical_height: 1350,
      text_x: 70,
    });
  });

  it('calibrates text_y from the real logo bottom instead of a fixed ratio, when the logo has visible artwork', async () => {
    const pagina = fakePagina();
    findByIdMock.mockResolvedValue(pagina);
    mockZipEntries([
      fakeEntry('FONDO VERTICAL.svg', VERTICAL_SVG),
      fakeEntry('LOGO VERTICAL.svg', LOGO_WITH_SHAPE_SVG),
    ]);

    const result = await service.aplicar('pagina-1', Buffer.from(''));

    expect(result.formatosHabilitados).toEqual(['vertical']);
    // The logo's real bottom (~150) leaves plenty of clearance, so this
    // anchors at the preferred established-look position (1920 -
    // round(1920*0.20) = 1536) at the full heuristic font size
    // (round(1080*0.06) = 65) — nothing like the old fixed-ratio
    // fallback (998).
    expect(pagina.overlay_formats[0]).toMatchObject({
      text_x: 80,
      text_y: 1536,
      font_size: 65,
    });
  });

  it('also calibrates subtitle geometry for a brand new bucket, anchored below the calibrated title', async () => {
    const pagina = fakePagina();
    findByIdMock.mockResolvedValue(pagina);
    mockZipEntries([
      fakeEntry('FONDO VERTICAL.svg', VERTICAL_SVG),
      fakeEntry('LOGO VERTICAL.svg', LOGO_WITH_SHAPE_SVG),
    ]);

    await service.aplicar('pagina-1', Buffer.from(''));

    // Título calibrado en text_y=1536, font_size=65 (mismo caso que el test
    // de arriba) → subtitle_y = 1536 + round(1920*0.015) = 1565,
    // subtitle_font_size = round(65*0.55) = 36. font_color todavía no tenía
    // un valor válido en fakePagina() (undefined), así que resuelve al
    // default 'white' — el mismo valor que aplicar() termina asignando a
    // pagina.font_color por el mismo motivo.
    expect(pagina.overlay_formats[0]).toMatchObject({
      subtitle_y: 1565,
      subtitle_font_size: 36,
      subtitle_font_color: 'white',
    });
  });

  it('attaches an optional credito layer to a brand new bucket without requiring it', async () => {
    const pagina = fakePagina();
    findByIdMock.mockResolvedValue(pagina);
    mockZipEntries([
      fakeEntry('FONDO VERTICAL.svg', VERTICAL_SVG),
      fakeEntry('LOGO VERTICAL.svg', VERTICAL_SVG),
      fakeEntry('CREDITO VERTICAL.svg', VERTICAL_SVG),
    ]);

    const result = await service.aplicar('pagina-1', Buffer.from(''));

    expect(result.formatosHabilitados).toEqual(['vertical']);
    expect(pagina.overlay_formats[0].credito_svg_path).toContain(
      'credito-9x16.svg',
    );
  });

  it('leaves credito_svg_path unset when no credito is uploaded, without blocking the bucket', async () => {
    const pagina = fakePagina();
    findByIdMock.mockResolvedValue(pagina);
    mockZipEntries([
      fakeEntry('FONDO VERTICAL.svg', VERTICAL_SVG),
      fakeEntry('LOGO VERTICAL.svg', VERTICAL_SVG),
    ]);

    const result = await service.aplicar('pagina-1', Buffer.from(''));

    expect(result.formatosHabilitados).toEqual(['vertical']);
    expect(pagina.overlay_formats[0].credito_svg_path).toBeUndefined();
  });

  it('leaves a bucket incomplete when only the logo is provided and nothing pre-existed', async () => {
    const pagina = fakePagina();
    findByIdMock.mockResolvedValue(pagina);
    mockZipEntries([fakeEntry('LOGO HORIZONTAL.svg', HORIZONTAL_SVG)]);

    const result = await service.aplicar('pagina-1', Buffer.from(''));

    expect(result.formatosHabilitados).toEqual([]);
    expect(result.formatosIncompletos).toEqual(['horizontal']);
    expect(result.advertencias[0]).toContain('quedó incompleto');
    expect(pagina.overlay_formats).toHaveLength(0);
  });

  it('completes a previously-incomplete bucket by reusing the file already saved on disk', async () => {
    const pagina = fakePagina();
    findByIdMock.mockResolvedValue(pagina);
    mockZipEntries([fakeEntry('FONDO HORIZONTAL.svg', HORIZONTAL_SVG)]);
    (fsPromises.access as jest.Mock).mockImplementation((path: string) =>
      path.includes('logo-16x9.svg')
        ? Promise.resolve()
        : Promise.reject(new Error('ENOENT')),
    );

    const result = await service.aplicar('pagina-1', Buffer.from(''));

    expect(result.formatosHabilitados).toEqual(['horizontal']);
    expect(pagina.overlay_formats).toHaveLength(1);
    expect(pagina.overlay_formats[0].logo_svg_path).toContain('logo-16x9.svg');
  });

  it('updates paths and dimensions for an existing bucket but keeps its already-tuned text geometry', async () => {
    const pagina = fakePagina({
      overlay_formats: [
        {
          aspect_ratio: 'vertical',
          franja_svg_path: 'assets/Pagina Test/fondo-9x16.svg',
          logo_svg_path: 'assets/Pagina Test/logo-9x16.svg',
          canonical_width: 1080,
          canonical_height: 1920,
          text_x: 47,
          text_y: 1000,
          font_size: 64,
        },
      ],
    });
    findByIdMock.mockResolvedValue(pagina);
    mockZipEntries([fakeEntry('FONDO VERTICAL.svg', VERTICAL_SVG)]);

    const result = await service.aplicar('pagina-1', Buffer.from(''));

    expect(result.formatosHabilitados).toEqual(['vertical']);
    expect(pagina.overlay_formats).toHaveLength(1);
    expect(pagina.overlay_formats[0]).toMatchObject({
      text_x: 47,
      text_y: 1000,
      font_size: 64,
    });
  });

  it('uses the uploaded font and skips the default-font warning', async () => {
    const pagina = fakePagina();
    findByIdMock.mockResolvedValue(pagina);
    mockZipEntries([fakeEntry('MiFuente.ttf', 'fake-font-bytes')]);

    const result = await service.aplicar('pagina-1', Buffer.from(''));

    expect(pagina.font_path).toContain('fuente.ttf');
    expect(
      result.advertencias.some((a) => a.includes('fuente por defecto')),
    ).toBe(false);
  });

  it('falls back to the default font and warns when no font is uploaded and the página has none', async () => {
    const pagina = fakePagina();
    findByIdMock.mockResolvedValue(pagina);
    mockZipEntries([]);

    const result = await service.aplicar('pagina-1', Buffer.from(''));

    expect(pagina.font_path).toContain('DejaVuSans-Bold.ttf');
    expect(
      result.advertencias.some((a) => a.includes('fuente por defecto')),
    ).toBe(true);
  });

  it('keeps the existing font untouched when none is uploaded and the página already has one', async () => {
    const pagina = fakePagina({ font_path: 'assets/Pagina Test/fuente.ttf' });
    findByIdMock.mockResolvedValue(pagina);
    mockZipEntries([]);

    await service.aplicar('pagina-1', Buffer.from(''));

    expect(pagina.font_path).toBe('assets/Pagina Test/fuente.ttf');
  });

  it('treats the bulk-seed CAMBIAR_FONT_PATH/CAMBIAR_FONT_COLOR placeholders as unset, not as real values', async () => {
    const pagina = fakePagina({
      font_path: 'CAMBIAR_FONT_PATH',
      font_color: 'CAMBIAR_FONT_COLOR',
    });
    findByIdMock.mockResolvedValue(pagina);
    mockZipEntries([]);

    const result = await service.aplicar('pagina-1', Buffer.from(''));

    expect(pagina.font_path).toContain('DejaVuSans-Bold.ttf');
    expect(pagina.font_color).toBe('white');
    expect(
      result.advertencias.some((a) => a.includes('fuente por defecto')),
    ).toBe(true);
  });

  it('keeps a valid pre-existing font_color untouched (only placeholders get overwritten)', async () => {
    const pagina = fakePagina({
      font_path: 'assets/Pagina Test/fuente.ttf',
      font_color: '#ff0000',
    });
    findByIdMock.mockResolvedValue(pagina);
    mockZipEntries([]);

    await service.aplicar('pagina-1', Buffer.from(''));

    expect(pagina.font_color).toBe('#ff0000');
  });

  it('reports a warning and ignores files it cannot classify', async () => {
    const pagina = fakePagina();
    findByIdMock.mockResolvedValue(pagina);
    mockZipEntries([fakeEntry('mockup-reference.svg', VERTICAL_SVG)]);

    const result = await service.aplicar('pagina-1', Buffer.from(''));

    expect(
      result.advertencias.some((a) => a.includes('mockup-reference.svg')),
    ).toBe(true);
  });

  it('throws BadRequestException when the buffer is not a valid zip', async () => {
    findByIdMock.mockResolvedValue(fakePagina());
    (AdmZip as unknown as jest.Mock).mockImplementation(() => {
      throw new Error('not a zip');
    });

    await expect(
      service.aplicar('pagina-1', Buffer.from('not-a-zip')),
    ).rejects.toThrow(BadRequestException);
  });

  // ---- La pila de capas se escribe en cada alta/edición ----
  //
  // Desde que se borró el camino legacy del render, un formato sin `capas`
  // NO SE PUEDE RENDERIZAR: `render.service.ts` responde 400. O sea que
  // estos tres tests no cubren un extra, cubren que el módulo de
  // administración no produzca páginas muertas. Los tres fallan si se quita
  // la escritura de `capas`: el primero porque no hay pila, el segundo
  // porque la pila vieja no tiene la capa del crédito nuevo, y el tercero
  // porque la pila conserva el ancla anterior a la recalibración.
  describe('escritura de la pila de capas', () => {
    // Este test usa un documento de Mongoose REAL a propósito (ver
    // paginaDeMongoose): con un objeto plano pasaba igual con el bug puesto.
    // El bug era que el write-through mutaba el elemento del array LOCAL,
    // que para un formato nuevo ya no es el que quedó en el documento —
    // Mongoose lo casteó a un subdocumento nuevo al asignar. O sea que la
    // primerísima subida de cada página, el caso que este write-through
    // existe para cubrir, seguía guardando el formato sin `capas`.
    it('un formato nuevo nace con su pila de capas completa EN EL DOCUMENTO, no solo en el array local', async () => {
      const pagina = paginaDeMongoose({ font_path: FUENTE_REAL });
      findByIdMock.mockResolvedValue(pagina);
      mockZipEntries([
        fakeEntry('FONDO VERTICAL.svg', VERTICAL_SVG),
        fakeEntry('LOGO VERTICAL.svg', VERTICAL_SVG),
      ]);

      await service.aplicar('pagina-1', Buffer.from(''));

      // Se lee del documento, que es lo que save() persiste — no de la
      // variable que el service tuvo en la mano.
      const formato = pagina.overlay_formats[0];
      expect(formato.capas).toBeDefined();
      expect(formato.capas!.map((c) => c.tipo)).toEqual([
        'contenido',
        'imagen',
        'imagen',
        'titulo',
        'bajada',
      ]);
      // La capa de título tiene que reproducir la geometría recién
      // calculada, no valores por defecto: con anchor 'abajo', y + h es
      // exactamente el text_y del formato (es de donde sale el ancla real
      // del render — ver zonaYExacta en construir-pasos.ts).
      const titulo = formato.capas!.find((c) => c.tipo === 'titulo')!;
      expect(titulo.x).toBe(formato.text_x);
      expect(titulo.y + titulo.h).toBe(formato.text_y);
      expect(pagina.save).toHaveBeenCalled();
    });

    it('un re-upload que suma un crédito lo agrega como capa (antes quedaba fuera del render, en silencio)', async () => {
      const existente = {
        aspect_ratio: 'vertical' as const,
        franja_svg_path: FONDO_REAL,
        logo_svg_path: LOGO_REAL,
        canonical_width: 1080,
        canonical_height: 1920,
        text_x: 80,
        text_y: 1536,
        font_size: 65,
        capas: [{ id: 'viejo', tipo: 'contenido' }],
      };
      const pagina = fakePagina({
        overlay_formats: [existente],
        font_path: FUENTE_REAL,
      });
      findByIdMock.mockResolvedValue(pagina);
      mockZipEntries([fakeEntry('CREDITO VERTICAL.svg', VERTICAL_SVG)]);

      await service.aplicar('pagina-1', Buffer.from(''));

      const capas = (
        pagina.overlay_formats[0] as {
          capas: { id: string; archivo?: string }[];
        }
      ).capas;
      const credito = capas.find((c) => c.id === 'credito');
      expect(credito).toBeDefined();
      expect(credito!.archivo).toContain('credito-9x16.svg');
      // Y la pila se rearmó entera, no se le pegó una capa encima de la
      // anterior.
      expect(capas.some((c) => c.id === 'viejo')).toBe(false);
    });

    // Los 3 buckets ventana_* no los produce este módulo (ALL_BUCKETS son
    // los 4 físicos) pero SÍ existen en las páginas importadas de
    // ARQUETIPOS, y sus capas de texto llevan copiados la fuente y el color
    // de la página. Con el resync limitado a los buckets que este módulo
    // habilita, no había ningún camino que los volviera a armar: la página
    // terminaba renderizando el titular con dos colores/tipografías
    // distintas según el modoRender, sin error en ningún lado.
    it('un cambio de color a nivel página rearma TAMBIÉN los formatos ventana_*, que este módulo nunca habilita', async () => {
      const ventana = {
        aspect_ratio: 'ventana_horizontal' as const,
        franja_svg_path: FONDO_REAL,
        logo_svg_path: LOGO_REAL,
        canonical_width: 1920,
        canonical_height: 1080,
        text_x: 60,
        text_y: 950,
        font_size: 45,
        ventana_x: 0,
        ventana_y: 0,
        ventana_w: 960,
        ventana_h: 540,
        capas: [capaVieja('viejo')],
      };
      const vertical = {
        aspect_ratio: 'vertical' as const,
        franja_svg_path: FONDO_REAL,
        logo_svg_path: LOGO_REAL,
        canonical_width: 1080,
        canonical_height: 1920,
        text_x: 80,
        text_y: 1536,
        font_size: 65,
        capas: [capaVieja('viejo')],
      };
      const pagina = paginaDeMongoose({
        overlay_formats: [vertical, ventana],
        font_path: FUENTE_REAL,
        // Placeholder del seed masivo: `aplicar` lo reemplaza por 'white',
        // o sea que el color de la página CAMBIA en esta subida.
        font_color: 'CAMBIAR_FONT_COLOR',
      });
      findByIdMock.mockResolvedValue(pagina);
      // El .zip toca solo el bucket vertical.
      mockZipEntries([fakeEntry('FONDO VERTICAL.svg', VERTICAL_SVG)]);

      await service.aplicar(pagina.id, Buffer.from(''));

      expect(pagina.font_color).toBe('white');
      const formatoVentana = pagina.overlay_formats.find(
        (f) => f.aspect_ratio === 'ventana_horizontal',
      )!;
      const titulo = formatoVentana.capas!.find((c) => c.tipo === 'titulo') as
        { color: string } | undefined;
      expect(titulo).toBeDefined();
      expect(titulo!.color).toBe('white');
      expect(formatoVentana.capas!.some((c) => c.id === 'viejo')).toBe(false);
    });

    // El resync ampliado del hallazgo 4 alcanza formatos que esta subida no
    // tocó. Si uno de ESOS tiene un asset roto de antes (el ENOENT por
    // mayúsculas sobre el NFS ya pasó en producción), tirar 400 bloquearía
    // una subida por lo demás válida por algo que el admin ni siquiera puede
    // arreglar desde este módulo: los ventana_* no se suben por acá. Se
    // conserva su pila anterior —que sí validó cuando se escribió— y se
    // avisa. Un formato TOCADO que no valida sí sigue siendo 400.
    // La respuesta HTTP no es la única forma de enterarse: si el front
    // descarta `advertencias` (Step 3, residuo parkeado de la fase 1), una
    // divergencia real de fuente/color no dejaría ningún rastro server-side.
    it('un formato NO tocado con un asset roto no tumba la subida: conserva su pila, avisa en la respuesta Y loguea server-side', async () => {
      const ventanaRota = {
        aspect_ratio: 'ventana_horizontal' as const,
        franja_svg_path: './assets/NO EXISTE/fondo-16x9.svg',
        logo_svg_path: './assets/NO EXISTE/logo-16x9.svg',
        canonical_width: 1920,
        canonical_height: 1080,
        text_x: 60,
        text_y: 950,
        font_size: 45,
        ventana_x: 0,
        ventana_y: 0,
        ventana_w: 960,
        ventana_h: 540,
        capas: [capaVieja('pila-anterior')],
      };
      const vertical = {
        aspect_ratio: 'vertical' as const,
        franja_svg_path: FONDO_REAL,
        logo_svg_path: LOGO_REAL,
        canonical_width: 1080,
        canonical_height: 1920,
        text_x: 80,
        text_y: 1536,
        font_size: 65,
        capas: [capaVieja('viejo')],
      };
      const pagina = paginaDeMongoose({
        overlay_formats: [vertical, ventanaRota],
        font_path: FUENTE_REAL,
        // Cambia el color de la página ⇒ se intenta resincronizar TODO.
        font_color: 'CAMBIAR_FONT_COLOR',
      });
      findByIdMock.mockResolvedValue(pagina);
      mockZipEntries([fakeEntry('FONDO VERTICAL.svg', VERTICAL_SVG)]);
      const warnSpy = jest.spyOn(Logger.prototype, 'warn');

      const resultado = await service.aplicar(pagina.id, Buffer.from(''));

      // No tiró 400, y el formato que el .zip SÍ tocó se rearmó.
      const v = pagina.overlay_formats.find(
        (f) => f.aspect_ratio === 'vertical',
      )!;
      expect(v.capas!.some((c) => c.id === 'viejo')).toBe(false);
      // El roto conserva exactamente la pila que ya tenía...
      const rota = pagina.overlay_formats.find(
        (f) => f.aspect_ratio === 'ventana_horizontal',
      )!;
      expect(rota.capas).toEqual([capaVieja('pila-anterior')]);
      // ...y la divergencia queda dicha, que es lo contrario de silenciosa,
      // tanto en la respuesta HTTP...
      expect(resultado.advertencias).toContainEqual(
        expect.stringContaining('ventana_horizontal'),
      );
      // ...como en el log del servidor — si el front descarta la respuesta,
      // esto es lo único que queda.
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('ventana_horizontal'),
      );
      warnSpy.mockRestore();
    });

    it('un formato habilitado pero NO tocado por el .zip conserva su pila cuando la fuente y el color de la página no cambian', async () => {
      const vertical = {
        aspect_ratio: 'vertical' as const,
        franja_svg_path: FONDO_REAL,
        logo_svg_path: LOGO_REAL,
        canonical_width: 1080,
        canonical_height: 1920,
        text_x: 80,
        text_y: 1536,
        font_size: 65,
        capas: [capaVieja('viejo-vertical')],
      };
      const horizontal = {
        aspect_ratio: 'horizontal' as const,
        franja_svg_path: FONDO_REAL,
        logo_svg_path: LOGO_REAL,
        canonical_width: 1920,
        canonical_height: 1080,
        text_x: 60,
        text_y: 950,
        font_size: 45,
        capas: [capaVieja('viejo-horizontal')],
      };
      const pagina = paginaDeMongoose({
        overlay_formats: [vertical, horizontal],
        font_path: FUENTE_REAL,
        font_color: 'white',
      });
      findByIdMock.mockResolvedValue(pagina);
      mockZipEntries([fakeEntry('FONDO VERTICAL.svg', VERTICAL_SVG)]);

      await service.aplicar(pagina.id, Buffer.from(''));

      const v = pagina.overlay_formats.find(
        (f) => f.aspect_ratio === 'vertical',
      )!;
      const h = pagina.overlay_formats.find(
        (f) => f.aspect_ratio === 'horizontal',
      )!;
      // El tocado se rearmó...
      expect(v.capas!.some((c) => c.id === 'viejo-vertical')).toBe(false);
      // ...y el que nadie tocó quedó como estaba. Rearmarlo sería
      // destructivo en cuanto la fase 2 permita editar la pila a mano.
      expect(h.capas).toEqual([capaVieja('viejo-horizontal')]);
    });

    it('recalibrar mueve el ancla de la capa de título, no solo el campo viejo que ya nadie lee', async () => {
      const existente = {
        aspect_ratio: 'vertical' as const,
        franja_svg_path: FONDO_REAL,
        logo_svg_path: LOGO_REAL,
        canonical_width: 1080,
        canonical_height: 1920,
        text_x: 47,
        text_y: 1000,
        font_size: 64,
        capas: [
          { id: 'contenido', tipo: 'contenido' },
          { id: 'titulo', tipo: 'titulo', x: 47, y: 872, h: 128 },
        ],
      };
      const pagina = fakePagina({
        overlay_formats: [existente],
        font_path: FUENTE_REAL,
      });
      findByIdMock.mockResolvedValue(pagina);
      (fsPromises.readFile as jest.Mock).mockResolvedValueOnce(
        Buffer.from(LOGO_WITH_SHAPE_SVG),
      );

      const result = await service.recalibrar('pagina-1', 'vertical');

      // Mismos valores que el test de recalibración de más abajo (text_y
      // 1536), pero comprobados donde el render los lee de verdad.
      const titulo = (
        result as unknown as {
          capas: { tipo: string; x: number; y: number; h: number }[];
        }
      ).capas.find((c) => c.tipo === 'titulo')!;
      expect(titulo.y + titulo.h).toBe(1536);
      expect(titulo.x).toBe(80);
    });

    // Propiedad de seguridad de toda la fase 2 (Task 1): el .zip SIGUE
    // funcionando igual que hoy —es el único camino que tienen las 44
    // páginas sin línea gráfica hasta que exista el editor— pero una pila
    // que el editor ya haya diseñado a mano no se pisa nunca, ni siquiera
    // cuando el .zip trae fondo/logo nuevos para ESE mismo formato.
    // Documento de Mongoose real a propósito (ver paginaDeMongoose): un
    // objeto plano no distingue "se reescribió el subdocumento" de "se
    // mutó el original".
    it('una subida de zip no pisa una pila editada a mano, y lo avisa', async () => {
      const vertical = {
        aspect_ratio: 'vertical' as const,
        franja_svg_path: FONDO_REAL,
        logo_svg_path: LOGO_REAL,
        canonical_width: 1080,
        canonical_height: 1920,
        text_x: 80,
        text_y: 1536,
        font_size: 65,
        capas: [capaVieja('a-mano')],
        capas_editadas_en: new Date('2026-08-30T12:00:00Z'),
      };
      const pagina = paginaDeMongoose({
        overlay_formats: [vertical],
        font_path: FUENTE_REAL,
      });
      findByIdMock.mockResolvedValue(pagina);
      // El .zip SÍ toca el formato vertical — trae fondo y logo nuevos — y
      // aun así la pila editada a mano tiene que sobrevivir intacta.
      mockZipEntries([
        fakeEntry('FONDO VERTICAL.svg', VERTICAL_SVG),
        fakeEntry('LOGO VERTICAL.svg', VERTICAL_SVG),
      ]);

      const resultado = await service.aplicar(pagina.id, Buffer.from(''));

      expect(pagina.overlay_formats[0].capas).toEqual([capaVieja('a-mano')]);
      expect(resultado.advertencias).toContainEqual(
        expect.stringContaining('editada a mano'),
      );
    });

    // Coverage gap real (hallazgo Critical de la revisión final de rama): el
    // test de arriba usa VERTICAL_SVG para el fondo VIEJO y el NUEVO, así
    // que el viewBox nunca cambia y el bug queda invisible — pasaba igual
    // con `canonical_width/height` reescritos sin tocar la pila. Acá el
    // fondo nuevo SÍ cambia de viewBox (el doble en cada eje: 1080x1920 →
    // 2160x3840). Sin el fix, `capas` se quedaría en las coordenadas viejas
    // mientras el lienzo se redeclara al doble por debajo — exactamente lo
    // que en el render hace que `esLienzoCompleto` (construir-pasos.ts) dé
    // `false` y la pipeline abandone scale+pad por scale+crop, recortando
    // el contenido del usuario.
    it('una subida de zip con OTRO viewBox reescala la pila sellada al lienzo nuevo, en proporción', async () => {
      const capaEditada: CapaContenido = {
        ...capaVieja('contenido-mano'),
        x: 100,
        y: 200,
        w: 800,
        h: 1500,
      };
      const vertical = {
        aspect_ratio: 'vertical' as const,
        franja_svg_path: FONDO_REAL,
        logo_svg_path: LOGO_REAL,
        canonical_width: 1080,
        canonical_height: 1920,
        text_x: 80,
        text_y: 1536,
        font_size: 65,
        capas: [capaEditada],
        capas_editadas_en: new Date('2026-08-30T12:00:00Z'),
      };
      const pagina = paginaDeMongoose({
        overlay_formats: [vertical],
        font_path: FUENTE_REAL,
      });
      findByIdMock.mockResolvedValue(pagina);
      mockZipEntries([
        fakeEntry(
          'FONDO VERTICAL.svg',
          '<svg viewBox="0 0 2160 3840"><rect/></svg>',
        ),
        fakeEntry('LOGO VERTICAL.svg', VERTICAL_SVG),
      ]);

      const resultado = await service.aplicar(pagina.id, Buffer.from(''));

      const formato = pagina.overlay_formats[0];
      expect(formato.canonical_width).toBe(2160);
      expect(formato.canonical_height).toBe(3840);
      // La pila sellada se reescala EN PROPORCIÓN al lienzo nuevo — no se
      // queda en las coordenadas viejas (el bug) ni se rearma desde cero
      // (pisaría lo que el admin acomodó a mano).
      expect(formato.capas).toEqual([
        { ...capaEditada, x: 200, y: 400, w: 1600, h: 3000 },
      ]);
      expect(resultado.advertencias).toContainEqual(
        expect.stringContaining('editada a mano'),
      );
    });
  });

  describe('recalibrar', () => {
    it('throws NotFoundException when the página does not have that formato configured', async () => {
      const pagina = fakePagina({ overlay_formats: [] });
      findByIdMock.mockResolvedValue(pagina);

      await expect(service.recalibrar('pagina-1', 'vertical')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('propagates NotFoundException from PaginasService when the página does not exist', async () => {
      findByIdMock.mockRejectedValue(
        new NotFoundException('Página pagina-1 no encontrada'),
      );

      await expect(service.recalibrar('pagina-1', 'vertical')).rejects.toThrow(
        NotFoundException,
      );
    });

    // I1 de la revisión de Task 1: sin este guard, recalibrar devolvía 200
    // con las coordenadas nuevas en el log de éxito y NO tocaba `capas`
    // (protegida por el mismo mecanismo del .zip) — el admin creía que
    // recalibró y el render seguía exactamente igual. Se corta con 409
    // ANTES de guardar nada, no después: `pagina.save` no se llama.
    it('throws ConflictException when the formato has its pila hand-edited, and saves nothing', async () => {
      const overlayFormat = {
        aspect_ratio: 'vertical' as const,
        franja_svg_path: FONDO_REAL,
        logo_svg_path: LOGO_REAL,
        canonical_width: 1080,
        canonical_height: 1920,
        text_x: 47,
        text_y: 1000,
        font_size: 64,
        capas: [capaVieja('a-mano')],
        capas_editadas_en: new Date('2026-08-30T12:00:00Z'),
      };
      const pagina = fakePagina({
        overlay_formats: [overlayFormat],
        font_path: FUENTE_REAL,
      });
      findByIdMock.mockResolvedValue(pagina);
      (fsPromises.readFile as jest.Mock).mockResolvedValueOnce(
        Buffer.from(LOGO_WITH_SHAPE_SVG),
      );

      await expect(service.recalibrar('pagina-1', 'vertical')).rejects.toThrow(
        ConflictException,
      );
      expect(pagina.save).not.toHaveBeenCalled();
      // La pila que el editor diseñó sigue siendo exactamente la que había.
      expect(overlayFormat.capas).toEqual([capaVieja('a-mano')]);
    });

    it('recalculates text_x/text_y/font_size from the real logo and overwrites the previous values', async () => {
      const overlayFormat = {
        aspect_ratio: 'vertical' as const,
        franja_svg_path: FONDO_REAL,
        logo_svg_path: LOGO_REAL,
        canonical_width: 1080,
        canonical_height: 1920,
        text_x: 47,
        text_y: 1000,
        font_size: 64,
      };
      const pagina = fakePagina({
        overlay_formats: [overlayFormat],
        font_path: FUENTE_REAL,
      });
      findByIdMock.mockResolvedValue(pagina);
      (fsPromises.readFile as jest.Mock).mockResolvedValueOnce(
        Buffer.from(LOGO_WITH_SHAPE_SVG),
      );

      const result = await service.recalibrar('pagina-1', 'vertical');

      // LOGO_WITH_SHAPE_SVG's real bottom (~150) leaves plenty of clearance,
      // so this lands at the same preferred-position values a brand new
      // upload would get (see linea-grafica-geometry.spec.ts) — text_x from
      // the new per-bucket default (80), not the página's old hand-tuned 47.
      expect(result).toMatchObject({
        text_x: 80,
        text_y: 1536,
        font_size: 65,
      });
      expect(pagina.save).toHaveBeenCalled();
      expect(pagina.markModified).toHaveBeenCalledWith('overlay_formats');
    });

    it('also recalculates subtitle geometry, anchored below the recalibrated title', async () => {
      const overlayFormat = {
        aspect_ratio: 'vertical' as const,
        franja_svg_path: FONDO_REAL,
        logo_svg_path: LOGO_REAL,
        canonical_width: 1080,
        canonical_height: 1920,
        text_x: 47,
        text_y: 1000,
        font_size: 64,
        subtitle_y: 1100,
        subtitle_font_size: 30,
        subtitle_font_color: '#000000',
      };
      const pagina = fakePagina({
        overlay_formats: [overlayFormat],
        font_color: '#ff0000',
        font_path: FUENTE_REAL,
      });
      findByIdMock.mockResolvedValue(pagina);
      (fsPromises.readFile as jest.Mock).mockResolvedValueOnce(
        Buffer.from(LOGO_WITH_SHAPE_SVG),
      );

      const result = await service.recalibrar('pagina-1', 'vertical');

      // Título recalculado a text_y=1536, font_size=65 (mismo que el test
      // de arriba) → subtitle_y=1565, subtitle_font_size=36, y
      // subtitle_font_color toma el font_color YA VÁLIDO de la página
      // (#ff0000), no el default.
      expect(result).toMatchObject({
        subtitle_y: 1565,
        subtitle_font_size: 36,
        subtitle_font_color: '#ff0000',
      });
    });
  });
});
