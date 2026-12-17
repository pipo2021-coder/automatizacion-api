import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { IngestaService } from './ingesta.service';

@Injectable()
export class IngestaCronService implements OnModuleInit {
  private readonly logger = new Logger(IngestaCronService.name);

  constructor(
    private readonly ingestaService: IngestaService,
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly configService: ConfigService,
  ) {}

  // setInterval de Node desborda con delays > 2^31-1 ms (~24.8 días) y pasa a
  // dispararse en loop inmediato — visto en producción durante el canary del
  // 2026-07-29 con SCRAPE_INTERVAL_MINUTES=525600. Tope en 14 días.
  static readonly MAX_INTERVAL_MINUTES = 20_160;

  // Intervalo dinámico por env — @Cron() fija la expresión en tiempo de
  // decorado, por eso se registra a mano en el arranque.
  onModuleInit(): void {
    const crudo = Number(this.configService.get('SCRAPE_INTERVAL_MINUTES') ?? 15);
    const minutos =
      Number.isFinite(crudo) && crudo > 0
        ? Math.min(crudo, IngestaCronService.MAX_INTERVAL_MINUTES)
        : 15;
    const intervalo = setInterval(() => {
      void this.ingestaService.correrTodas();
    }, minutos * 60_000);
    this.schedulerRegistry.addInterval('ingesta-noticias', intervalo);
    this.logger.log(`Ingesta programada cada ${minutos} minutos`);
  }
}
