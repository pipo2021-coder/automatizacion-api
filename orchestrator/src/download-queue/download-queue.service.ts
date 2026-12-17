import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

export const DOWNLOAD_QUEUE_NAME = 'download';

export interface DownloadJobPayload {
  trabajoId: string;
  url: string;
  modo: 'linea_grafica' | 'directo';
  // Solo modo directo — params de continuación tras la descarga.
  captionCompartido?: string;
  hashtagsCompartidos?: string[];
  overridesPorPagina?: Record<
    string,
    { caption?: string; hashtags?: string[] }
  >;
  // Solo modo directo con programación. ISO strings (el payload de BullMQ es
  // JSON); `solicitadaEn` es el instante contra el que se validó la ventana.
  programacion?: { inicio: string; fin: string; solicitadaEn: string };
}

@Injectable()
export class DownloadQueueService {
  constructor(
    @InjectQueue(DOWNLOAD_QUEUE_NAME)
    private readonly queue: Queue<DownloadJobPayload>,
  ) {}

  async enqueue(payload: DownloadJobPayload): Promise<void> {
    await this.queue.add('descargar', payload);
  }
}
