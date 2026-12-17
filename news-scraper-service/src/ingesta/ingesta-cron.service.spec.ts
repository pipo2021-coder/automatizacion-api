import { IngestaCronService } from './ingesta-cron.service';

describe('IngestaCronService', () => {
  it('registra el intervalo con los minutos de la config', () => {
    const ingestaService = { correrTodas: jest.fn() } as any;
    const schedulerRegistry = { addInterval: jest.fn() } as any;
    const configService = { get: jest.fn().mockReturnValue('5') } as any;
    const cron = new IngestaCronService(ingestaService, schedulerRegistry, configService);
    cron.onModuleInit();
    expect(schedulerRegistry.addInterval).toHaveBeenCalledWith(
      'ingesta-noticias',
      expect.anything(),
    );
    const intervalo = schedulerRegistry.addInterval.mock.calls[0][1];
    clearInterval(intervalo); // no dejar el timer vivo en el test runner
  });

  // Bug real de producción (canary 2026-07-29): un delay > 2^31-1 ms desborda
  // setInterval y el timer dispara en loop inmediato en vez de esperar.
  it.each([
    ['525600', IngestaCronService.MAX_INTERVAL_MINUTES], // 1 año → clamp a 14 días
    ['', 15], // Number('') === 0 → default, no un intervalo de 0ms
    ['-5', 15],
  ])('clampa/sanea SCRAPE_INTERVAL_MINUTES=%s', (valor, esperadoMinutos) => {
    const setIntervalSpy = jest.spyOn(global, 'setInterval');
    const schedulerRegistry = { addInterval: jest.fn() } as any;
    const configService = { get: jest.fn().mockReturnValue(valor) } as any;
    const cron = new IngestaCronService({ correrTodas: jest.fn() } as any, schedulerRegistry, configService);
    cron.onModuleInit();
    expect(setIntervalSpy).toHaveBeenCalledWith(expect.any(Function), esperadoMinutos * 60_000);
    clearInterval(schedulerRegistry.addInterval.mock.calls[0][1]);
    setIntervalSpy.mockRestore();
  });
});
