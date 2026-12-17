import { Injectable, NotFoundException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';

export interface SlotTemplate {
  posicion: number;
  zona: string;
  foto: boolean;
  presupuestos: Record<string, [number, number]>; // titulo, desglose, resumen, etc. — tupla [min,max] literal
  estructuras: Record<string, { cantidad: number; chars: [number, number] }>; // decks, flechas, etc. — {cantidad, chars:[min,max]}
  regla?: string;
  // Task 23 (Capa 2 del editor IA): rol editorial de este slot en la
  // portada, para el prompt del ajustador. Fuente: `regla` (formato runtime
  // actual, un texto por slot) o, si el template ya migró al formato de
  // diseño con `campos.<campo>.criterio` (docs/portadas-templates/*.json,
  // Task 24 lo sincroniza a runtime), la combinación de los criterios de
  // cada campo del slot. Ausente → el ajustador no suma nada, mismo prompt
  // que antes de esta task.
  criterio?: string;
  // "Orden general sugerido" del documento editorial: qué tema le toca a esta
  // posición (docs/esquema-20-portadas.md). `linea_del_dia` marca las
  // posiciones 1 a 3, que el documento reserva y pide NO llenar
  // automáticamente.
  categoria_documento?: string;
  papel_documento?: string;
  // El mismo criterio, pero partido por campo — el prompt del ajustador lo
  // pone al lado del presupuesto de CADA campo ("qué va acá"), que es lo que
  // necesita un espacio como `cifra`/`valor` para saber de qué se trata. El
  // blob junto de `criterio` no alcanzaba: el modelo leía una lista de reglas
  // sin saber cuál aplicaba a cuál clave.
  criteriosPorCampo?: Record<string, string>;
}

// Task 23: identidad editorial del medio, para las dos capas del editor IA
// (AsignadorIaService y AjustadorIaService). Ausente en un template → ambas
// capas caen a su comportamiento 100% determinista de siempre (ranking /
// ajustador sin identidad), nunca rompen por su ausencia.
export interface EditorIa {
  identidad: string;
  tono: string;
  // Clave = posición (string, p.ej. "1") o rango/grupo libre (p.ej.
  // "14-16", "kickers") — texto libre, se pasa tal cual al prompt del
  // asignador; no se parsea como rango numérico acá.
  criterios_slots?: Record<string, string>;
  // Columnas "CATEGORÍAS A PRIORIZAR" y "MÓDULO PROPIO / SERVICIO" de la tabla
  // "Aplicación por medio" del documento editorial (docs/esquema-20-portadas.md).
  // El orden del array ES el orden de prioridad que fija el documento.
  categorias_prioritarias?: string[];
  modulo_propio?: string;
}

export interface TemplateMeta {
  slug: string;
  titulo: string;
  total_slots: number;
  slots: SlotTemplate[];
  reglas_globales: Record<string, unknown>;
  editor_ia?: EditorIa;
}

export interface TemplateResuelto {
  meta: TemplateMeta;
  hbs: string;
}

// Nombre fijo del directorio runtime — docs/portadas-templates/ queda como
// fuente de diseño (ver CLAUDE.md), esta carpeta es lo que el builder
// consume en producción.
const TEMPLATES_DIR = 'portada-templates';

const CAMPOS_NO_PRESUPUESTO = new Set([
  'posicion',
  'zona',
  'foto',
  'regla',
  'campos',
  // Metadatos del documento editorial, no campos de texto de la nota: sin esto
  // el ajustador los tomaría como un espacio más que hay que redactar.
  'categoria_documento',
  'papel_documento',
]);

@Injectable()
export class TemplateRegistry {
  private readonly baseDir = path.join(process.cwd(), TEMPLATES_DIR);

  // Lista todos los templates con template.json válido bajo portada-templates/.
  // Un slug sin template.json (carpeta a medio migrar) se omite en vez de tirar.
  listar(): TemplateMeta[] {
    if (!fs.existsSync(this.baseDir)) return [];
    return fs
      .readdirSync(this.baseDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => this.leerMeta(entry.name))
      .filter((meta): meta is TemplateMeta => meta !== null);
  }

  resolver(slug: string): TemplateResuelto {
    const meta = this.leerMeta(slug);
    if (!meta) {
      throw new NotFoundException(`No existe el template de portada "${slug}"`);
    }
    const hbsPath = path.join(this.baseDir, slug, 'template.hbs');
    if (!fs.existsSync(hbsPath)) {
      throw new NotFoundException(`El template "${slug}" no tiene template.hbs`);
    }
    const hbs = fs.readFileSync(hbsPath, 'utf-8');
    return { meta, hbs };
  }

  assetPath(slug: string, nombre: string): string {
    const ruta = path.join(this.baseDir, slug, 'assets', nombre);
    if (!fs.existsSync(ruta)) {
      throw new NotFoundException(`No existe el asset "${nombre}" del template "${slug}"`);
    }
    return ruta;
  }

  // Nombres de archivo (no paths) de los assets de un template — usado por
  // EnvioService para resolver logo/logo_blanco sin asumir un nombre fijo
  // (cada medio nombra su propio SVG distinto — "cocha-logo.svg",
  // "ceja-logo-blanco.svg", etc.). Sin carpeta assets → [] (template sin
  // logo propio no debería existir en la práctica, pero no es motivo para
  // tirar acá).
  listarAssets(slug: string): string[] {
    const dir = path.join(this.baseDir, slug, 'assets');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name);
  }

  private leerMeta(slug: string): TemplateMeta | null {
    const jsonPath = path.join(this.baseDir, slug, 'template.json');
    if (!fs.existsSync(jsonPath)) return null;
    const raw = JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));
    const slots: SlotTemplate[] = (raw.slots ?? []).map((slot: Record<string, unknown>) => {
      const slotTemplate: SlotTemplate = {
        posicion: slot.posicion as number,
        zona: slot.zona as string,
        foto: Boolean(slot.foto),
        presupuestos: this.extraerPresupuestos(slot),
        estructuras: this.extraerEstructuras(slot),
      };
      if (typeof slot.regla === 'string') {
        slotTemplate.regla = slot.regla;
      }
      const criterio = this.extraerCriterio(slot);
      if (criterio) {
        slotTemplate.criterio = criterio;
      }
      const porCampo = this.extraerCriteriosPorCampo(slot, criterio);
      if (Object.keys(porCampo).length > 0) {
        slotTemplate.criteriosPorCampo = porCampo;
      }
      if (typeof slot.categoria_documento === 'string') {
        slotTemplate.categoria_documento = slot.categoria_documento;
      }
      if (typeof slot.papel_documento === 'string') {
        slotTemplate.papel_documento = slot.papel_documento;
      }
      return slotTemplate;
    });
    const meta: TemplateMeta = {
      slug: raw.slug,
      titulo: raw.titulo,
      total_slots: raw.total_slots,
      slots,
      reglas_globales: raw.reglas_globales ?? {},
    };
    const editorIa = this.extraerEditorIa(raw);
    if (editorIa) {
      meta.editor_ia = editorIa;
    }
    return meta;
  }

  // Bloque top-level `editor_ia` (docs/portadas-templates/*.template.json ya
  // lo traen; los runtime de portada-templates/ todavía no — Task 24 los
  // sincroniza). identidad/tono ausentes o mal tipados → se descarta el
  // bloque entero (mismo criterio "inválido → como si no existiera" que el
  // resto del parseo de este archivo, nunca tira).
  private extraerEditorIa(raw: Record<string, unknown>): EditorIa | undefined {
    const bloque = raw.editor_ia;
    if (!bloque || typeof bloque !== 'object' || Array.isArray(bloque)) return undefined;
    const { identidad, tono, criterios_slots } = bloque as Record<string, unknown>;
    if (typeof identidad !== 'string' || typeof tono !== 'string') return undefined;
    const editorIa: EditorIa = { identidad, tono };
    if (criterios_slots && typeof criterios_slots === 'object' && !Array.isArray(criterios_slots)) {
      editorIa.criterios_slots = criterios_slots as Record<string, string>;
    }
    const { categorias_prioritarias, modulo_propio } = bloque as Record<string, unknown>;
    if (
      Array.isArray(categorias_prioritarias) &&
      categorias_prioritarias.every((c) => typeof c === 'string')
    ) {
      editorIa.categorias_prioritarias = categorias_prioritarias as string[];
    }
    if (typeof modulo_propio === 'string') {
      editorIa.modulo_propio = modulo_propio;
    }
    return editorIa;
  }

  // criterio por slot (Task 23, Capa 2): preferí el formato de diseño
  // (`campos.<campo>.criterio`, uno por campo, combinados en un solo texto
  // "campo: criterio | campo: criterio") si está presente; si no, cae al
  // `regla` plano del formato runtime actual (un texto por slot, ya
  // presente en las 4 páginas migradas). Ninguno de los dos → undefined.
  private extraerCriterio(slot: Record<string, unknown>): string | undefined {
    const campos = slot.campos;
    if (campos && typeof campos === 'object' && !Array.isArray(campos)) {
      const partes = Object.entries(campos as Record<string, unknown>)
        .map(([campo, definicion]) => {
          const criterio =
            definicion && typeof definicion === 'object' && !Array.isArray(definicion)
              ? (definicion as Record<string, unknown>).criterio
              : undefined;
          return typeof criterio === 'string' ? `${campo}: ${criterio}` : null;
        })
        .filter((parte): parte is string => parte !== null);
      if (partes.length > 0) return partes.join(' | ');
    }
    return typeof slot.regla === 'string' ? slot.regla : undefined;
  }

  // Del formato de diseño sale directo (`campos.<campo>.criterio`); del
  // runtime hay que partir la `regla`, que es exactamente
  // "campo: criterio | campo: criterio". Un tramo sin ese formato se ignora en
  // vez de ensuciar el prompt con texto suelto atribuido a un campo.
  private extraerCriteriosPorCampo(
    slot: Record<string, unknown>,
    criterio: string | undefined,
  ): Record<string, string> {
    const porCampo: Record<string, string> = {};
    const campos = slot.campos;
    if (campos && typeof campos === 'object' && !Array.isArray(campos)) {
      for (const [campo, definicion] of Object.entries(campos as Record<string, unknown>)) {
        const valor =
          definicion && typeof definicion === 'object' && !Array.isArray(definicion)
            ? (definicion as Record<string, unknown>).criterio
            : undefined;
        if (typeof valor === 'string' && valor.trim()) porCampo[campo] = valor.trim();
      }
      if (Object.keys(porCampo).length > 0) return porCampo;
    }

    if (!criterio) return porCampo;
    for (const tramo of criterio.split('|')) {
      const separador = tramo.indexOf(':');
      if (separador === -1) continue;
      const campo = tramo.slice(0, separador).trim();
      const texto = tramo.slice(separador + 1).trim();
      // Un campo real es una clave sin espacios; "La Policía no califica" no.
      if (campo && texto && !/\s/.test(campo)) porCampo[campo] = texto;
    }
    return porCampo;
  }

  // Entradas de campo a inspeccionar: las claves planas del slot (formato
  // runtime actual, `titulo: [min,max]`) MÁS las del bloque anidado
  // `campos` si existe (formato de diseño, `campos.titulo.presupuesto`,
  // ver docs/portadas-templates/*.template.json) — Task 24 decide con cuál
  // de los dos formatos sincroniza runtime, este registry tolera ambos.
  private entradasDeCampos(slot: Record<string, unknown>): [string, unknown][] {
    const planas = Object.entries(slot).filter(([key]) => !CAMPOS_NO_PRESUPUESTO.has(key));
    const campos = slot.campos;
    const anidadas =
      campos && typeof campos === 'object' && !Array.isArray(campos)
        ? Object.entries(campos as Record<string, unknown>)
        : [];
    return [...planas, ...anidadas];
  }

  // Solo los campos que son literalmente una tupla [min, max] numérica (o,
  // en el formato de diseño, un objeto con `presupuesto: [min,max]`) se
  // exponen como "presupuesto" — estructuras anidadas como decks/flechas
  // ({cantidad, chars:[min,max]}) se exponen aparte vía extraerEstructuras.
  private extraerPresupuestos(slot: Record<string, unknown>): Record<string, [number, number]> {
    const presupuestos: Record<string, [number, number]> = {};
    for (const [key, value] of this.entradasDeCampos(slot)) {
      if (this.esTuplaNumerica(value)) {
        presupuestos[key] = value as [number, number];
        continue;
      }
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const presupuesto = (value as Record<string, unknown>).presupuesto;
        if (this.esTuplaNumerica(presupuesto)) {
          presupuestos[key] = presupuesto as [number, number];
        }
      }
    }
    return presupuestos;
  }

  private esTuplaNumerica(value: unknown): value is [number, number] {
    return (
      Array.isArray(value) &&
      value.length === 2 &&
      typeof value[0] === 'number' &&
      typeof value[1] === 'number'
    );
  }

  // Campos tipo decks/flechas: objetos con forma { cantidad, chars:[min,max] }
  // (o, en el formato de diseño, anidados bajo `estructura`) — antes se
  // descartaban en silencio; ahora quedan tipados en el registry para que
  // el builder pueda validar cantidad de items sin volver a leer el JSON
  // crudo.
  private extraerEstructuras(
    slot: Record<string, unknown>,
  ): Record<string, { cantidad: number; chars: [number, number] }> {
    const estructuras: Record<string, { cantidad: number; chars: [number, number] }> = {};
    for (const [key, value] of this.entradasDeCampos(slot)) {
      const candidato =
        value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        (value as Record<string, unknown>).estructura &&
        typeof (value as Record<string, unknown>).estructura === 'object'
          ? (value as Record<string, unknown>).estructura
          : value;
      if (
        candidato &&
        typeof candidato === 'object' &&
        !Array.isArray(candidato) &&
        typeof (candidato as Record<string, unknown>).cantidad === 'number' &&
        Array.isArray((candidato as Record<string, unknown>).chars)
      ) {
        const chars = (candidato as Record<string, unknown>).chars as unknown[];
        if (chars.length === 2 && typeof chars[0] === 'number' && typeof chars[1] === 'number') {
          estructuras[key] = {
            cantidad: (candidato as Record<string, unknown>).cantidad as number,
            chars: [chars[0] as number, chars[1] as number],
          };
        }
      }
    }
    return estructuras;
  }
}
