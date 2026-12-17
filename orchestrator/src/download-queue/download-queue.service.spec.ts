import { DownloadQueueService } from './download-queue.service';

describe('DownloadQueueService', () => {
  it('encola un job "descargar" con el payload', async () => {
    const add = jest.fn().mockResolvedValue(undefined);
    const service = new DownloadQueueService({ add } as never);
    await service.enqueue({
      trabajoId: 't1',
      url: 'https://tiktok.com/x',
      modo: 'linea_grafica',
    });
    expect(add).toHaveBeenCalledWith('descargar', {
      trabajoId: 't1',
      url: 'https://tiktok.com/x',
      modo: 'linea_grafica',
    });
  });
});
