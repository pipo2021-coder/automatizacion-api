import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import {
  DOWNLOAD_QUEUE_NAME,
  DownloadQueueService,
} from './download-queue.service';

@Module({
  imports: [
    BullModule.registerQueue({
      name: DOWNLOAD_QUEUE_NAME,
      defaultJobOptions: {
        // 5 intentos con backoff largo (15s/30s/60s/120s, ~4 min peor caso):
        // la extracción de TikTok falla intermitente (~60% de los intentos,
        // ver clasificarError en yt-dlp-client.ts) y las fallas vienen en
        // RÁFAGAS — un job real en prod falló 4 intentos en 43s mientras
        // probes manuales minutos después andaban. Reintentos pegados se
        // correlacionan; espaciarlos importa más que sumarlos. Workarounds
        // descartados con medición real: user-agent falso (2/8 OK, peor que
        // la base) — el challenge anti-bot de TikTok no depende de UA ni IP
        // (yt-dlp/yt-dlp#15418, sin fix upstream al 2026-07-29).
        attempts: 5,
        backoff: { type: 'exponential', delay: 15000 },
      },
    }),
  ],
  providers: [DownloadQueueService],
  exports: [DownloadQueueService],
})
export class DownloadQueueModule {}
