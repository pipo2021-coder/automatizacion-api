import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { Model } from 'mongoose';
import { Pagina, PaginaDocument } from '../paginas/pagina.schema';
import { IndicadoresService, IndicadoresValores } from './indicadores.service';
import {
  ClimaDeRegion,
  COORDENADAS_POR_REGION,
  mapearClimaPorRegion,
  parsearIndicadoresBcb,
  urlOpenMeteo,
} from './indicadores-fuentes';
import { DiaDeClima } from './indicadores.schema';
import { PortadaConfig, PortadaConfigDocument } from './portada-config.schema';

const NOMBRE_JOB = 'portadas-indicadores';
// Media hora antes del envío diario (PORTADAS_CRON_HORA, 06:00 por defecto):
// suficiente para que estén frescos y para notarlo en el log si fallan, sin
// pisarse con la corrida.
const HORA_DEFAULT = '05:30';
const TIMEZONE = 'America/La_Paz';
const FORMATO_HORA = /^([01]\d|2[0-3]):([0-5]\d)$/;
const URL_BCB = 'https://www.bcb.gob.bo/';
const TIMEOUT_MS = 20_000;

// Trae dólar oficial y UFV del BCB y el clima de Open-Meteo, y los escribe en
// el MISMO documento singleton que escribe `PATCH /portadas/indicadores`, así
// que la carga manual sigue funcionando igual como override.
//
// Cada fuente se guarda por separado y solo si vino bien: si el BCB cambia su
// maquetación o Open-Meteo no responde, se conserva el valor anterior en vez
// de escribir vacío. Como no se toca el documento, `updatedAt` queda viejo y
// el aviso de "más de 24h" que ya muestra el frontend pasa a significar "el
// job se rompió", que es justo lo que se pidió.
@Injectable()
export class IndicadoresCronService implements OnModuleInit {
  private readonly logger = new Logger(IndicadoresCronService.name);
  private corriendo = false;

  constructor(
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly configService: ConfigService,
    private readonly indicadoresService: IndicadoresService,
    @InjectModel(PortadaConfig.name) private readonly configModel: Model<PortadaConfigDocument>,
    @InjectModel(Pagina.name) private readonly paginaModel: Model<PaginaDocument>,
  ) {}

  onModuleInit(): void {
    const horaCruda = this.configService.get<string>('INDICADORES_CRON_HORA') ?? HORA_DEFAULT;
    const match = FORMATO_HORA.exec(horaCruda);
    if (!match) {
      this.logger.error(
        `INDICADORES_CRON_HORA inválida ("${horaCruda}") — se esperaba formato HH:MM. Cron de indicadores NO registrado.`,
      );
      return;
    }
    const [, hora, minuto] = match;
    const job = new CronJob(`0 ${minuto} ${hora} * * *`, () => void this.correr(), null, true, TIMEZONE);
    this.schedulerRegistry.addCronJob(NOMBRE_JOB, job);
    this.logger.log(`Cron de indicadores registrado a las ${horaCruda} (${TIMEZONE})`);
  }

  async correr(): Promise<void> {
    if (this.corriendo) {
      this.logger.warn('Ya hay una actualización de indicadores en curso — se salta este tick');
      return;
    }
    this.corriendo = true;
    try {
      const cambios: Partial<IndicadoresValores> = {};

      const bcb = await this.traerBcb();
      if (bcb.dolarOficial) cambios.dolar_oficial = `Bs ${bcb.dolarOficial}`;
      if (bcb.ufv) cambios.ufv = bcb.ufv;

      const clima = await this.traerClima();
      if (clima && Object.keys(clima).length > 0) {
        // Merge sobre lo que ya había: una región que hoy no devolvió dato
        // conserva el de ayer en vez de quedar en blanco en la portada.
        const actuales = await this.indicadoresService.obtener();
        const porDia: Record<string, string> = {};
        const porSemana: Record<string, DiaDeClima[]> = {};
        for (const [region, valores] of Object.entries(clima)) {
          porDia[region] = valores.hoy;
          porSemana[region] = valores.semana;
        }
        cambios.clima_por_region = { ...actuales.clima_por_region, ...porDia };
        cambios.clima_semana_por_region = {
          ...actuales.clima_semana_por_region,
          ...porSemana,
        };
      }

      if (Object.keys(cambios).length === 0) {
        this.logger.warn('Ninguna fuente de indicadores respondió — se conservan los valores anteriores');
        return;
      }

      await this.indicadoresService.actualizar(cambios);
      this.logger.log(
        `Indicadores actualizados: dólar=${cambios.dolar_oficial ?? '(sin cambio)'} ` +
          `ufv=${cambios.ufv ?? '(sin cambio)'} ` +
          `clima=${Object.keys(cambios.clima_por_region ?? {}).length} regiones`,
      );
    } finally {
      this.corriendo = false;
    }
  }

  private async traerBcb(): Promise<{ dolarOficial?: string; ufv?: string }> {
    try {
      const html = await this.pedirTexto(URL_BCB);
      const valores = parsearIndicadoresBcb(html);
      if (!valores.dolarOficial && !valores.ufv) {
        this.logger.warn('El HTML del BCB no trajo ni dólar ni UFV — ¿cambió la maquetación?');
      }
      return valores;
    } catch (error) {
      this.logger.warn(`No se pudo leer el BCB: ${this.motivo(error)}`);
      return {};
    }
  }

  private async traerClima(): Promise<Record<string, ClimaDeRegion> | null> {
    const regiones = await this.regionesConPortadaActiva();
    if (regiones.length === 0) return null;
    try {
      const respuesta = await this.pedirJson(urlOpenMeteo(regiones));
      return mapearClimaPorRegion(regiones, respuesta);
    } catch (error) {
      this.logger.warn(`No se pudo leer el clima: ${this.motivo(error)}`);
      return null;
    }
  }

  // Solo las regiones que hoy imprimen portada: pedirle a Open-Meteo las 10
  // siempre sería gastar por regiones que nadie mira. Se descartan las que no
  // tienen coordenada conocida (una región nueva o 'nacional').
  private async regionesConPortadaActiva(): Promise<string[]> {
    const configs = await this.configModel.find({ activa: true }).select('pagina_id').lean().exec();
    if (configs.length === 0) return [];
    const paginas = await this.paginaModel
      .find({ _id: { $in: configs.map((c) => c.pagina_id) } })
      .select('region')
      .lean()
      .exec();
    const regiones = new Set<string>();
    for (const pagina of paginas) {
      if (pagina.region && COORDENADAS_POR_REGION[pagina.region]) regiones.add(pagina.region);
    }
    return [...regiones];
  }

  private async pedirTexto(url: string): Promise<string> {
    const respuesta = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
    return respuesta.text();
  }

  private async pedirJson(url: string): Promise<unknown> {
    const respuesta = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
    return respuesta.json();
  }

  private motivo(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
