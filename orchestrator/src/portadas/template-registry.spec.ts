import * as fs from 'fs';
import * as path from 'path';
import Handlebars from 'handlebars';
import { registrarPartialsPortada } from './portada-partials';
import { NotFoundException } from '@nestjs/common';
import { TemplateRegistry } from './template-registry';

const SLUGS_ESPERADOS: Record<string, number> = {
  'radar-illimani': 11,
  'de-la-ceja': 9,
  'oriente-noticias': 9,
  'cocha-trending': 9,
  'mineria-40-oruro': 11,
  // Rehecho el 2026-08-05 sobre la estructura de La Prensa: de 13 slots a 6.
  'soy-paceno': 11,
  'voces-de-moxos': 9,
  'potosi-conecta': 11,
  'sucre-click': 11,
  'la-voz-de-charcas': 9,
  // Bajó de 18 a 13: el bloque LA AGENDA (5 espacios) se reemplazó por la
  // franja de servicio (dólar, UFV, clima), que no consume espacios de noticia.
  'tarija-al-dia': 11,
  'guadalquivir-reporte': 11,
  'amazonas-news': 11,
  'pando-digital': 11,
  'pulso-del-beni': 11,
  'cerro-abierto': 10,
  'altura-digital': 11,
  'pulso-orureno': 11,
  'voces-del-oriente': 9,
  'pulso-del-valle': 11,
};

// Lee el template.json crudo (no la proyección tipada de la registry) para
// construir un contexto sintético que cubra CUALQUIER placeholder usado en
// el .hbs — incluye campos que no son un presupuesto [min,max] literal
// (arrays "decks"/"flechas" con {cantidad, chars}) y campos de diseño que
// no tienen presupuesto propio en el JSON (categoria/credito/tema).
function leerJsonCrudo(slug: string): any {
  const rutaJson = path.join(process.cwd(), 'portada-templates', slug, 'template.json');
  return JSON.parse(fs.readFileSync(rutaJson, 'utf-8'));
}

function contextoSintetico(rawMeta: any): Record<string, unknown> {
  const contexto: Record<string, unknown> = {
    nombre_pagina: 'Página Sintética',
    url: 'www.sintetico.test',
    whatsapp: '+591 700 00000',
    fecha_larga: 'Jueves 30 de julio de 2026',
    dia_semana: 'jueves',
    dia_numero: '30',
    logo_data_uri: 'data:image/svg+xml;base64,AAAA',
    logo_blanco_data_uri: 'data:image/svg+xml;base64,BBBB',
    indicadores: { dolar: 'Bs 11,80', ufv: '2,68', clima: '19°/-3°' },
  };

  for (const slot of rawMeta.slots) {
    const datosSlot: Record<string, unknown> = {};
    for (const [key, value] of Object.entries<unknown>(slot)) {
      if (['posicion', 'zona', 'foto', 'regla'].includes(key)) continue;
      if (Array.isArray(value) && value.length === 2 && typeof value[0] === 'number') {
        datosSlot[key] = `SINTETICO-S${slot.posicion}-${key}`;
      } else if (value && typeof value === 'object' && Array.isArray((value as any).chars)) {
        const cantidad = (value as any).cantidad ?? 2;
        datosSlot[key] = Array.from(
          { length: cantidad },
          (_, i) => `SINTETICO-S${slot.posicion}-${key}-${i}`,
        );
      }
    }
    // Campos de diseño sin presupuesto propio en el JSON, usados por el hbs
    // en distintos templates (categoría de nota, crédito de foto, tema del
    // recuadro de De la Ceja) — se agregan siempre; si el hbs no los usa,
    // Handlebars los ignora sin efecto.
    datosSlot.categoria = `SINTETICO-S${slot.posicion}-categoria`;
    datosSlot.credito = `SINTETICO-S${slot.posicion}-credito`;
    datosSlot.tema = `SINTETICO-S${slot.posicion}-tema`;
    if (slot.foto) {
      datosSlot.imagen_data_uri = `data:image/jpeg;base64,SINTETICO-S${slot.posicion}`;
    }
    contexto[`s${slot.posicion}`] = datosSlot;
  }

  return contexto;
}

// Los templates usan partials compartidos (la franja de servicio). Compilar
// un `.hbs` sin registrarlos falla con "The partial servicio could not be
// found" — en producción los registra html-builder.
registrarPartialsPortada(Handlebars);

describe('TemplateRegistry', () => {
  let registry: TemplateRegistry;

  beforeEach(() => {
    registry = new TemplateRegistry();
  });

  describe('listar', () => {
    it('lista los 20 slugs migrados con su total_slots correcto', () => {
      const metas = registry.listar();
      const porSlug = new Map(metas.map((m) => [m.slug, m]));

      for (const [slug, totalSlots] of Object.entries(SLUGS_ESPERADOS)) {
        expect(porSlug.has(slug)).toBe(true);
        expect(porSlug.get(slug)?.total_slots).toBe(totalSlots);
      }
    });
  });

  describe('resolver', () => {
    it('devuelve un hbs que compila con Handlebars y referencia s1/nombre_pagina', () => {
      const { hbs } = registry.resolver('radar-illimani');

      expect(() => Handlebars.compile(hbs)).not.toThrow();
      expect(hbs).toContain('{{s1.');
      expect(hbs).toContain('{{nombre_pagina}}');
    });

    it('lanza NotFoundException si el slug no existe', () => {
      expect(() => registry.resolver('no-existe')).toThrow(NotFoundException);
    });

    it.each(Object.keys(SLUGS_ESPERADOS))(
      'compila %s con un contexto sintético completo sin dejar placeholders sin resolver',
      (slug) => {
        const { meta, hbs } = registry.resolver(slug);
        const rawMeta = leerJsonCrudo(slug);
        const contexto = contextoSintetico(rawMeta);

        const template = Handlebars.compile(hbs);
        const salida = template(contexto);

        expect(salida).not.toContain('{{');
        expect(salida).toContain(`SINTETICO-S1-titulo`);
        expect(meta.total_slots).toBe(SLUGS_ESPERADOS[slug]);
      },
    );
  });

  describe('estructuras', () => {
    it('expone estructuras.decks.cantidad = 3 en el slot 1 de de-la-ceja', () => {
      const { meta } = registry.resolver('de-la-ceja');
      const slot1 = meta.slots.find((s) => s.posicion === 1);

      expect(slot1?.estructuras.decks).toEqual({ cantidad: 3, chars: [80, 108] });
    });
  });

  // Task 23: parseo de editor_ia (identidad del medio) y criterio por slot.
  // Los extractores se testean con raws sintéticos (cubren los casos
  // inválidos); el camino desde disco lo cubre el test de abajo sobre los
  // templates reales, que desde la Task 24 traen todos su bloque editor_ia.
  describe('editor_ia y criterio (Task 23)', () => {
    it('extrae identidad/tono/criterios_slots de un bloque válido', () => {
      const editorIa = (registry as any).extraerEditorIa({
        editor_ia: {
          identidad: 'Medio alteño combativo',
          tono: 'frontal',
          criterios_slots: { '1': 'la más dura' },
        },
      });
      expect(editorIa).toEqual({
        identidad: 'Medio alteño combativo',
        tono: 'frontal',
        criterios_slots: { '1': 'la más dura' },
      });
    });

    it('bloque ausente o con identidad/tono mal tipados se descarta entero (undefined, no tira)', () => {
      expect((registry as any).extraerEditorIa({})).toBeUndefined();
      expect((registry as any).extraerEditorIa({ editor_ia: 'texto plano' })).toBeUndefined();
      expect((registry as any).extraerEditorIa({ editor_ia: { identidad: 'sin tono' } })).toBeUndefined();
      expect((registry as any).extraerEditorIa({ editor_ia: { identidad: 7, tono: 'x' } })).toBeUndefined();
    });

    it('criterio por slot: combina los criterios de campos si existen, si no cae a regla', () => {
      const conCampos = (registry as any).extraerCriterio({
        regla: 'regla vieja',
        campos: {
          titulo: { presupuesto: [10, 20], criterio: 'gancho fuerte' },
          bajada: { presupuesto: [30, 60], criterio: 'contexto en una línea' },
        },
      });
      expect(conCampos).toBe('titulo: gancho fuerte | bajada: contexto en una línea');

      expect((registry as any).extraerCriterio({ regla: 'solo la regla' })).toBe('solo la regla');
      expect((registry as any).extraerCriterio({})).toBeUndefined();
    });

    it('presupuestos del formato de diseño (campos.X.presupuesto) se exponen igual que las tuplas planas', () => {
      const presupuestos = (registry as any).extraerPresupuestos({
        posicion: 1,
        zona: 'z',
        titulo: [10, 20],
        campos: {
          bajada: { presupuesto: [30, 60], criterio: 'x' },
          sinPresupuesto: { criterio: 'solo criterio' },
        },
      });
      expect(presupuestos).toEqual({ titulo: [10, 20], bajada: [30, 60] });
    });

    it('los templates runtime traen editor_ia completo (identidad + tono + criterios)', () => {
      for (const slug of Object.keys(SLUGS_ESPERADOS)) {
        const { meta } = registry.resolver(slug);
        expect(meta.editor_ia).toBeDefined();
        expect(typeof meta.editor_ia!.identidad).toBe('string');
        expect(typeof meta.editor_ia!.tono).toBe('string');
        expect(Object.keys(meta.editor_ia!.criterios_slots ?? {}).length).toBeGreaterThan(0);
      }
    });

    // El documento editorial pide la franja de servicio (dólar / UFV / clima)
    // en las 20 portadas, no solo en las que la tenían de origen. Los valores
    // llegan del contexto, no de un slot, así que el único lugar donde se
    // puede exigir es el propio hbs.
    it('los 20 templates runtime imprimen la franja de servicio', () => {
      for (const slug of Object.keys(SLUGS_ESPERADOS)) {
        const { hbs } = registry.resolver(slug);
        // O por el partial compartido, o a mano con los campos del contexto:
        // lo que no puede pasar es que un medio se quede sin los indicadores
        // fijos que el documento editorial pide en las 20 portadas.
        const porPartial = hbs.includes('{{> servicio}}');
        const aMano =
          hbs.includes('{{indicadores.dolar}}') && hbs.includes('{{indicadores.clima}}');
        expect(porPartial || aMano).toBe(true);
      }
    });

    // "Entre 9 y 11 noticias por portada" — regla central del documento
    // editorial, que a partir del 2026-08-06 cumplen los 20. Sin excepciones:
    // un template nuevo que se salga del rango rompe este test.

    it('ningún template consume menos de 9 ni más de 11 notas', () => {
      const fuera: string[] = [];
      for (const slug of Object.keys(SLUGS_ESPERADOS)) {
        const { meta } = registry.resolver(slug);
        if (meta.total_slots < 9 || meta.total_slots > 11) {
          fuera.push(`${slug} (${meta.total_slots})`);
        }
      }
      expect(fuera).toEqual([]);
    });


    it('los slots de los templates nuevos exponen su regla como criterio para el ajustador', () => {
      const { meta } = registry.resolver('voces-de-moxos');
      const slot1 = meta.slots.find((s) => s.posicion === 1);
      expect(slot1?.criterio).toContain('patrimonial');
    });
  });

  describe('assetPath', () => {
    it('resuelve la ruta absoluta de un SVG existente', () => {
      const ruta = registry.assetPath('radar-illimani', 'radar-logo-grande.svg');

      expect(fs.existsSync(ruta)).toBe(true);
      expect(path.isAbsolute(ruta)).toBe(true);
    });

    it('lanza NotFoundException si el asset no existe', () => {
      expect(() => registry.assetPath('radar-illimani', 'no-existe.svg')).toThrow(
        NotFoundException,
      );
    });

    it('lanza NotFoundException si el slug no existe', () => {
      expect(() => registry.assetPath('no-existe', 'algo.svg')).toThrow(NotFoundException);
    });
  });

  describe('listarAssets', () => {
    it('lista los nombres de archivo del directorio assets del template', () => {
      const nombres = registry.listarAssets('radar-illimani');

      expect(nombres).toContain('radar-logo-grande.svg');
    });

    it('devuelve [] si el template no existe o no tiene carpeta assets', () => {
      expect(registry.listarAssets('no-existe')).toEqual([]);
    });
  });
});
