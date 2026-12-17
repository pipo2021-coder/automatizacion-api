import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { AnaliticaEnvioService } from './analitica-envio.service';

const NOMBRE_JOB = 'reporte-web-diario';
// 08:00: el reporte es del día ANTERIOR completo, así que no hay apuro por
// salir temprano — y a esa hora la corrida de portadas (06:00-06:30) ya
// terminó, sin competirle CPU a jsreport.
const HORA_DEFAULT = '08:00';
const TIMEZONE = 'America/La_Paz';
const FORMATO_HORA = /^([01]\d|2[0-3]):([0-5]\d)$/;

@Injectable()
export class AnaliticaCronService implements OnModuleInit {
  private readonly logger = new Logger(AnaliticaCronService.name);
  private corriendo = false;

  constructor(
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly configService: ConfigService,
    private readonly envioService: AnaliticaEnvioService,
  ) {}

  onModuleInit(): void {
    const horaCruda = this.configService.get<string>('ANALITICA_CRON_HORA') ?? HORA_DEFAULT;
    const match = FORMATO_HORA.exec(horaCruda);
    if (!match) {
      this.logger.error(
        `ANALITICA_CRON_HORA inválida ("${horaCruda}") — se esperaba HH:MM. Reporte web NO registrado.`,
      );
      return;
    }
    const [, hora, minuto] = match;
    const job = new CronJob(`0 ${minuto} ${hora} * * *`, () => void this.correr(), null, true, TIMEZONE);
    this.schedulerRegistry.addCronJob(NOMBRE_JOB, job);
    this.logger.log(`Cron del reporte web registrado a las ${horaCruda} (${TIMEZONE})`);
  }

  // Mismo guard que el resto de los crons del proyecto: un tick nuevo mientras
  // el anterior sigue en curso se saltea, no corre en paralelo sobre las
  // mismas propiedades.
  async correr(): Promise<void> {
    if (this.corriendo) {
      this.logger.warn('Ya hay un reporte web en curso — se salta este tick');
      return;
    }
    this.corriendo = true;
    try {
      const resultado = await this.envioService.generarYEnviar(new Date());
      this.logger.log(
        `Reporte web: ${resultado.estado}` +
          (resultado.sitios ? ` (${resultado.sitios} sitios)` : '') +
          (resultado.motivo ? ` — ${resultado.motivo}` : ''),
      );
    } catch (error) {
      const motivo = error instanceof Error ? error.message : String(error);
      this.logger.error(`El reporte web falló de punta a punta: ${motivo}`);
    } finally {
      this.corriendo = false;
    }
  }
}
