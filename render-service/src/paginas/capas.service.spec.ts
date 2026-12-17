import {
  ArgumentMetadata,
  BadRequestException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import mongoose from 'mongoose';
import { PaginaDocument, PaginaSchema } from './paginas.schema';
import { CapasService } from './capas.service';
import { PaginasService } from './paginas.service';
import { Capa } from '../render/capas/capa.types';
import { validarCapas } from '../render/capas/validar-capas';
import { DocumentoCapasDto } from './dto/capas.dto';

const Model =
  mongoose.models.PaginaSpecCapas ??
  mongoose.model('PaginaSpecCapas', PaginaSchema);

// Tipadas explícitamente como `Capa` (no inferidas): sin la anotación, TS
// ensancha `tipo` a `string` y el objeto deja de ser asignable a `Capa[]`
// en `service.guardar(...)` más abajo — `nest build`/`tsc` lo rechazan
// aunque `ts-jest` (transpile-only por `isolatedModules`) no lo vea.
const contenido: Capa = {
  id: 'c1', nombre: 'Video', visible: true, bloqueada: false,
  x: 0, y: 0, w: 1080, h: 1920, tipo: 'contenido', ajuste: 'contener',
};
const titulo: Capa = {
  id: 't1', nombre: 'Título', visible: true, bloqueada: false,
  x: 60, y: 1400, w: 960, h: 130, tipo: 'titulo',
  fuente: './assets/default/DejaVuSans-Bold.ttf',
  tamano: 52, color: 'white', anchor: 'abajo', align: 'izquierda',
};

// Documento de Mongoose real, no un objeto literal: es la trampa de
// re-casteo de `DocumentArray` (Global Constraint #4 del brief de la
// Task 3) — un objeto plano preserva identidad en la reasignación y el
// test pasaría con el bug puesto.
function paginaDeMongoose(): PaginaDocument & { save: jest.Mock } {
  const doc = new Model({
    nombre: 'Test', fb_page_id: '1',
    font_path: './assets/default/DejaVuSans-Bold.ttf', font_color: 'white',
    overlay_formats: [
      {
        aspect_ratio: 'vertical',
        franja_svg_path: './assets/default/DejaVuSans-Bold.ttf',
        logo_svg_path: './assets/default/DejaVuSans-Bold.ttf',
        canonical_width: 1080, canonical_height: 1920,
        text_x: 60, text_y: 1530, font_size: 52,
        capas: [contenido, titulo],
      },
    ],
  }) as PaginaDocument & { save: jest.Mock };
  doc.save = jest.fn().mockResolvedValue(doc);
  return doc;
}

// Para `copiarDesde`: dos formatos reales — 'vertical' (1080x1920, YA
// compuesto, mismas capas que arriba) y 'horizontal' (1920x1080, SIN capas
// — es el destino en blanco que se arranca desde el otro).
function paginaDeMongooseConDosFormatos(): PaginaDocument & { save: jest.Mock } {
  const doc = new Model({
    nombre: 'Test', fb_page_id: '1',
    font_path: './assets/default/DejaVuSans-Bold.ttf', font_color: 'white',
    overlay_formats: [
      {
        aspect_ratio: 'vertical',
        franja_svg_path: './assets/default/DejaVuSans-Bold.ttf',
        logo_svg_path: './assets/default/DejaVuSans-Bold.ttf',
        canonical_width: 1080, canonical_height: 1920,
        text_x: 60, text_y: 1530, font_size: 52,
        capas: [contenido, titulo],
      },
      {
        aspect_ratio: 'horizontal',
        franja_svg_path: './assets/default/DejaVuSans-Bold.ttf',
        logo_svg_path: './assets/default/DejaVuSans-Bold.ttf',
        canonical_width: 1920, canonical_height: 1080,
        text_x: 60, text_y: 950, font_size: 45,
      },
    ],
  }) as PaginaDocument & { save: jest.Mock };
  doc.save = jest.fn().mockResolvedValue(doc);
  return doc;
}

describe('CapasService', () => {
  const findById = jest.fn();
  const service = new CapasService({ findById } as unknown as PaginasService);

  beforeEach(() => findById.mockReset());

  it('devuelve la pila con el lienzo canónico del formato', async () => {
    findById.mockResolvedValue(paginaDeMongoose());
    const r = await service.obtener('p1', 'vertical');
    expect(r.capas).toHaveLength(2);
    expect(r.canonical_width).toBe(1080);
    expect(r.canonical_height).toBe(1920);
  });

  it('404 si el formato no existe en la página', async () => {
    findById.mockResolvedValue(paginaDeMongoose());
    await expect(service.obtener('p1', 'square')).rejects.toThrow(NotFoundException);
  });

  it('guarda la pila EN EL DOCUMENTO y sella la fecha de edición', async () => {
    const pagina = paginaDeMongoose();
    findById.mockResolvedValue(pagina);

    await service.guardar('p1', 'vertical', [contenido, { ...titulo, x: 99 }]);

    // Se lee del documento, no del array que se le pasó: es la trampa de
    // re-casteo de Mongoose que ya costó dos rondas en la fase 1.
    const guardado = pagina.overlay_formats[0].capas!;
    expect(guardado[1].x).toBe(99);
    expect(pagina.overlay_formats[0].capas_editadas_en).toBeInstanceOf(Date);
    expect(pagina.save).toHaveBeenCalled();
  });

  // La pila inválida es una SIN capa de contenido. Antes este test usaba
  // `[contenido]` a secas —inválida solo porque faltaba el título—, pero esa
  // regla se removió (un diseño puede no tener zona de titular, ver
  // validar-capas.ts). Con el fixture viejo el test pasaba a verde por el
  // motivo equivocado: la pila ya no era rechazada.
  it('rechaza una pila que no valida y NO la guarda', async () => {
    const pagina = paginaDeMongoose();
    findById.mockResolvedValue(pagina);

    await expect(
      service.guardar('p1', 'vertical', [titulo]),
    ).rejects.toThrow(BadRequestException);

    expect(pagina.overlay_formats[0].capas).toHaveLength(2);
    expect(pagina.save).not.toHaveBeenCalled();
  });

  // Finding 2 (revisión de Task 3): `markModified` no tenía ningún test que
  // dependiera de él — los 4 tests de arriba pasan igual si se borra esa
  // línea, porque `save` es un `jest.fn()` que no le importa si el path fue
  // marcado modificado. Acá se espía la propia instancia de Mongoose (no un
  // mock manual) para comprobar que `guardar()` de verdad la llama con el
  // path correcto.
  it('marca "overlay_formats" como modificado antes de guardar (Finding 2)', async () => {
    const pagina = paginaDeMongoose();
    findById.mockResolvedValue(pagina);
    const markModifiedSpy = jest.spyOn(pagina, 'markModified');

    await service.guardar('p1', 'vertical', [contenido, { ...titulo, x: 7 }]);

    expect(markModifiedSpy).toHaveBeenCalledWith('overlay_formats');
  });

  // Finding 2 (revisión de Task 3), segunda parte: la ORDEN de las dos
  // asignaciones (`capas` antes de `capas_editadas_en`) tampoco la pinaba
  // nada — las dos viven en memoria antes del único `save()`, así que
  // invertirlas es indetectable para cualquier aserción sobre el estado
  // FINAL del documento. `jest.spyOn(obj, prop, 'set')` sí deja rastro: cada
  // spy llama al setter real de Mongoose (comprobado, el valor se sigue
  // asignando) y Jest numera CADA invocación de CUALQUIER mock con un orden
  // global (`mock.invocationCallOrder`), comparable entre los dos spies.
  // Verificado invirtiendo a mano las dos líneas de `capas.service.ts`: el
  // test de abajo pasa a fallar (ver informe de la Task 3).
  it('escribe la pila ANTES de sellar la fecha, nunca al revés (Finding 2, ordering)', async () => {
    const pagina = paginaDeMongoose();
    findById.mockResolvedValue(pagina);
    const overlay = pagina.overlay_formats[0];
    const capasSpy = jest.spyOn(overlay, 'capas', 'set');
    const selloSpy = jest.spyOn(overlay, 'capas_editadas_en', 'set');

    await service.guardar('p1', 'vertical', [contenido, { ...titulo, x: 7 }]);

    expect(capasSpy).toHaveBeenCalledTimes(1);
    expect(selloSpy).toHaveBeenCalledTimes(1);
    expect(capasSpy.mock.invocationCallOrder[0]).toBeLessThan(
      selloSpy.mock.invocationCallOrder[0],
    );
  });

  // Finding 1 (revisión de Task 3): el ValidationPipe GLOBAL (`transform:
  // true`, el mismo de main.ts y de capas.controller.ts) instancia cada
  // optional del DTO que el cliente NO mandó como key PROPIA en `undefined`
  // — no la omite. `capas` es Mixed, así que nada del lado de Mongoose la
  // descarta al escribir, y (comprobado contra un Mongo real corriendo en
  // este entorno, no simulado — ver el informe de la Task 3) una instancia
  // de clase con una key en `undefined` sobrevive el `save()` y el driver
  // la persiste como `null`. Sin el fix (`limpiarUndefinedProfundo` en
  // `capas.service.ts`), este test falla: `guardado` tendría 13 keys en
  // `undefined` en el título y 3 más en el relleno de la forma.
  describe('Finding 1 — keys undefined que produce el pipe global no llegan a Mongo', () => {
    const pipe = new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      expectedType: DocumentoCapasDto,
    });
    const metadata: ArgumentMetadata = { type: 'body', metatype: DocumentoCapasDto, data: '' };

    const tituloMinimo = {
      id: 't1', nombre: 'Título', visible: true, bloqueada: false,
      x: 60, y: 1400, w: 960, h: 130, tipo: 'titulo',
      fuente: './assets/default/DejaVuSans-Bold.ttf',
      tamano: 52, color: 'white', anchor: 'abajo', align: 'izquierda',
    };
    const formaSolidaMinima = {
      id: 'f1', nombre: 'Rect', visible: true, bloqueada: false,
      x: 0, y: 0, w: 10, h: 10, tipo: 'forma',
      relleno: { modo: 'solido', color: '#ffffff' },
    };

    // Deliberadamente NO reusa `limpiarUndefinedProfundo` (el propio fix) —
    // si el checker fuera la misma función que la implementación, un bug
    // compartido entre las dos haría pasar el test por el motivo
    // equivocado. Recorre TODO el árbol (objetos y arrays anidados) y
    // devuelve la ruta de cada key propia con valor `undefined`.
    function recolectarKeysUndefined(valor: unknown, ruta = ''): string[] {
      if (Array.isArray(valor)) {
        return valor.flatMap((v, i) => recolectarKeysUndefined(v, `${ruta}[${i}]`));
      }
      if (valor !== null && typeof valor === 'object') {
        return Object.entries(valor as Record<string, unknown>).flatMap(([clave, v]) => {
          const rutaCompleta = ruta ? `${ruta}.${clave}` : clave;
          if (v === undefined) return [rutaCompleta];
          return recolectarKeysUndefined(v, rutaCompleta);
        });
      }
      return [];
    }

    // Modela el ÚNICO efecto verificado del round-trip real por Mongo:
    // una key en `undefined` (que sobrevive hasta acá si el fix no corrió)
    // se persiste y se relee como `null` — comprobado contra un Mongo real
    // en este entorno (ver informe de la Task 3), NO usado para decidir
    // nada de la implementación, solo para reproducir en este test, sin
    // una conexión real a Mongo, lo que un GET real le devolvería al editor
    // después de un PUT sin el fix. Si el fix está presente, `valor` no
    // tiene ningún `undefined` para convertir y esta función es un no-op.
    function simularLoQueDevolveriaUnGetTrasMongo<T>(valor: T): T {
      if (Array.isArray(valor)) {
        return valor.map((v) => simularLoQueDevolveriaUnGetTrasMongo(v)) as unknown as T;
      }
      if (valor !== null && typeof valor === 'object') {
        const out: Record<string, unknown> = {};
        for (const [clave, v] of Object.entries(valor as Record<string, unknown>)) {
          out[clave] = v === undefined ? null : simularLoQueDevolveriaUnGetTrasMongo(v);
        }
        return out as T;
      }
      return valor;
    }

    it('lo ESCRITO en el documento (no la respuesta HTTP) no tiene ninguna key en undefined', async () => {
      const pagina = paginaDeMongoose();
      findById.mockResolvedValue(pagina);

      const transformado = (await pipe.transform(
        { capas: [contenido, tituloMinimo, formaSolidaMinima] },
        metadata,
      )) as unknown as DocumentoCapasDto;

      await service.guardar('p1', 'vertical', transformado.capas as unknown as Capa[]);

      // Se lee del DOCUMENTO (lo que de verdad viaja a `save()`), no de lo
      // que devolvió `guardar()` — la respuesta es justo lo que hoy esconde
      // el bug (`JSON.stringify` ya descarta los `undefined`).
      const guardado = pagina.overlay_formats[0].capas!;
      expect(recolectarKeysUndefined(guardado)).toEqual([]);
    });

    it('RONDA COMPLETA: lo guardado, releído y reenviado como un segundo PUT, sigue siendo aceptado', async () => {
      const pagina = paginaDeMongoose();
      findById.mockResolvedValue(pagina);

      const transformado = (await pipe.transform(
        { capas: [contenido, tituloMinimo, formaSolidaMinima] },
        metadata,
      )) as unknown as DocumentoCapasDto;

      await service.guardar('p1', 'vertical', transformado.capas as unknown as Capa[]);
      const guardado = pagina.overlay_formats[0].capas!;

      // Lo que un GET real devolvería después de este PUT (ver el helper
      // de arriba) — con el fix, esto es un no-op porque `guardado` ya no
      // tiene ningún `undefined` que convertir.
      const comoLoDevolveriaUnGet = simularLoQueDevolveriaUnGetTrasMongo(guardado);

      // El editor manda EXACTAMENTE eso de vuelta como el body de un
      // segundo PUT — pasa otra vez por el mismo pipe real.
      const segundaVuelta = (await pipe.transform(
        { capas: comoLoDevolveriaUnGet },
        metadata,
      )) as unknown as DocumentoCapasDto;

      const problemas = validarCapas(segundaVuelta.capas as unknown as Capa[], {
        existeArchivo: () => true,
      });
      expect(problemas).toEqual([]);

      await expect(
        service.guardar('p1', 'vertical', segundaVuelta.capas as unknown as Capa[]),
      ).resolves.toBeDefined();
    });
  });

  describe('copiarDesde (Task 5)', () => {
    it('reescala del canónico del origen al del destino y guarda EN EL DESTINO', async () => {
      const pagina = paginaDeMongooseConDosFormatos();
      findById.mockResolvedValue(pagina);

      const resultado = await service.copiarDesde('p1', 'horizontal', 'vertical');

      // Geometría: factorX = 1920/1080, factorY = 1080/1920 — la capa de
      // contenido ocupa el lienzo completo en origen (0,0,1080,1920), así
      // que en destino debe ocupar el lienzo completo de destino.
      const contenidoDestino = resultado.capas.find((c) => c.tipo === 'contenido')!;
      expect(contenidoDestino).toMatchObject({ x: 0, y: 0, w: 1920, h: 1080 });

      // El formato ORIGEN (vertical) no se toca — sigue con sus capas
      // propias, sin sello nuevo. La aserción sobre `capas_editadas_en`
      // (no solo el comentario) es la que de verdad prueba que copiar no
      // sella el origen — Minor de la revisión de Task 5.
      expect(pagina.overlay_formats[0].capas).toHaveLength(2);
      expect(pagina.overlay_formats[0].capas_editadas_en).toBeUndefined();

      // El DESTINO (horizontal) es el que queda con la pila reescalada y
      // sellado.
      const destinoDoc = pagina.overlay_formats[1];
      expect(destinoDoc.capas).toHaveLength(2);
      expect(destinoDoc.capas_editadas_en).toBeInstanceOf(Date);
      expect(resultado.canonical_width).toBe(1920);
      expect(resultado.canonical_height).toBe(1080);
      expect(pagina.save).toHaveBeenCalled();
    });

    it('404 si el formato de ORIGEN no existe en la página', async () => {
      findById.mockResolvedValue(paginaDeMongooseConDosFormatos());
      await expect(
        service.copiarDesde('p1', 'horizontal', 'square'),
      ).rejects.toThrow(NotFoundException);
    });

    it('404 si el formato de DESTINO no existe en la página', async () => {
      findById.mockResolvedValue(paginaDeMongooseConDosFormatos());
      await expect(
        service.copiarDesde('p1', 'square', 'vertical'),
      ).rejects.toThrow(NotFoundException);
    });

    // Constraint carried #1: nunca sellar sin haber persistido la pila —
    // copiarDesde reusa `guardar()`, que ya garantiza el orden
    // validar→escribir→sellar. Si el origen no tiene capas (formato nunca
    // compuesto), la pila reescalada queda vacía y `validarCapas` la
    // rechaza (sin capa de contenido ni de título) — copiarDesde no debe
    // sellar ni guardar nada en ese caso.
    it('rechaza copiar desde un origen sin capas propias, y no sella el destino', async () => {
      const pagina = paginaDeMongooseConDosFormatos();
      // 'horizontal' (destino en el otro sentido) no tiene `capas` seteadas.
      findById.mockResolvedValue(pagina);

      await expect(
        service.copiarDesde('p1', 'vertical', 'horizontal'),
      ).rejects.toThrow(BadRequestException);

      expect(pagina.overlay_formats[0].capas_editadas_en).toBeUndefined();
      expect(pagina.save).not.toHaveBeenCalled();
    });
  });
});
