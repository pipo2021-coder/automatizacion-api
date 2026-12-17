// Mismo gotcha ya documentado en portadas-cron.service.spec.ts: el CronJob
// real programa un timer en cuanto se instancia con start: true y deja a Jest
// colgado. El stub solo guarda los argumentos del constructor.
jest.mock('cron', () => {
  const CronJobMock = jest.fn().mockImplementation(function (
    this: Record<string, unknown>,
    cronTime: string,
    onTick: () => void,
  ) {
    this.cronTime = cronTime;
    this.onTick = onTick;
  });
  return { CronJob: CronJobMock };
});

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { SchedulerRegistry } from '@nestjs/schedule';
import { IndicadoresCronService } from './indicadores-cron.service';
import { IndicadoresService } from './indicadores.service';
import { PortadaConfig } from './portada-config.schema';
import { Pagina } from '../paginas/pagina.schema';

const HTML_BCB = `
<article class="bcb-kpi2-card is-tc-oficial"><span class="bcb-tco-num">12,08</span></article>
<article class="bcb-kpi2-card is-single"><p class="bcb-kpi2-name">Unidad de fomento a la vivienda</p>
<span class="bcb-val-money"><span class="bcb-cur">Bs</span>3,32315</span></article>`;

describe('IndicadoresCronService', () => {
  let service: IndicadoresCronService;

  const obtener = jest.fn();
  const actualizar = jest.fn();
  const configFind = jest.fn();
  const paginaFind = jest.fn();
  const addCronJob = jest.fn();
  const configGet = jest.fn();

  function respuestaOk(cuerpo: unknown, tipo: 'json' | 'texto' = 'json') {
    return {
      ok: true,
      status: 200,
      json: async () => cuerpo,
      text: async () => cuerpo as string,
      __tipo: tipo,
    } as never;
  }

  beforeEach(async () => {
    jest.clearAllMocks();
    obtener.mockResolvedValue({ dolar_oficial: 'Bs 11,80', ufv: '2,68', clima_por_region: {} });
    actualizar.mockImplementation(async (cambios) => cambios);
    configFind.mockReturnValue({
      select: () => ({ lean: () => ({ exec: async () => [{ pagina_id: 'p1' }] }) }),
    });
    paginaFind.mockReturnValue({
      select: () => ({ lean: () => ({ exec: async () => [{ region: 'La Paz' }] }) }),
    });
    configGet.mockReturnValue(undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        IndicadoresCronService,
        { provide: SchedulerRegistry, useValue: { addCronJob } },
        { provide: ConfigService, useValue: { get: configGet } },
        { provide: IndicadoresService, useValue: { obtener, actualizar } },
        { provide: getModelToken(PortadaConfig.name), useValue: { find: configFind } },
        { provide: getModelToken(Pagina.name), useValue: { find: paginaFind } },
      ],
    }).compile();

    service = module.get(IndicadoresCronService);
  });

  afterEach(() => {
    delete (global as { fetch?: unknown }).fetch;
  });

  // Cada fuente responde bien → se escribe el mismo documento singleton que
  // escribe el PATCH manual.
  it('guarda el dólar oficial con prefijo Bs, la UFV y el clima de las regiones activas', async () => {
    (global as { fetch?: unknown }).fetch = jest.fn(async (url: string) =>
      url.includes('bcb.gob.bo')
        ? respuestaOk(HTML_BCB, 'texto')
        : respuestaOk([
            {
              daily: {
                time: ['2026-08-06'],
                temperature_2m_max: [15.1],
                temperature_2m_min: [-1.2],
                weather_code: [0],
              },
            },
          ]),
    );

    await service.correr();

    expect(actualizar).toHaveBeenCalledWith({
      dolar_oficial: 'Bs 12,08',
      ufv: '3,32315',
      clima_por_region: { 'La Paz': '15°/-1°' },
      // El documento editorial pide clima SEMANAL; el del día de arriba sale
      // del primer elemento de esta misma serie.
      clima_semana_por_region: {
        'La Paz': [{ dia: 'JUE', max: 15, min: -1, codigo: 0 }],
      },
    });
  });

  // Si el BCB cambia su HTML o se cae, se conserva el valor anterior: escribir
  // vacío dejaría la portada del día con el recuadro en blanco.
  it('si el BCB falla, no toca ni dólar ni UFV pero sí guarda el clima', async () => {
    (global as { fetch?: unknown }).fetch = jest.fn(async (url: string) => {
      if (url.includes('bcb.gob.bo')) throw new Error('ETIMEDOUT');
      return respuestaOk([
        {
          daily: {
            time: ['2026-08-06'],
            temperature_2m_max: [20],
            temperature_2m_min: [5],
            weather_code: [3],
          },
        },
      ]);
    });

    await service.correr();

    expect(actualizar).toHaveBeenCalledWith({
      clima_por_region: { 'La Paz': '20°/5°' },
      clima_semana_por_region: { 'La Paz': [{ dia: 'JUE', max: 20, min: 5, codigo: 3 }] },
    });
  });

  // Sin escritura, `updatedAt` queda viejo — y el aviso de "más de 24h" que ya
  // muestra el frontend pasa a significar "el job se rompió".
  it('si fallan las dos fuentes no escribe nada', async () => {
    (global as { fetch?: unknown }).fetch = jest.fn(async () => {
      throw new Error('sin red');
    });

    await service.correr();

    expect(actualizar).not.toHaveBeenCalled();
  });

  it('conserva el clima de las regiones que hoy no vinieron', async () => {
    obtener.mockResolvedValue({
      dolar_oficial: 'Bs 11,80',
      ufv: '2,68',
      clima_por_region: { 'La Paz': '10°/0°', Beni: '31°/22°' },
      clima_semana_por_region: {
        'La Paz': [{ dia: 'MIÉ', max: 10, min: 0, codigo: 0 }],
        Beni: [{ dia: 'MIÉ', max: 31, min: 22, codigo: 0 }],
      },
    });
    (global as { fetch?: unknown }).fetch = jest.fn(async (url: string) =>
      url.includes('bcb.gob.bo')
        ? respuestaOk(HTML_BCB, 'texto')
        : respuestaOk([
            {
              daily: {
                time: ['2026-08-06'],
                temperature_2m_max: [15.1],
                temperature_2m_min: [-1.2],
                weather_code: [0],
              },
            },
          ]),
    );

    await service.correr();

    const cambios = actualizar.mock.calls[0][0];
    expect(cambios.clima_por_region).toEqual({ 'La Paz': '15°/-1°', Beni: '31°/22°' });
    // El merge tiene que valer también para la semana: si no, la región que
    // hoy no vino se quedaría sin tira de pronóstico en su portada.
    expect(Object.keys(cambios.clima_semana_por_region)).toEqual(['La Paz', 'Beni']);
    expect(cambios.clima_semana_por_region['La Paz']).toEqual([
      { dia: 'JUE', max: 15, min: -1, codigo: 0 },
    ]);
    expect(cambios.clima_semana_por_region.Beni).toEqual([
      { dia: 'MIÉ', max: 31, min: 22, codigo: 0 },
    ]);
  });

  it('no pide clima si ninguna página con portada activa tiene región conocida', async () => {
    paginaFind.mockReturnValue({
      select: () => ({ lean: () => ({ exec: async () => [{ region: 'nacional' }] }) }),
    });
    const fetchMock = jest.fn(async (url: string) => {
      expect(url).toContain('bcb.gob.bo');
      return respuestaOk(HTML_BCB, 'texto');
    });
    (global as { fetch?: unknown }).fetch = fetchMock;

    await service.correr();

    // Una sola llamada, y es la del BCB: no se pide clima de nada.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  describe('registro del cron', () => {
    it('con hora inválida no registra el job (no revienta el boot)', () => {
      configGet.mockReturnValue('25:99');

      service.onModuleInit();

      expect(addCronJob).not.toHaveBeenCalled();
    });

    it('sin env usa 05:30, media hora antes del envío diario', () => {
      service.onModuleInit();

      expect(addCronJob).toHaveBeenCalledTimes(1);
      const job = addCronJob.mock.calls[0][1] as { cronTime: string };
      // La hora viaja con el cero a la izquierda tal como está en HH:MM.
      expect(job.cronTime).toBe('0 30 05 * * *');
    });
  });
});
