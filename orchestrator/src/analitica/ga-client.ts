import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BetaAnalyticsDataClient } from '@google-analytics/data';

export interface TotalesSitio {
  usuarios: number;
  usuariosNuevos: number;
  sesiones: number;
  vistas: number;
  // GA4 llama "engaged" a la sesión que duró +10s, tuvo un evento de conversión
  // o vio 2+ páginas: es la métrica que reemplazó al rebote como señal de
  // calidad, y la que dice si la gente se quedó a leer.
  tasaInteraccion: number;
  // Segundos promedio por sesión y páginas por sesión: las dos métricas de
  // "comportamiento" que se piden. `rebote` viene 0-1 desde GA4.
  duracionMediaSegundos: number;
  vistasPorSesion: number;
  rebote: number;
}

export interface PuntoDiario {
  fecha: string; // YYYY-MM-DD
  usuarios: number;
  sesiones: number;
}

export interface PaginaVista {
  titulo: string;
  ruta: string;
  vistas: number;
}

export interface ParteDeTorta {
  nombre: string;
  sesiones: number;
}

export class GaClientError extends Error {
  constructor(
    mensaje: string,
    readonly propertyId: string,
  ) {
    super(mensaje);
    this.name = 'GaClientError';
  }
}

// Wrapper sobre la Data API de GA4 — mismo criterio que render-client.ts y
// meta-graph-client.ts: la librería oficial no sale de acá, y los errores se
// envuelven con el property id para que un fallo diga de qué sitio fue.
//
// El cliente se crea perezosamente: sin credenciales configuradas el módulo
// tiene que poder arrancar igual (el reporte queda sin correr y lo dice en el
// log), no tumbar el boot del orchestrator entero.
@Injectable()
export class GaClient {
  private readonly logger = new Logger(GaClient.name);
  private cliente: BetaAnalyticsDataClient | null = null;

  constructor(private readonly configService: ConfigService) {}

  get configurado(): boolean {
    return Boolean(this.rutaCredenciales);
  }

  private get rutaCredenciales(): string | undefined {
    return this.configService.get<string>('GA_CREDENCIALES_PATH');
  }

  private obtenerCliente(): BetaAnalyticsDataClient {
    if (this.cliente) return this.cliente;
    const keyFilename = this.rutaCredenciales;
    if (!keyFilename) {
      throw new Error(
        'Falta GA_CREDENCIALES_PATH: el reporte de analítica necesita el JSON de la cuenta de servicio',
      );
    }
    this.cliente = new BetaAnalyticsDataClient({ keyFilename });
    return this.cliente;
  }

  async totales(propertyId: string, desde: string, hasta: string): Promise<TotalesSitio> {
    const filas = await this.correr(propertyId, {
      dateRanges: [{ startDate: desde, endDate: hasta }],
      metrics: [
        { name: 'activeUsers' },
        { name: 'sessions' },
        { name: 'screenPageViews' },
        { name: 'averageSessionDuration' },
        { name: 'screenPageViewsPerSession' },
        { name: 'bounceRate' },
        { name: 'newUsers' },
        { name: 'engagementRate' },
      ],
    });
    const valores = filas[0]?.metricValues ?? [];
    return {
      usuarios: numero(valores[0]),
      sesiones: numero(valores[1]),
      vistas: numero(valores[2]),
      duracionMediaSegundos: numero(valores[3]),
      vistasPorSesion: numero(valores[4]),
      rebote: numero(valores[5]),
      usuariosNuevos: numero(valores[6]),
      tasaInteraccion: numero(valores[7]),
    };
  }

  // Tráfico por hora del día (0-23) y por día de la semana (0=domingo): dice a
  // qué hora conviene publicar. Se pide sobre una ventana larga a propósito —
  // un solo día no alcanza para ver un patrón horario.
  async porHora(propertyId: string, desde: string, hasta: string): Promise<ParteDeTorta[]> {
    return this.porDimension(propertyId, desde, hasta, 'hour');
  }

  async porDiaDeSemana(propertyId: string, desde: string, hasta: string): Promise<ParteDeTorta[]> {
    return this.porDimension(propertyId, desde, hasta, 'dayOfWeek');
  }

  // Ciudad: permite ver si un medio regional está llegando de verdad a su
  // región o si su público está en otro lado.
  async ciudades(propertyId: string, desde: string, hasta: string, limite = 8): Promise<ParteDeTorta[]> {
    return this.porDimension(propertyId, desde, hasta, 'city', limite);
  }

  async paises(propertyId: string, desde: string, hasta: string, limite = 5): Promise<ParteDeTorta[]> {
    return this.porDimension(propertyId, desde, hasta, 'country', limite);
  }

  // "new" / "returning": si el medio construye público o solo capta clics.
  async nuevosVsRecurrentes(propertyId: string, desde: string, hasta: string): Promise<ParteDeTorta[]> {
    return this.porDimension(propertyId, desde, hasta, 'newVsReturning');
  }

  // Fuente concreta ("m.facebook.com / referral"), no el canal agrupado: es lo
  // que conecta una publicación de Meta con el tráfico que trajo.
  async fuentes(propertyId: string, desde: string, hasta: string, limite = 8): Promise<ParteDeTorta[]> {
    return this.porDimension(propertyId, desde, hasta, 'sessionSourceMedium', limite);
  }

  // Página de ENTRADA (por dónde llegaron), distinta de la más vista: dice si
  // la gente entra por la portada o directo a una nota.
  async paginasDeEntrada(
    propertyId: string,
    desde: string,
    hasta: string,
    limite = 5,
  ): Promise<ParteDeTorta[]> {
    return this.porDimension(propertyId, desde, hasta, 'landingPage', limite);
  }

  async serieDiaria(propertyId: string, desde: string, hasta: string): Promise<PuntoDiario[]> {
    const filas = await this.correr(propertyId, {
      dateRanges: [{ startDate: desde, endDate: hasta }],
      dimensions: [{ name: 'date' }],
      metrics: [{ name: 'activeUsers' }, { name: 'sessions' }],
      orderBys: [{ dimension: { dimensionName: 'date' } }],
    });
    return filas.map((fila) => ({
      // GA4 devuelve la fecha como "20260804", sin guiones.
      fecha: conGuiones(fila.dimensionValues?.[0]?.value ?? ''),
      usuarios: numero(fila.metricValues?.[0]),
      sesiones: numero(fila.metricValues?.[1]),
    }));
  }

  async topPaginas(
    propertyId: string,
    desde: string,
    hasta: string,
    limite: number,
  ): Promise<PaginaVista[]> {
    const filas = await this.correr(propertyId, {
      dateRanges: [{ startDate: desde, endDate: hasta }],
      dimensions: [{ name: 'pageTitle' }, { name: 'pagePath' }],
      metrics: [{ name: 'screenPageViews' }],
      orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
      limit: limite,
    });
    return filas.map((fila) => ({
      titulo: fila.dimensionValues?.[0]?.value ?? '',
      ruta: fila.dimensionValues?.[1]?.value ?? '',
      vistas: numero(fila.metricValues?.[0]),
    }));
  }

  async canales(propertyId: string, desde: string, hasta: string): Promise<ParteDeTorta[]> {
    return this.porDimension(propertyId, desde, hasta, 'sessionDefaultChannelGroup');
  }

  async dispositivos(propertyId: string, desde: string, hasta: string): Promise<ParteDeTorta[]> {
    return this.porDimension(propertyId, desde, hasta, 'deviceCategory');
  }

  private async porDimension(
    propertyId: string,
    desde: string,
    hasta: string,
    dimension: string,
    limite?: number,
  ): Promise<ParteDeTorta[]> {
    const filas = await this.correr(propertyId, {
      dateRanges: [{ startDate: desde, endDate: hasta }],
      dimensions: [{ name: dimension }],
      metrics: [{ name: 'sessions' }],
      // Hora y día de la semana se ordenan por su valor, no por sesiones: un
      // gráfico horario desordenado no se lee.
      orderBys:
        dimension === 'hour' || dimension === 'dayOfWeek'
          ? [{ dimension: { dimensionName: dimension } }]
          : [{ metric: { metricName: 'sessions' }, desc: true }],
      ...(limite ? { limit: limite } : {}),
    });
    return filas.map((fila) => ({
      nombre: fila.dimensionValues?.[0]?.value ?? '(sin dato)',
      sesiones: numero(fila.metricValues?.[0]),
    }));
  }

  private async correr(
    propertyId: string,
    pedido: Record<string, unknown>,
  ): Promise<
    Array<{
      dimensionValues?: Array<{ value?: string | null } | null> | null;
      metricValues?: Array<{ value?: string | null } | null> | null;
    }>
  > {
    try {
      const [respuesta] = await this.obtenerCliente().runReport({
        property: `properties/${propertyId}`,
        ...pedido,
      } as never);
      return (respuesta.rows ?? []) as never;
    } catch (error) {
      const motivo = error instanceof Error ? error.message : String(error);
      // Los dos errores esperables de configuración, con el mensaje que dice
      // qué hacer: son EXACTAMENTE los que aparecen si se pega el measurement
      // id `G-XXXX` en vez del Property ID numérico, o si la cuenta de
      // servicio no fue agregada como Lector en esa propiedad.
      if (/PERMISSION_DENIED|403/.test(motivo)) {
        throw new GaClientError(
          `Sin acceso a la propiedad ${propertyId}: agregá el correo de la cuenta de servicio como Lector en GA4`,
          propertyId,
        );
      }
      if (/INVALID_ARGUMENT|404|NOT_FOUND/.test(motivo)) {
        throw new GaClientError(
          `Propiedad ${propertyId} inválida: la Data API pide el Property ID numérico, no el measurement id G-XXXXXXXX`,
          propertyId,
        );
      }
      throw new GaClientError(`GA4 falló para la propiedad ${propertyId}: ${motivo}`, propertyId);
    }
  }
}

function numero(metrica: { value?: string | null } | null | undefined): number {
  const crudo = metrica?.value;
  const valor = crudo === undefined || crudo === null ? NaN : Number(crudo);
  return Number.isFinite(valor) ? valor : 0;
}

function conGuiones(fecha: string): string {
  return /^\d{8}$/.test(fecha)
    ? `${fecha.slice(0, 4)}-${fecha.slice(4, 6)}-${fecha.slice(6, 8)}`
    : fecha;
}
