// Fuentes automáticas de los indicadores que imprime la portada. Todo lo que
// se puede probar sin red vive acá como función pura (parseo/formato); el
// service de al lado solo hace los fetch y decide qué guardar.

// Ciudad de referencia por región, con el mismo vocabulario que
// `Pagina.region` / `REGIONES_NOTICIA` (noticias/regiones.ts). El Alto es
// región propia y tiene coordenadas propias: está 400m más alto que el centro
// de La Paz y su mínima difiere de verdad, no es un duplicado decorativo.
export const COORDENADAS_POR_REGION: Record<string, { lat: number; lon: number }> = {
  'La Paz': { lat: -16.5, lon: -68.15 },
  'El Alto': { lat: -16.51, lon: -68.19 },
  'Santa Cruz': { lat: -17.78, lon: -63.18 },
  Cochabamba: { lat: -17.39, lon: -66.16 },
  Oruro: { lat: -17.98, lon: -67.11 },
  Potosí: { lat: -19.59, lon: -65.75 },
  Chuquisaca: { lat: -19.03, lon: -65.26 }, // Sucre
  Tarija: { lat: -21.53, lon: -64.73 },
  Beni: { lat: -14.83, lon: -64.9 }, // Trinidad
  Pando: { lat: -11.03, lon: -68.77 }, // Cobija
};

export interface ValoresBcb {
  dolarOficial?: string;
  ufv?: string;
}

// El BCB no publica una API: los dos valores vienen renderizados en el HTML de
// la home (no los pinta JavaScript, se leen del server tal cual). Se anclan a
// la tarjeta de cada indicador y no al primer número que aparezca en la
// página, para que un cambio de maquetación devuelva `undefined` —y el job
// conserve el valor anterior— en vez de imprimir en portada una cifra de otra
// cosa.
export function parsearIndicadoresBcb(html: string): ValoresBcb {
  return {
    dolarOficial: extraerDolarOficial(html),
    ufv: extraerUfv(html),
  };
}

function extraerDolarOficial(html: string): string | undefined {
  const tarjeta = recortarTarjeta(html, 'is-tc-oficial');
  const match = /class="bcb-tco-num"[^>]*>\s*([\d.,]+)\s*</.exec(tarjeta ?? '');
  return match ? match[1].trim() : undefined;
}

function extraerUfv(html: string): string | undefined {
  const indice = html.indexOf('Unidad de fomento a la vivienda');
  if (indice === -1) return undefined;
  const match = /<span class="bcb-cur">Bs<\/span>\s*([\d.,]+)\s*</.exec(html.slice(indice));
  return match ? match[1].trim() : undefined;
}

function recortarTarjeta(html: string, clase: string): string | undefined {
  const inicio = html.indexOf(`bcb-kpi2-card ${clase}`);
  if (inicio === -1) return undefined;
  const fin = html.indexOf('</article>', inicio);
  return html.slice(inicio, fin === -1 ? undefined : fin);
}

// "15°/-1°" — máxima y mínima del día, enteras. Formato pedido por el
// frontend (2026-08-04): la plantilla lo imprime tal cual, sin unidades ni
// texto de estado, así que no hay lugar para decimales.
export function formatearClima(maxima: number, minima: number): string {
  return `${Math.round(maxima)}°/${Math.round(minima)}°`;
}

// Días de la semana como los imprime la portada. Se derivan de la fecha que
// devuelve Open-Meteo (`daily.time`, "2026-08-06") y NO de un contador de
// posición: la serie puede empezar cualquier día y un desfase de un día en la
// etiqueta es invisible para cualquier test que solo mire temperaturas.
const DIAS = ['DOM', 'LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB'];

export function abreviarDia(fechaIso: string): string {
  // Se fuerza mediodía UTC: `new Date('2026-08-06')` es medianoche UTC y en
  // La Paz (UTC-4) cae el día anterior, corriendo TODAS las etiquetas.
  const fecha = new Date(`${fechaIso}T12:00:00Z`);
  return Number.isNaN(fecha.getTime()) ? '' : DIAS[fecha.getUTCDay()];
}

// WMO weather code (lo que devuelve Open-Meteo) → estado del tiempo en una
// palabra. Deliberadamente TEXTO y no un símbolo: el HTML lo rasteriza Chrome
// dentro del contenedor de jsreport, y ni los emojis (no hay fuente a color
// instalada) ni los dingbats meteorológicos (☀ ⛅ ☂, cobertura despareja según
// qué fuente resuelva Chrome) están garantizados — un glifo que falta sale como
// rectángulo vacío y nadie se entera hasta ver la portada impresa. Mismo
// criterio que el render de video, que elimina los emojis del titular.
export function estadoDeClima(codigo: number): string {
  if (codigo === 0) return 'Sol';
  if (codigo <= 2) return 'Nubes';
  if (codigo === 3) return 'Cubierto';
  if (codigo <= 49) return 'Niebla';
  if (codigo <= 69) return 'Lluvia';
  if (codigo <= 79) return 'Nieve';
  if (codigo <= 84) return 'Lluvia';
  if (codigo <= 86) return 'Nieve';
  return 'Tormenta';
}

export interface ClimaDeRegion {
  hoy: string;
  semana: { dia: string; max: number; min: number; codigo: number }[];
}

// La respuesta de Open-Meteo con varias coordenadas es un array en el MISMO
// orden pedido; con una sola coordenada devuelve un objeto suelto. Las
// regiones se emparejan por posición, así que el orden del pedido es el
// contrato — de ahí que esto reciba la lista y no un mapa.
//
// Devuelve el pronóstico semanal (lo que pide el documento editorial) y, de
// paso, el string del día de siempre, sacado del PRIMER día de esa misma serie
// — no de una segunda consulta.
export function mapearClimaPorRegion(
  regiones: string[],
  respuesta: unknown,
): Record<string, ClimaDeRegion> {
  const entradas = Array.isArray(respuesta) ? respuesta : [respuesta];
  const clima: Record<string, ClimaDeRegion> = {};
  regiones.forEach((region, indice) => {
    const diario = (
      entradas[indice] as {
        daily?: {
          time?: string[];
          temperature_2m_max?: number[];
          temperature_2m_min?: number[];
          weather_code?: number[];
        };
      }
    )?.daily;
    const maximas = diario?.temperature_2m_max ?? [];
    const minimas = diario?.temperature_2m_min ?? [];
    const fechas = diario?.time ?? [];
    const codigos = diario?.weather_code ?? [];

    const semana = maximas
      .map((max, i) => ({
        dia: abreviarDia(fechas[i] ?? ''),
        max: Math.round(max),
        min: Math.round(minimas[i]),
        codigo: codigos[i] ?? 0,
      }))
      .filter((dia) => dia.dia !== '' && Number.isFinite(dia.max) && Number.isFinite(dia.min));

    if (semana.length > 0) {
      clima[region] = { hoy: formatearClima(semana[0].max, semana[0].min), semana };
    }
  });
  return clima;
}

export function urlOpenMeteo(regiones: string[]): string {
  const coords = regiones.map((region) => COORDENADAS_POR_REGION[region]);
  const params = new URLSearchParams({
    latitude: coords.map((c) => c.lat).join(','),
    longitude: coords.map((c) => c.lon).join(','),
    daily: 'temperature_2m_max,temperature_2m_min,weather_code',
    timezone: 'America/La_Paz',
    forecast_days: '7',
  });
  return `https://api.open-meteo.com/v1/forecast?${params.toString()}`;
}
