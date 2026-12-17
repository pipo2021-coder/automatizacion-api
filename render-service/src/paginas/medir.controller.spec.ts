import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { CapasService } from './capas.service';
import { MedirController } from './medir.controller';
import { shrinkTextToWidth, wrapTextToFit } from '../render/text-wrap';

// Misma fuente real versionada que usa capas.controller.spec.ts — medir es
// exactamente la función que este endpoint ejecuta, así que mockear
// wrapTextToFit/shrinkTextToWidth dejaría los tests probando que el
// controller llama a una función, no que las líneas devueltas son las que
// FFmpeg va a dibujar. Ningún test de este archivo mockea `render/text-wrap`.
const FUENTE = './assets/default/DejaVuSans-Bold.ttf';
const CANONICAL_WIDTH = 1080;

const contenido = {
  id: 'c1', nombre: 'Video', visible: true, bloqueada: false,
  x: 0, y: 0, w: 1080, h: 1920, tipo: 'contenido', ajuste: 'contener',
};
const titulo = {
  id: 't1', nombre: 'Título', visible: true, bloqueada: false,
  x: 60, y: 1400, w: 960, h: 130, tipo: 'titulo',
  fuente: FUENTE,
  tamano: 52, color: 'white', anchor: 'abajo', align: 'izquierda',
};
// Sin `lineas` — el render usa `capa.lineas` crudo para título, dejando que
// wrapTextToFit aplique su propio default (LINE_HEIGHT_BUDGET=2).
const bajada = {
  id: 'b1', nombre: 'Bajada', visible: true, bloqueada: false,
  x: 60, y: 1600, w: 900, h: 100, tipo: 'bajada',
  fuente: FUENTE,
  tamano: 44, color: 'white', anchor: 'abajo', align: 'izquierda',
};
// anclaje 'fija' (default) sin max_width — dispara el fallback
// canonicalWidth - x - 40. x=900 lo achica a 140px, deliberadamente angosto
// para forzar un shrink real (no un no-op que pasaría con cualquier ancho
// grande y no probaría nada sobre la fórmula).
const chipFallbackFija = {
  id: 'chip-fija', nombre: 'Chip', visible: true, bloqueada: false,
  x: 900, y: 1200, w: 300, h: 60, tipo: 'chip',
  fuente: FUENTE,
  tamano: 34, color: 'white', anchor: 'abajo', align: 'izquierda',
};
// anclaje 'derecha' con margen=700 explícito — dispara el fallback
// canonicalWidth - margen - 40 = 340px, distinto del anterior (140px) para
// que un test que mezcle las dos ramas del fallback lo note.
const chipFallbackDerecha = {
  id: 'chip-derecha', nombre: 'Chip', visible: true, bloqueada: false,
  x: 60, y: 1200, w: 300, h: 60, tipo: 'chip', anclaje: 'derecha', margen: 700,
  fuente: FUENTE,
  tamano: 34, color: 'white', anchor: 'abajo', align: 'izquierda',
};
// `max_width` configurado explícitamente — gana siempre sobre el fallback,
// sea cual sea `x`/`anclaje`.
const chipConMaxWidth = {
  id: 'chip-mw', nombre: 'Chip', visible: true, bloqueada: false,
  x: 60, y: 1200, w: 300, h: 60, tipo: 'chip', max_width: 320,
  fuente: FUENTE,
  tamano: 34, color: 'white', anchor: 'abajo', align: 'izquierda',
};

describe('MedirController', () => {
  let controller: MedirController;
  const obtenerMock = jest.fn();

  beforeEach(async () => {
    obtenerMock.mockReset();
    obtenerMock.mockResolvedValue({
      capas: [
        contenido,
        titulo,
        bajada,
        chipFallbackFija,
        chipFallbackDerecha,
        chipConMaxWidth,
      ],
      canonical_width: CANONICAL_WIDTH,
      canonical_height: 1920,
    });

    const module: TestingModule = await Test.createTestingModule({
      controllers: [MedirController],
      providers: [{ provide: CapasService, useValue: { obtener: obtenerMock } }],
    }).compile();

    controller = module.get<MedirController>(MedirController);
  });

  describe('POST .../medir — título', () => {
    it('devuelve las líneas ya cortadas por wrapTextToFit', async () => {
      const r = await controller.medir('p1', 'vertical', {
        capaId: 't1',
        texto: 'Un titular largo que seguro necesita dos líneas o más',
      });
      expect(r.lineas.length).toBeGreaterThan(1);
      expect(r.lineas.join(' ')).toBe('Un titular largo que seguro necesita dos líneas o más');
    });

    it('devuelve el tamaño de fuente ya achicado, no el configurado', async () => {
      const r = await controller.medir('p1', 'vertical', {
        capaId: 't1',
        texto: 'Palabra '.repeat(60),
      });
      expect(r.fontSizePx).toBeLessThan(52);
    });

    // `mayusculas` (B4 del pedido del front, 2026-09-02) tiene que aplicarse
    // ANTES de medir en los dos lados. Si este endpoint lo ignorara, el
    // editor dibujaría un corte de línea distinto del que sale impreso.
    it('devuelve el texto en mayúsculas cuando la capa lo pide', async () => {
      obtenerMock.mockResolvedValue({
        capas: [contenido, { ...titulo, mayusculas: true }],
        canonical_width: CANONICAL_WIDTH,
        canonical_height: 1920,
      });

      const r = await controller.medir('p1', 'vertical', {
        capaId: 't1',
        texto: 'Un titular de prueba',
      });

      expect(r.lineas.join(' ')).toBe('UN TITULAR DE PRUEBA');
    });

    it('mide el texto YA en mayúsculas: el corte no es el del texto original', async () => {
      const texto = 'Titular largo que obliga a envolver en varias lineas seguro';
      const normal = await controller.medir('p1', 'vertical', { capaId: 't1', texto });

      obtenerMock.mockResolvedValue({
        capas: [contenido, { ...titulo, mayusculas: true }],
        canonical_width: CANONICAL_WIDTH,
        canonical_height: 1920,
      });
      const mayus = await controller.medir('p1', 'vertical', { capaId: 't1', texto });

      // En mayúsculas el mismo texto es más ancho: corta en más líneas o
      // entra con una fuente más chica. Si las dos cosas coinciden, se midió
      // sin transformar.
      const cortaIgual =
        normal.lineas.length === mayus.lineas.length &&
        normal.lineas.every((l, i) => l.toLocaleUpperCase('es') === mayus.lineas[i]);
      expect(cortaIgual && normal.fontSizePx === mayus.fontSizePx).toBe(false);
    });

    it('saca los emojis igual que el render, para que el editor no muestre lo que no se va a dibujar', async () => {
      const r = await controller.medir('p1', 'vertical', { capaId: 't1', texto: 'Hola 🎉 mundo' });
      expect(r.lineas.join(' ')).not.toContain('🎉');
    });

    // Regresión del hallazgo del reviewer: sin la normalización `capa.lineas
    // ?? undefined`, un `lineas: null` persistido desde Mongo (Task 5) llega
    // CRUDO al parámetro `lineHeightBudget` de wrapTextToFit — un default de
    // parámetro de JS solo sustituye `undefined`, nunca `null`, así que
    // `heightBudgetPx = null * fontSizePx` se evalúa a 0 y el chequeo de
    // presupuesto queda inalcanzable: la fuente se achica hasta el piso
    // absoluto (34px) en vez del resultado real de un presupuesto de 2
    // líneas (47px, para este texto/ancho/tamaño). Sin este test, revertir
    // la normalización deja los demás tests en verde — ninguno ejercita una
    // capa con `lineas` seteado.
    it('un lineas:null persistido da el mismo resultado que lineas ausente (no el piso de la falla de null*fontSizePx)', async () => {
      const texto = 'Palabra '.repeat(8);
      const conNullPersistido = { ...titulo, id: 't-null', lineas: null };
      obtenerMock.mockResolvedValueOnce({
        capas: [conNullPersistido],
        canonical_width: CANONICAL_WIDTH,
        canonical_height: 1920,
      });

      const rNull = await controller.medir('p1', 'vertical', { capaId: 't-null', texto });
      const rUndefined = await controller.medir('p1', 'vertical', { capaId: 't1', texto });

      expect(rNull.fontSizePx).toBe(rUndefined.fontSizePx);
      // Ancla contra el resultado real de wrapTextToFit con presupuesto
      // ausente — no un número mágico sin origen.
      const esperado = wrapTextToFit(texto, FUENTE, 52, 960, undefined);
      expect(rNull.fontSizePx).toBe(esperado.fontSizePx);
      expect(rNull.fontSizePx).not.toBe(34); // el piso de la falla, para que quede explícito qué se está evitando
    });

    it('404 si la capa no existe en ese formato', async () => {
      await expect(
        controller.medir('p1', 'vertical', { capaId: 'no-existe', texto: 'x' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('400 si la capa no es de texto', async () => {
      await expect(
        controller.medir('p1', 'vertical', { capaId: 'c1', texto: 'x' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rechaza un formato fuera de los siete buckets con BadRequestException antes de llamar al service', async () => {
      await expect(
        controller.medir('p1', 'diagonal', { capaId: 't1', texto: 'x' }),
      ).rejects.toThrow(BadRequestException);
      expect(obtenerMock).not.toHaveBeenCalled();
    });
  });

  describe('POST .../medir — bajada', () => {
    // Discrimina el bug real que motivó este cambio de regla: sin `capa.lineas
    // ?? SUBTITLE_LINE_HEIGHT_BUDGET` (1), una bajada sin `lineas` caía en el
    // default de 2 de wrapTextToFit (el que usa título) — divergente del
    // render, que SIEMPRE sustituye 1 para una bajada antes de llamar.
    it('sin `lineas`, usa el presupuesto de UNA línea (SUBTITLE_LINE_HEIGHT_BUDGET), no el de dos de wrapTextToFit', async () => {
      const texto = 'Una bajada bastante larga que necesita achicarse para entrar';
      const r = await controller.medir('p1', 'vertical', { capaId: 'b1', texto });

      const esperadoBudget1 = wrapTextToFit(texto, FUENTE, 44, 900, 1);
      const esperadoBudget2 = wrapTextToFit(texto, FUENTE, 44, 900, 2);
      // Los dos presupuestos dan resultados distintos para este texto — si
      // no discriminaran, este test no probaría nada.
      expect(esperadoBudget1.fontSizePx).not.toBe(esperadoBudget2.fontSizePx);

      expect(r.fontSizePx).toBe(esperadoBudget1.fontSizePx);
      expect(r.lineas.join(' ')).toBe(texto);
    });

    it('con `lineas` configurado, lo respeta igual que el título (no lo pisa con el default de bajada)', async () => {
      const texto = 'Una bajada bastante larga que necesita achicarse para entrar';
      const conLineas = { ...bajada, id: 'b-lineas', lineas: 3 };
      obtenerMock.mockResolvedValueOnce({
        capas: [conLineas],
        canonical_width: CANONICAL_WIDTH,
        canonical_height: 1920,
      });

      const r = await controller.medir('p1', 'vertical', { capaId: 'b-lineas', texto });
      const esperado = wrapTextToFit(texto, FUENTE, 44, 900, 3);
      expect(r.fontSizePx).toBe(esperado.fontSizePx);
    });
  });

  describe('POST .../medir — chip', () => {
    it('nunca wrappea a más de una línea (shrinkTextToWidth, no wrapTextToFit)', async () => {
      const r = await controller.medir('p1', 'vertical', {
        capaId: 'chip-fija',
        texto: 'ECONOMIA Y SOCIEDAD',
      });
      expect(r.lineas).toHaveLength(1);
      expect(r.lineas[0]).toBe('ECONOMIA Y SOCIEDAD');
    });

    it('sin max_width y anclaje "fija" (default), el techo es canonical_width - x - 40', async () => {
      const texto = 'ECONOMIA Y SOCIEDAD';
      const r = await controller.medir('p1', 'vertical', { capaId: 'chip-fija', texto });
      // chip-fija: x=900 -> techo = 1080 - 900 - 40 = 140
      const esperado = shrinkTextToWidth(texto, FUENTE, 34, CANONICAL_WIDTH - 900 - 40);
      expect(r.fontSizePx).toBe(esperado.fontSizePx);
      expect(esperado.fontSizePx).toBeLessThan(34); // ancho angosto a propósito, tiene que forzar shrink real
    });

    it('sin max_width y anclaje "derecha", el techo es canonical_width - margen - 40 (no x)', async () => {
      const texto = 'ECONOMIA Y SOCIEDAD';
      const r = await controller.medir('p1', 'vertical', { capaId: 'chip-derecha', texto });
      // chip-derecha: margen=700 -> techo = 1080 - 700 - 40 = 340 (distinto
      // del fallback "fija" de arriba con el mismo texto/tamaño — si el
      // controller usara la rama equivocada, este valor no coincidiría).
      const esperado = shrinkTextToWidth(texto, FUENTE, 34, CANONICAL_WIDTH - 700 - 40);
      expect(r.fontSizePx).toBe(esperado.fontSizePx);

      const conFormulaFija = shrinkTextToWidth(texto, FUENTE, 34, CANONICAL_WIDTH - 900 - 40);
      expect(r.fontSizePx).not.toBe(conFormulaFija.fontSizePx);
    });

    it('con max_width configurado, lo usa directo (ignora x/anclaje/margen)', async () => {
      const texto = 'ECONOMIA Y SOCIEDAD';
      const r = await controller.medir('p1', 'vertical', { capaId: 'chip-mw', texto });
      const esperado = shrinkTextToWidth(texto, FUENTE, 34, 320);
      expect(r.fontSizePx).toBe(esperado.fontSizePx);
    });

    it('saca los emojis igual que el título', async () => {
      const r = await controller.medir('p1', 'vertical', {
        capaId: 'chip-mw',
        texto: 'ECONOMIA 🎉',
      });
      expect(r.lineas[0]).not.toContain('🎉');
    });
  });
});
