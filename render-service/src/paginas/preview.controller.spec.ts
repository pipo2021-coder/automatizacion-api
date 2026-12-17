import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { Response } from 'express';
import * as fsPromises from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { ASPECT_RATIO_BUCKETS, AspectRatioBucket, classifyAspectRatio } from '../render/geometry';
import { probeResolution } from '../render/probe';
import { RenderService } from '../render/render.service';
import { CapasService } from './capas.service';
import {
  PreviewController,
  bucketFisicoParaMuestra,
  rutaMuestra,
  tipoDeContenido,
} from './preview.controller';

// Mismo patrón que render.service.spec.ts: doblar el módulo entero de
// node:fs/promises para poder aserir sobre `unlink` sin tocar disco real.
jest.mock('node:fs/promises', () => ({
  readFile: jest.fn(),
  unlink: jest.fn(),
}));

function respuestaFalsa(): Response {
  return {
    header: jest.fn(),
    send: jest.fn(),
  } as unknown as Response;
}

describe('PreviewController', () => {
  let controller: PreviewController;
  const renderMock = jest.fn();
  const obtenerMock = jest.fn();
  const readFileMock = fsPromises.readFile as jest.Mock;
  const unlinkMock = fsPromises.unlink as jest.Mock;

  beforeEach(async () => {
    renderMock.mockReset();
    obtenerMock.mockReset();
    readFileMock.mockReset();
    unlinkMock.mockReset();
    readFileMock.mockResolvedValue(Buffer.from('fake-png-bytes'));
    unlinkMock.mockResolvedValue(undefined);
    // Por defecto la página SÍ tiene el formato pedido — la mayoría de los
    // tests de este archivo no están probando la precondición, así que no
    // deben chocar con ella. Los tests que sí la ejercitan sobreescriben
    // este mock puntualmente.
    obtenerMock.mockResolvedValue({ capas: [], canonical_width: 1080, canonical_height: 1920 });

    const module: TestingModule = await Test.createTestingModule({
      controllers: [PreviewController],
      providers: [
        { provide: RenderService, useValue: { render: renderMock } },
        { provide: CapasService, useValue: { obtener: obtenerMock } },
      ],
    }).compile();

    controller = module.get<PreviewController>(PreviewController);
  });

  describe('POST .../preview', () => {
    it('llama al RenderService real con la muestra y devuelve el PNG', async () => {
      renderMock.mockResolvedValue({ outputPath: '/tmp/x.png' });
      const res = respuestaFalsa();

      await controller.preview('p1', 'vertical', {}, res);

      expect(renderMock).toHaveBeenCalledWith(
        expect.objectContaining({
          pageId: 'p1',
          imagePath: expect.stringContaining('muestra-preview'),
        }),
      );
      expect(res.header).toHaveBeenCalledWith('Content-Type', 'image/png');
    });

  // El header salía fijo en 'image/png' mientras RenderService le pone al
  // output la MISMA extensión que la de la entrada, así que cambiar la
  // muestra a .jpg servía un JPEG anunciado como PNG. El test viejo
  // ('devuelve el PNG') no discriminaba: comparaba un literal contra otro
  // literal y pasaba con el bug puesto.
  describe('Content-Type', () => {
    it('anuncia el tipo real de los bytes, no uno fijo', async () => {
      renderMock.mockResolvedValue({ outputPath: '/tmp/x.jpg' });
      const res = respuestaFalsa();

      await controller.preview('p1', 'vertical', {}, res);

      expect(res.header).toHaveBeenCalledWith('Content-Type', 'image/jpeg');
    });

    it('falla ruidoso en vez de anunciar cualquier cosa', () => {
      expect(() => tipoDeContenido('/tmp/x.webm')).toThrow(/no sabe anunciar/);
    });

    // Ata cada uno de los 4 assets versionados (uno por bucket físico, ver
    // BUCKET_FISICO_DE en preview.controller.ts) al código: tiene que ser de
    // un tipo que el endpoint sepa anunciar. Sin esto, reemplazar cualquiera
    // por un formato exótico rompería el preview recién en producción.
    it.each(['vertical', 'horizontal', 'square', 'vertical_foto'])(
      'la muestra versionada de %s es de un tipo anunciable',
      (bucket) => {
        const path = rutaMuestra(bucket as AspectRatioBucket);
        expect(existsSync(path)).toBe(true);
        expect(() => tipoDeContenido(path)).not.toThrow();
      },
    );
  });

  // Bug real encontrado en la verificación manual de esta tarea: las
  // muestras vivían en `assets/default/`, que en producción es el volumen
  // NFS `render_assets_nfs` — YA POBLADO, así que Docker no siembra nada
  // nuevo ahí (solo siembra un volumen nombrado VACÍO). El síntoma habría
  // aparecido recién en el primer preview real de producción: `400 Archivo
  // de entrada no existe`, con el boot y el healthcheck en verde. Fix:
  // `muestras/` es un directorio propio de la imagen (COPY explícito en el
  // Dockerfile), nunca dentro de `assets/`.
  //
  // Este test recorre los SIETE buckets de ASPECT_RATIO_BUCKETS —no una
  // lista re-tipeada a mano— y resuelve la ruta con las mismas funciones
  // EXPORTADAS que usa `preview()` (`bucketFisicoParaMuestra` +
  // `rutaMuestra`), así que cierra a la vez tres agujeros: (a) que las
  // muestras existan donde el código de verdad las busca (este bug); (b)
  // que un `ventana_*` nuevo sin entrada en `VENTANA_BUCKET_FOR` no quede
  // silenciosamente cayendo al `?? bucket` defensivo de
  // `bucketFisicoParaMuestra` — caería, y este test fallaría porque no
  // existe `muestra-preview-ventana_X.png`; (c) que un bucket FÍSICO nuevo
  // en `geometry.ts` (que `validarFormatoBucket` aceptaría al toque) tenga
  // su muestra versionada — si no, este test es el único lugar que se
  // entera antes que un usuario real.
  it.each(ASPECT_RATIO_BUCKETS)(
    'existe una muestra real para el bucket físico que resuelve "%s"',
    (formato) => {
      const path = rutaMuestra(bucketFisicoParaMuestra(formato));
      expect(existsSync(path)).toBe(true);
    },
  );

  // Bug real encontrado en la verificación manual de esta tarea (curl +
  // Read contra el PNG devuelto), invisible para cualquier test que solo
  // mockee RenderService: con una sola muestra fija, pedir vertical,
  // horizontal, square o cualquier ventana_* devolvía SIEMPRE el mismo PNG
  // 1080x1920 — el `:formato` de la URL no participaba en absoluto en la
  // decisión (ver render.service.ts::resolveOverlayFormat, que clasifica el
  // aspect ratio REAL de la entrada, nunca lee `:formato`). Estos tests
  // prueban las dos mitades del arreglo: (a) contra los archivos REALES
  // (sin mockear fs/probe), que cada muestra versionada clasifica en el
  // bucket físico que su nombre promete — si alguien la reemplaza por la
  // proporción equivocada, esto lo atrapa sin necesitar un curl manual; (b)
  // contra el controller (RenderService mockeado), que pedir formatos
  // distintos manda `imagePath`s distintos — la mitad que la suite vieja no
  // tenía y que hizo que 421 tests pasaran con el bug puesto.
  describe('la muestra depende del :formato pedido (bug real, no cableado a ciegas)', () => {
    // (a) Ffprobe REAL contra cada archivo versionado — child_process no
    // está mockeado en este spec (solo node:fs/promises lo está), así que
    // esto ejecuta ffprobe de verdad, igual que render.service.ts en
    // producción.
    it.each<[string, AspectRatioBucket]>([
      ['vertical', 'vertical'],
      ['horizontal', 'horizontal'],
      ['square', 'square'],
      ['vertical_foto', 'vertical_foto'],
    ])('muestra-preview-%s.png clasifica como bucket físico "%s"', async (archivo, bucketEsperado) => {
      const path = rutaMuestra(archivo as AspectRatioBucket);
      const { width, height } = await probeResolution(path);
      expect(classifyAspectRatio(width, height)).toBe(bucketEsperado);
    });

    // (b) Formatos directos: la muestra usada es la del propio bucket.
    it.each(['vertical', 'horizontal', 'square', 'vertical_foto'])(
      'pedir el formato directo "%s" usa la muestra de ese mismo bucket',
      async (formato) => {
        renderMock.mockResolvedValue({ outputPath: '/tmp/x.png' });
        renderMock.mockClear();

        await controller.preview('p1', formato, {}, respuestaFalsa());

        expect(renderMock).toHaveBeenCalledWith(
          expect.objectContaining({
            imagePath: expect.stringContaining(`muestra-preview-${formato}.png`),
          }),
        );
      },
    );

    // (b) Formatos ventana_*: la muestra usada es la del bucket FÍSICO que
    // mapea a ese ventana_X (VENTANA_BUCKET_FOR invertido) — NUNCA la del
    // propio ventana_X, que ni siquiera es un bucket con ratio propio.
    it.each<[string, string]>([
      ['ventana_horizontal', 'horizontal'],
      ['ventana_square', 'square'],
      ['ventana_foto', 'vertical_foto'],
    ])('pedir "%s" usa la muestra del bucket físico "%s", no una propia', async (formato, fisicoEsperado) => {
      renderMock.mockResolvedValue({ outputPath: '/tmp/x.png' });
      renderMock.mockClear();

      await controller.preview('p1', formato, {}, respuestaFalsa());

      expect(renderMock).toHaveBeenCalledWith(
        expect.objectContaining({
          imagePath: expect.stringContaining(`muestra-preview-${fisicoEsperado}.png`),
        }),
      );
    });

    // La aserción que de verdad discrimina el bug tal como se manifestó: 2
    // formatos con bucket físico distinto tienen que pedir imágenes de
    // muestra DISTINTAS. Antes del fix, esto fallaba (mismo path siempre).
    it('vertical y horizontal piden muestras distintas entre sí', async () => {
      renderMock.mockResolvedValue({ outputPath: '/tmp/x.png' });

      renderMock.mockClear();
      await controller.preview('p1', 'vertical', {}, respuestaFalsa());
      const [[argVertical]] = renderMock.mock.calls;

      renderMock.mockClear();
      await controller.preview('p1', 'horizontal', {}, respuestaFalsa());
      const [[argHorizontal]] = renderMock.mock.calls;

      expect(argVertical.imagePath).not.toBe(argHorizontal.imagePath);
    });
  });

  // Bug real encontrado en la revisión de esta tarea: `resolveOverlayFormat`
  // (render.service.ts) cae en SILENCIO al bucket físico cuando el
  // ventana_X pedido no está configurado en la página — correcto para
  // publicación real, pero significa que pedir el preview de
  // "ventana_square" en una página SIN ese formato devolvía el render de
  // "square" sin ninguna señal. Mismo tipo de mentira silenciosa que el
  // Content-Type fijo, para un endpoint cuyo propósito entero es "mostrame
  // ESTE formato".
  describe('precondición: la página tiene que declarar el formato exacto', () => {
    it('consulta CapasService.obtener ANTES de llamar al render', async () => {
      renderMock.mockResolvedValue({ outputPath: '/tmp/x.png' });

      await controller.preview('p1', 'vertical', {}, respuestaFalsa());

      expect(obtenerMock).toHaveBeenCalledWith('p1', 'vertical');
    });

    it('propaga el 404 sin llegar a llamar al render cuando la página no tiene ese formato exacto', async () => {
      obtenerMock.mockRejectedValue(
        new NotFoundException('La página X no tiene el formato ventana_square.'),
      );

      await expect(
        controller.preview('p1', 'ventana_square', {}, respuestaFalsa()),
      ).rejects.toThrow(NotFoundException);
      expect(renderMock).not.toHaveBeenCalled();
    });
  });

    it('usa el titular que le manden y un default cuando no viene', async () => {
      renderMock.mockResolvedValue({ outputPath: '/tmp/x.png' });

      await controller.preview('p1', 'vertical', { titular: 'Mi titular' }, respuestaFalsa());
      expect(renderMock).toHaveBeenCalledWith(expect.objectContaining({ text: 'Mi titular' }));

      await controller.preview('p1', 'vertical', {}, respuestaFalsa());
      expect(renderMock).toHaveBeenCalledWith(
        expect.objectContaining({ text: expect.stringContaining(' ') }),
      );
    });

    // La segunda aserción del test de arriba (tal como la trae el brief de
    // la Task 7) NO discrimina el default: `toHaveBeenCalledWith` matchea
    // CUALQUIERA de los calls registrados, y el primer call de ese mismo
    // test ('Mi titular') ya tiene un espacio — así que esa aserción pasa
    // aunque el segundo call mande `text: undefined` (probado revirtiendo:
    // ver el reporte de esta tarea). Este test aparte sí discrimina: limpia
    // el mock ANTES del call sin titular, así que solo existe un call para
    // mirar.
    it('(discriminante) el default realmente viaja en el ÚNICO call cuando no viene titular', async () => {
      renderMock.mockResolvedValue({ outputPath: '/tmp/x.png' });
      renderMock.mockClear();

      await controller.preview('p1', 'vertical', {}, respuestaFalsa());

      expect(renderMock).toHaveBeenCalledTimes(1);
      const [[arg]] = renderMock.mock.calls;
      expect(typeof arg.text).toBe('string');
      expect(arg.text.length).toBeGreaterThan(0);
    });

    it('borra el archivo temporal después de mandarlo', async () => {
      renderMock.mockResolvedValue({ outputPath: '/tmp/x.png' });

      await controller.preview('p1', 'vertical', {}, respuestaFalsa());

      expect(unlinkMock).toHaveBeenCalledWith('/tmp/x.png');
    });

    it('propaga el 400 del render en vez de devolver un PNG roto', async () => {
      renderMock.mockRejectedValue(new BadRequestException('sin migrar a capas'));

      await expect(
        controller.preview('p1', 'vertical', {}, respuestaFalsa()),
      ).rejects.toThrow(BadRequestException);
      // Sin outputPath (render nunca llegó a resolver), no hay nada que
      // leer ni borrar — el finally de lectura/envío nunca se alcanza.
      expect(unlinkMock).not.toHaveBeenCalled();
    });

    // No basta con "modoRender viaja como algo" — tiene que ser
    // exactamente 'ventana' para los 3 buckets ventana_*, y 'normal' (no
    // 'ventana', no undefined que herede otro comportamiento) para los
    // cuatro físicos. Ver el comentario de diseño en render.service.ts:
    // sin el flag correcto, el render resuelve el bucket físico en vez del
    // formato de render que se quiere previsualizar.
    it('pide modoRender "ventana" para los tres formatos ventana_*', async () => {
      renderMock.mockResolvedValue({ outputPath: '/tmp/x.png' });

      for (const formato of ['ventana_horizontal', 'ventana_square', 'ventana_foto']) {
        renderMock.mockClear();
        await controller.preview('p1', formato, {}, respuestaFalsa());
        expect(renderMock).toHaveBeenCalledWith(
          expect.objectContaining({ modoRender: 'ventana' }),
        );
      }
    });

    it('pide modoRender "normal" (no "ventana") para los cuatro formatos físicos', async () => {
      renderMock.mockResolvedValue({ outputPath: '/tmp/x.png' });

      for (const formato of ['vertical', 'horizontal', 'square', 'vertical_foto']) {
        renderMock.mockClear();
        await controller.preview('p1', formato, {}, respuestaFalsa());
        expect(renderMock).toHaveBeenCalledWith(
          expect.objectContaining({ modoRender: 'normal' }),
        );
      }
    });

    it('rechaza un formato fuera de los siete buckets antes de llamar al render', async () => {
      await expect(
        controller.preview('p1', 'diagonal', {}, respuestaFalsa()),
      ).rejects.toThrow(BadRequestException);
      expect(renderMock).not.toHaveBeenCalled();
    });

    it('pasa bajada y categoria al render tal cual vienen en el body', async () => {
      renderMock.mockResolvedValue({ outputPath: '/tmp/x.png' });

      await controller.preview(
        'p1',
        'vertical',
        { titular: 'T', bajada: 'Una bajada', categoria: 'Política' },
        respuestaFalsa(),
      );

      expect(renderMock).toHaveBeenCalledWith(
        expect.objectContaining({ subtitle: 'Una bajada', categoria: 'Política' }),
      );
    });
  });
});
