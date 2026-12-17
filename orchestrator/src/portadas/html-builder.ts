import * as fs from 'fs';
import * as path from 'path';
import Handlebars from 'handlebars';
import { SlotTemplate, TemplateResuelto } from './template-registry';
import { fechaLarga, diaSemana, diaNumero, casillasCalendario } from './fecha.util';
import { registrarPartialsPortada } from './portada-partials';

// Una sola vez al cargar el módulo: el contenido de los partials es constante y
// el registro es global, repetirlo por portada (20 por corrida) no aporta nada.
registrarPartialsPortada(Handlebars);

export interface DiaDeClimaEnPortada {
  dia: string;
  max: number;
  min: number;
  // Estado del tiempo en una palabra ("Sol", "Lluvia"). Ver estadoDeClima:
  // es texto y no un símbolo a propósito.
  estado: string;
}

export interface Indicadores {
  dolar: string;
  ufv: string;
  clima: string;
  // Todo lo que sigue lo pide el documento editorial
  // (docs/esquema-20-portadas.md, "Indicadores fijos"). Son opcionales para no
  // obligar a ningún llamador viejo —ni a los tests— a construirlos.
  dolar_fuente?: string;
  // Día en que se leyó el dólar, ya formateado ("6 ago"): el documento pide
  // mostrarlo "siempre con fuente y actualización".
  dolar_actualizado?: string;
  dolar_paralelo?: string;
  mostrar_ufv?: boolean;
  clima_semana?: DiaDeClimaEnPortada[];
  coyuntura?: { rotulo: string; valor: string }[];
}

export interface TextosNota {
  titulo: string;
  resumen?: string;
  desglose?: string;
  decks?: string[];
  [clave: string]: unknown;
}

export interface NotaParaRender {
  posicion: number;
  textos: TextosNota;
  imagenPath?: string;
  categoria?: string;
}

export interface ContextoPortada {
  nombre_pagina: string;
  url: string;
  whatsapp: string;
  fecha: Date;
  indicadores: Indicadores;
  region?: string;
  // Arrobas/handles del medio, tal como se imprimen ("@soypaceno · WhatsApp
  // 700 12 345"). Sale de PortadaConfig.redes.
  redes?: string;
  notas: NotaParaRender[];
  // nombre de asset -> data URI, ya resuelto por el llamador (el builder no
  // lee ningún archivo de logo, solo consume lo que le llega acá). Claves
  // usadas por los 4 templates migrados: 'logo' y 'logo_blanco'.
  logoDataUris: Record<string, string>;
}

const MIME_POR_EXTENSION: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

// readFile + mime por extensión — cualquier fallo (archivo inexistente,
// extensión no soportada, error de lectura) devuelve undefined en vez de
// romper el render completo de la portada por una sola imagen faltante.
function imagenADataUri(imagenPath: string | undefined): string | undefined {
  if (!imagenPath) return undefined;
  const mime = MIME_POR_EXTENSION[path.extname(imagenPath).toLowerCase()];
  if (!mime) return undefined;
  try {
    const buffer = fs.readFileSync(imagenPath);
    return `data:${mime};base64,${buffer.toString('base64')}`;
  } catch {
    return undefined;
  }
}

function capitalizar(valor: string | undefined): string {
  if (!valor) return '';
  return valor.charAt(0).toUpperCase() + valor.slice(1);
}

// Slot con nota asignada: los textos se copian clave a clave tal cual
// vienen (incluye arrays como decks y cualquier campo de diseño extra que
// no tenga presupuesto propio — tema, credito, chip_y_protagonista, etc.),
// más categoria (capitalizada) e imagen_data_uri.
// La IA a veces devuelve el texto con marcas de markdown ("para su
// **custodia**"), y la portada no las interpreta: las imprime tal cual. Salió
// impreso en 5 de las 20 portadas del 2026-08-12 — en un titular de Cerro
// Abierto y en una bajada de Amazonas News, entre otras.
//
// Se limpia acá, en el render, y no en el ajustador a propósito: así también
// quedan limpios los textos que ya están cacheados en `portada_textos` (que
// son la mayoría) sin tener que subir VERSION_AJUSTE e invalidar el cache
// entero, que costaría una pasada completa de OpenAI por las 20 portadas.
export function limpiarMarcasDeMarkdown(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map((item) => limpiarMarcasDeMarkdown(item));
  if (typeof valor !== 'string') return valor;
  return valor
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    // Un asterisco suelto alrededor de texto (cursiva). Exige que lo que
    // envuelve no arranque ni termine en espacio, para no comerse un asterisco
    // que esté ahí como signo (una nota al pie, un "3*").
    .replace(/\*(\S(?:.*?\S)?)\*/g, '$1')
    .replace(/`(.+?)`/g, '$1');
}

function construirSlotConNota(nota: NotaParaRender): Record<string, unknown> {
  const textos: Record<string, unknown> = {};
  for (const [clave, valor] of Object.entries(nota.textos)) {
    textos[clave] = limpiarMarcasDeMarkdown(valor);
  }
  return {
    ...textos,
    categoria: capitalizar(nota.categoria),
    imagen_data_uri: imagenADataUri(nota.imagenPath),
  };
}

// Slot sin nota: no hay textos que copiar, pero el hbs sigue referenciando
// sus claves (title/desc/decks/etc.) — se completan con strings vacíos
// (arrays de estructuras con []) a partir de lo que el registry ya conoce
// del template, para que Handlebars nunca falle por una clave ausente ni
// deje contenido a medio pintar.
function construirSlotVacio(slotTemplate: SlotTemplate | undefined): Record<string, unknown> {
  const datos: Record<string, unknown> = { categoria: '', imagen_data_uri: undefined };
  if (!slotTemplate) return datos;

  for (const clave of Object.keys(slotTemplate.presupuestos)) {
    datos[clave] = '';
  }
  for (const clave of Object.keys(slotTemplate.estructuras)) {
    datos[clave] = [];
  }
  return datos;
}

export function construirHtml(ctx: ContextoPortada, template: TemplateResuelto): string {
  const notasPorPosicion = new Map(ctx.notas.map((nota) => [nota.posicion, nota]));

  const contexto: Record<string, unknown> = {
    nombre_pagina: ctx.nombre_pagina,
    url: ctx.url,
    whatsapp: ctx.whatsapp,
    fecha_larga: fechaLarga(ctx.fecha),
    dia_semana: diaSemana(ctx.fecha),
    dia_numero: diaNumero(ctx.fecha),
    // Fila de casillas de calendario (firma del kit de Tarija al Día). Los
    // demás templates simplemente no la usan.
    casillas: casillasCalendario(ctx.fecha),
    indicadores: {
      dolar: ctx.indicadores.dolar,
      ufv: ctx.indicadores.ufv,
      clima: ctx.indicadores.clima,
      dolar_fuente: ctx.indicadores.dolar_fuente ?? '',
      dolar_actualizado: ctx.indicadores.dolar_actualizado ?? '',
      dolar_paralelo: ctx.indicadores.dolar_paralelo ?? '',
      // Por defecto SÍ se muestra: un contexto viejo que no traiga el campo
      // (tests, llamadores previos a este cambio) se sigue comportando como
      // antes en vez de dejar de pintar la UFV.
      mostrar_ufv: ctx.indicadores.mostrar_ufv !== false,
      clima_semana: ctx.indicadores.clima_semana ?? [],
      coyuntura: ctx.indicadores.coyuntura ?? [],
    },
    redes: ctx.redes ?? '',
    // Ciudad/departamento del medio — el documento editorial lo pide visible
    // junto con la fecha, el dominio y las redes. Sale de Pagina.region, que es
    // el mismo vocabulario con el que se pide el clima.
    ciudad: ctx.region ?? '',
    logo_data_uri: ctx.logoDataUris.logo,
    logo_blanco_data_uri: ctx.logoDataUris.logo_blanco,
  };

  for (const slotTemplate of template.meta.slots) {
    const nota = notasPorPosicion.get(slotTemplate.posicion);
    contexto[`s${slotTemplate.posicion}`] = nota
      ? construirSlotConNota(nota)
      : construirSlotVacio(slotTemplate);
  }

  const compilado = Handlebars.compile(template.hbs);
  return compilado(contexto);
}
