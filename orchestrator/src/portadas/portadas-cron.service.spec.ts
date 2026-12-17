// El constructor real de CronJob (lib `cron`) programa un timer real
// (`setTimeout` hasta el próximo tick) en cuanto se instancia con
// `start: true` — en un test eso deja un timer colgado que Jest reporta
// como "no se pudo salir limpio". Se mockea el módulo completo: la clase
// stub solo guarda los argumentos del constructor (cronTime/onTick/timeZone)
// para poder inspeccionarlos, sin programar nada real. onModuleInit() se
// testea contra esos argumentos capturados, nunca esperando que el timer
// dispare — correrCorrida() se invoca siempre a mano, directo.
jest.mock('cron', () => {
  const CronJobMock = jest.fn().mockImplementation(function (
    this: Record<string, unknown>,
    cronTime: string,
    onTick: () => void,
    _onComplete: null,
    _start: boolean,
    timeZone: string,
  ) {
    this.cronTime = cronTime;
    this.onTick = onTick;
    this.timeZone = timeZone;
  });
  return { CronJob: CronJobMock };
});

import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Logger } from '@nestjs/common';
import { CronJob } from 'cron';
import { Types } from 'mongoose';
import { PortadasCronService } from './portadas-cron.service';
import { fechaDeHoy } from './fecha.util';
import { EnvioService, ResultadoEnvio } from './envio.service';
import { EvolutionClient } from '../whatsapp/evolution-client';
import { PortadaConfig } from './portada-config.schema';
import { Portada } from './portada.schema';
import { Pagina } from '../paginas/pagina.schema';

describe('PortadasCronService', () => {
  let service: PortadasCronService;
  let logSpy: jest.SpyInstance;

  const enviar = jest.fn();
  const despachar = jest.fn();
  const generar = jest.fn();
  const rearmar = jest.fn();
  const huellaDeIndicadores = jest.fn();
  const enviarTexto = jest.fn();
  const configFind = jest.fn();
  const portadaFindOne = jest.fn();
  const paginaFindById = jest.fn();
  const addCronJob = jest.fn();
  const configGet = jest.fn();

  const paginaIdA = new Types.ObjectId();
  const paginaIdB = new Types.ObjectId();
  const paginaIdC = new Types.ObjectId();

  function config(paginaId: Types.ObjectId): PortadaConfig {
    return { pagina_id: paginaId, template_slug: 'clasico', activa: true, numero_edicion_actual: 3 } as PortadaConfig;
  }

  function envs(overrides: Record<string, string | undefined>): void {
    configGet.mockImplementation((key: string) => overrides[key]);
    despachar.mockResolvedValue({ estado: 'enviada', numero_edicion: 6, nombre_pagina: 'Radar Illimani' });
    rearmar.mockResolvedValue({ estado: 'generada', nombre_pagina: 'Radar Illimani' });
    huellaDeIndicadores.mockResolvedValue('huella-de-hoy');
    generar.mockResolvedValue({ estado: 'generada', portadaId: 'p1', nombre_pagina: 'Radar Illimani' });
  }

  beforeEach(async () => {
    jest.clearAllMocks();

    configFind.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue([]) }));
    portadaFindOne.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue(null) }));
    paginaFindById.mockImplementation((id: Types.ObjectId) => ({
      exec: jest.fn().mockResolvedValue({ _id: id, nombre: `Página ${String(id).slice(-4)}` }),
    }));
    enviarTexto.mockResolvedValue(undefined);
    envs({ PORTADAS_WHATSAPP_DESTINO: '59170000000' });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PortadasCronService,
        { provide: SchedulerRegistry, useValue: { addCronJob } },
        { provide: ConfigService, useValue: { get: configGet } },
        { provide: EnvioService, useValue: { enviar, despachar, generar, rearmar, huellaDeIndicadores } },
        { provide: EvolutionClient, useValue: { enviarTexto } },
        { provide: getModelToken(PortadaConfig.name), useValue: { find: configFind } },
        { provide: getModelToken(Portada.name), useValue: { findOne: portadaFindOne } },
        { provide: getModelToken(Pagina.name), useValue: { findById: paginaFindById } },
      ],
    }).compile();

    service = module.get(PortadasCronService);
    // El resumen de la corrida ya no sale por WhatsApp: se loguea (2026-08-30).
    logSpy = jest.spyOn((service as unknown as { logger: Logger }).logger, 'log').mockImplementation(() => undefined);
  });

  // Texto del resumen tal como quedó en el log.
  function textoResumen(): string {
    const linea = logSpy.mock.calls.map((c) => String(c[0])).find((t) => t.includes('📰 Portadas del'));
    return linea ?? '';
  }

  // Las portadas se arman la noche anterior y a la mañana solo se despachan:
  // armar las 20 toma ~25 minutos y depende de OpenAI y jsreport.
  describe('generación anticipada', () => {
    it('registra el segundo cron a las 21:00 por defecto', () => {
      service.onModuleInit();

      const nombres = addCronJob.mock.calls.map(([nombre]) => nombre);
      expect(nombres).toContain('portadas-diaria');
      expect(nombres).toContain('portadas-generacion');
      const generacion = addCronJob.mock.calls.find(([n]) => n === 'portadas-generacion')?.[1] as {
        cronTime: string;
      };
      expect(generacion.cronTime).toBe('0 00 21 * * *');
    });

    it('una hora de generación inválida no impide registrar el envío de la mañana', () => {
      configGet.mockImplementation((clave: string) =>
        clave === 'PORTADAS_GENERACION_HORA' ? '99:99' : undefined,
      );

      service.onModuleInit();

      const nombres = addCronJob.mock.calls.map(([nombre]) => nombre);
      expect(nombres).toContain('portadas-diaria');
      expect(nombres).not.toContain('portadas-generacion');
    });
  });

  describe('corrida de la mañana', () => {
    beforeEach(() => {
      // Sin configs activas el cron no procesa ninguna página.
      configFind.mockImplementation(() => ({
        exec: jest.fn().mockResolvedValue([config(new Types.ObjectId())]),
      }));
    });

    it('despacha la portada ya generada anoche, sin volver a armarla', async () => {
      const portadaLista = { _id: new Types.ObjectId(), estado: 'generada', jpg_path: '/shared/x.jpg' };
      portadaFindOne.mockImplementation((filtro: any) => ({
        // El primer findOne busca 'enviada' (ya salió hoy); el segundo, la
        // generada anoche.
        exec: jest.fn().mockResolvedValue(filtro?.estado === 'enviada' ? null : portadaLista),
      }));

      await service.correrCorrida();

      expect(despachar).toHaveBeenCalledWith(String(portadaLista._id));
      expect(enviar).not.toHaveBeenCalled();
    });

    // Última oportunidad: el tablero se editó después de armarla y el
    // rearmado no llegó a correr (reinicio, o cambio pasada la medianoche).
    it('rearma antes de mandar una portada marcada, en vez de mandar la vieja', async () => {
      const portadaLista = {
        _id: new Types.ObjectId(),
        estado: 'generada',
        jpg_path: '/shared/x.jpg',
        requiere_rearmado: true,
      };
      portadaFindOne.mockImplementation((filtro: any) => ({
        exec: jest.fn().mockResolvedValue(filtro?.estado === 'enviada' ? null : portadaLista),
      }));

      await service.correrCorrida();

      expect(rearmar).toHaveBeenCalledWith(String(portadaLista._id));
      expect(despachar).toHaveBeenCalledWith(String(portadaLista._id));
    });

    it('si el rearmado falla igual manda la versión anterior', async () => {
      const portadaLista = {
        _id: new Types.ObjectId(),
        estado: 'generada',
        jpg_path: '/shared/x.jpg',
        requiere_rearmado: true,
      };
      portadaFindOne.mockImplementation((filtro: any) => ({
        exec: jest.fn().mockResolvedValue(filtro?.estado === 'enviada' ? null : portadaLista),
      }));
      rearmar.mockResolvedValue({ estado: 'error', motivo: 'jsreport caído' });

      await service.correrCorrida();

      expect(despachar).toHaveBeenCalledWith(String(portadaLista._id));
    });

    // La edición se arma a las 21:00, pero el BCB publica el dólar del día
    // recién a la mañana y el cron de indicadores lo trae a las 05:30. Medido
    // sobre las 20 portadas del 2026-08-12: las 20 salieron con "Bs 11,77 · 11
    // ago" cuando el valor del día ya era 11,71.
    describe('indicadores del día', () => {
      function portadaConHuella(huella?: string) {
        const portada = {
          _id: new Types.ObjectId(),
          pagina_id: paginaIdA,
          estado: 'generada',
          jpg_path: '/shared/x.jpg',
          requiere_rearmado: false,
          indicadores_huella: huella,
        };
        portadaFindOne.mockImplementation((filtro: any) => ({
          exec: jest.fn().mockResolvedValue(filtro?.estado === 'enviada' ? null : portada),
        }));
        return portada;
      }

      it('rearma si el dólar cambió desde que se armó anoche', async () => {
        const portada = portadaConHuella('huella-de-anoche');

        await service.correrCorrida();

        expect(rearmar).toHaveBeenCalledWith(String(portada._id));
        expect(despachar).toHaveBeenCalledWith(String(portada._id));
      });

      it('no rearma si los indicadores son los mismos', async () => {
        const portada = portadaConHuella('huella-de-hoy');

        await service.correrCorrida();

        expect(rearmar).not.toHaveBeenCalled();
        expect(despachar).toHaveBeenCalledWith(String(portada._id));
      });

      // Portada armada antes de que existiera el campo: no hay con qué
      // comparar y rearmar por las dudas costaría un render de más en todas.
      it('una portada vieja sin huella se manda tal cual', async () => {
        const portada = portadaConHuella(undefined);

        await service.correrCorrida();

        expect(rearmar).not.toHaveBeenCalled();
        expect(despachar).toHaveBeenCalledWith(String(portada._id));
      });

      it('si no se pueden leer los indicadores, se manda lo que ya estaba armado', async () => {
        const portada = portadaConHuella('huella-de-anoche');
        huellaDeIndicadores.mockRejectedValue(new Error('mongo caído'));

        await service.correrCorrida();

        expect(rearmar).not.toHaveBeenCalled();
        expect(despachar).toHaveBeenCalledWith(String(portada._id));
      });
    });

    // Si la corrida nocturna falló, la mañana no puede quedarse sin portada.
    // El respaldo ya no manda por su cuenta: arma con generar() y la portada
    // se despacha en la fase 2, junto con todas las demás. Si mandara acá, ese
    // envío suelto rompería el bloque de imágenes.
    it('si no hay nada generado, la arma y la despacha en la fase de envío', async () => {
      portadaFindOne.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue(null) }));

      await service.correrCorrida();

      expect(generar).toHaveBeenCalled();
      expect(enviar).not.toHaveBeenCalled();
      expect(despachar).toHaveBeenCalledWith('p1');
    });
  });

  describe('onModuleInit', () => {
    it('registra el cron con la hora default (06:00) cuando no hay env', () => {
      envs({});
      service.onModuleInit();

      expect(CronJob).toHaveBeenCalledWith(
        '0 00 06 * * *',
        expect.any(Function),
        null,
        true,
        'America/La_Paz',
      );
      expect(addCronJob).toHaveBeenCalledWith('portadas-diaria', expect.anything());
    });

    it('registra el cron con la hora de PORTADAS_CRON_HORA', () => {
      envs({ PORTADAS_CRON_HORA: '07:30' });
      service.onModuleInit();

      expect(CronJob).toHaveBeenCalledWith(
        '0 30 07 * * *',
        expect.any(Function),
        null,
        true,
        'America/La_Paz',
      );
    });

    it('PORTADAS_CRON_HORA inválida ("25:99") no registra el cron job', () => {
      envs({ PORTADAS_CRON_HORA: '25:99' });
      service.onModuleInit();

      expect(CronJob).not.toHaveBeenCalled();
      expect(addCronJob).not.toHaveBeenCalled();
    });

    it('PORTADAS_CRON_HORA con formato basura ("mediodia") no registra el cron job', () => {
      envs({ PORTADAS_CRON_HORA: 'mediodia' });
      service.onModuleInit();

      expect(addCronJob).not.toHaveBeenCalled();
    });
  });

  describe('correrCorrida', () => {
    it('sin configs activas no llama a enviar ni al resumen', async () => {
      configFind.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue([]) }));

      await service.correrCorrida();

      expect(enviar).not.toHaveBeenCalled();
      expect(enviarTexto).not.toHaveBeenCalled();
    });

    it('3 configs activas: arma las no enviadas, salta la ya enviada hoy sin armarla', async () => {
      configFind.mockImplementation(() => ({
        exec: jest.fn().mockResolvedValue([config(paginaIdA), config(paginaIdB), config(paginaIdC)]),
      }));
      // paginaIdB ya tiene una portada 'enviada' hoy — se detecta antes de
      // llamar a enviar().
      portadaFindOne.mockImplementation((filtro: { pagina_id: Types.ObjectId }) => ({
        exec: jest.fn().mockResolvedValue(
          String(filtro.pagina_id) === String(paginaIdB) ? { _id: new Types.ObjectId() } : null,
        ),
      }));
      generar.mockImplementation(async (paginaId: string): Promise<ResultadoEnvio> => {
        if (paginaId === String(paginaIdA)) {
          return { estado: 'generada', portadaId: 'pA', nombre_pagina: 'Radar Illimani' };
        }
        return { estado: 'saltada', motivo: 'Solo 2 notas (mínimo 3)', nombre_pagina: 'El Incendiario' };
      });
      despachar.mockResolvedValue({ estado: 'enviada', numero_edicion: 4, nombre_pagina: 'Radar Illimani' });

      await service.correrCorrida();

      expect(generar).toHaveBeenCalledTimes(2);
      // Fecha explícita en las dos puntas (impresa y borrador): el respaldo
      // arma la edición de HOY, y no puede depender de en qué minuto corra.
      const respaldo = { disparo: 'cron', fechaObjetivo: fechaDeHoy(), fechaBorrador: fechaDeHoy() };
      expect(generar).toHaveBeenCalledWith(String(paginaIdA), respaldo);
      expect(generar).toHaveBeenCalledWith(String(paginaIdC), respaldo);
      expect(generar).not.toHaveBeenCalledWith(String(paginaIdB), expect.anything());
      // Solo la que quedó armada llega a la fase de envío.
      expect(despachar).toHaveBeenCalledTimes(1);
      expect(despachar).toHaveBeenCalledWith('pA');

      expect(enviarTexto).not.toHaveBeenCalled();
      const texto = textoResumen();
      expect(texto).toContain('✅ Enviadas: 1');
      expect(texto).toContain('⏭️ Saltadas: 1 (El Incendiario: Solo 2 notas (mínimo 3))');
      expect(texto).toContain('🔁 Ya enviadas: 1');
      expect(texto).not.toContain('❌ Errores');
    });

    it('una página que tira excepción no corta las demás — se cuenta como error', async () => {
      configFind.mockImplementation(() => ({
        exec: jest.fn().mockResolvedValue([config(paginaIdA), config(paginaIdB)]),
      }));
      generar.mockImplementation(async (paginaId: string): Promise<ResultadoEnvio> => {
        if (paginaId === String(paginaIdA)) {
          throw new Error('jsreport caído');
        }
        return { estado: 'generada', portadaId: 'pB', nombre_pagina: 'LP Today' };
      });
      despachar.mockResolvedValue({ estado: 'enviada', numero_edicion: 1, nombre_pagina: 'LP Today' });

      await service.correrCorrida();

      expect(generar).toHaveBeenCalledTimes(2);
      const texto = textoResumen();
      expect(texto).toContain('✅ Enviadas: 1');
      expect(texto).toContain('❌ Errores: 1');
      expect(texto).toContain('jsreport caído');
    });

    it('un resultado "error" de generar() (no una excepción) también se lista en Errores', async () => {
      configFind.mockImplementation(() => ({
        exec: jest.fn().mockResolvedValue([config(paginaIdA)]),
      }));
      generar.mockResolvedValue({
        estado: 'error',
        motivo: 'No se pudo generar la portada por un error interno.',
        nombre_pagina: 'Soy Paceño',
      });

      await service.correrCorrida();

      const texto = textoResumen();
      expect(texto).toContain('❌ Errores: 1 (Soy Paceño: No se pudo generar la portada por un error interno.)');
      expect(texto).not.toContain('✅ Enviadas');
      expect(texto).not.toContain('⏭️ Saltadas');
      expect(texto).not.toContain('🔁 Ya enviadas');
    });

    it('secciones en 0 se omiten del texto — solo enviadas > 0', async () => {
      configFind.mockImplementation(() => ({
        exec: jest.fn().mockResolvedValue([config(paginaIdA)]),
      }));
      generar.mockResolvedValue({ estado: 'generada', portadaId: 'pZ', nombre_pagina: 'Radar Illimani' });
      despachar.mockResolvedValue({ estado: 'enviada', numero_edicion: 1, nombre_pagina: 'Radar Illimani' });

      await service.correrCorrida();

      const texto = textoResumen();
      expect(texto).toContain('✅ Enviadas: 1');
      expect(texto).not.toContain('⏭️ Saltadas');
      expect(texto).not.toContain('🔁 Ya enviadas');
      expect(texto).not.toContain('❌ Errores');
    });

    // Pedido del equipo de difusión (2026-08-30): al grupo va solo el bloque de
    // imágenes. El resumen de la corrida pasa a ser una línea de log.
    it('la corrida no manda ningún texto por WhatsApp', async () => {
      configFind.mockImplementation(() => ({
        exec: jest.fn().mockResolvedValue([config(paginaIdA), config(paginaIdB)]),
      }));

      await service.correrCorrida();

      expect(enviarTexto).not.toHaveBeenCalled();
    });

    // Las 22 tienen que salir una atrás de otra: si el rearmado se intercala
    // entre envío y envío, llegan goteando (medido el 2026-08-29: de 10:00:00 a
    // 10:05:31) y en el chat no forman un bloque que se pueda reenviar junto.
    it('rearma TODAS las portadas antes de despachar la primera', async () => {
      const orden: string[] = [];
      configFind.mockImplementation(() => ({
        exec: jest.fn().mockResolvedValue([config(paginaIdA), config(paginaIdB)]),
      }));
      portadaFindOne.mockImplementation((filtro: Record<string, unknown>) => ({
        exec: jest.fn().mockResolvedValue(
          filtro.estado && typeof filtro.estado === 'object'
            ? { _id: new Types.ObjectId(), requiere_rearmado: true, jpg_path: '/x.jpg' }
            : null,
        ),
      }));
      rearmar.mockImplementation(async () => {
        orden.push('rearmar');
        return { estado: 'generada', nombre_pagina: 'Radar Illimani' };
      });
      despachar.mockImplementation(async () => {
        orden.push('despachar');
        return { estado: 'enviada', numero_edicion: 6, nombre_pagina: 'Radar Illimani' };
      });

      await service.correrCorrida();

      expect(orden).toEqual(['rearmar', 'rearmar', 'despachar', 'despachar']);
    });

    it('guard corriendo: una segunda llamada mientras la primera está en curso es no-op', async () => {
      configFind.mockImplementation(() => ({
        exec: jest.fn().mockResolvedValue([config(paginaIdA)]),
      }));
      const resolvers: Array<(valor: ResultadoEnvio) => void> = [];
      generar.mockImplementation(
        () =>
          new Promise<ResultadoEnvio>((resolve) => {
            resolvers.push(resolve);
          }),
      );

      const primeraCorrida = service.correrCorrida();
      const segundaCorrida = service.correrCorrida(); // debe salir de inmediato, sin tocar configFind otra vez

      // La primera corrida todavía tiene que atravesar dos awaits reales
      // (configModel.find().exec() y portadaModel.findOne().exec()) antes de
      // llegar a llamar generar() — un setImmediate real vacía la cola de
      // microtasks pendiente sin depender de un número mágico de
      // `await Promise.resolve()` encadenados.
      await new Promise((resolve) => setImmediate(resolve));
      expect(resolvers).toHaveLength(1);
      resolvers[0]({ estado: 'generada', portadaId: 'pW', nombre_pagina: 'Radar Illimani' });
      await Promise.all([primeraCorrida, segundaCorrida]);

      expect(configFind).toHaveBeenCalledTimes(1);
      expect(generar).toHaveBeenCalledTimes(1);
      expect(despachar).toHaveBeenCalledTimes(1);
    });

    // El resumen ya no depende de WhatsApp: sin destino configurado sigue
    // quedando en el log, que es donde se mira qué medio no salió.
    it('el resumen queda en el log aunque no haya destino de WhatsApp', async () => {
      envs({}); // sin destino
      configFind.mockImplementation(() => ({
        exec: jest.fn().mockResolvedValue([config(paginaIdA)]),
      }));
      generar.mockResolvedValue({ estado: 'generada', portadaId: 'pV', nombre_pagina: 'Radar Illimani' });
      despachar.mockResolvedValue({ estado: 'enviada', numero_edicion: 1, nombre_pagina: 'Radar Illimani' });

      await service.correrCorrida();

      expect(enviarTexto).not.toHaveBeenCalled();
      expect(textoResumen()).toContain('✅ Enviadas: 1');
    });

    // Fase 2: que WhatsApp rechace UNA imagen no puede dejar sin mandar a las
    // que vienen detrás. Reemplaza al viejo test del resumen por WhatsApp, que
    // ya no existe.
    it('un fallo al despachar una portada no corta el envío de las demás', async () => {
      configFind.mockImplementation(() => ({
        exec: jest.fn().mockResolvedValue([config(paginaIdA), config(paginaIdB)]),
      }));
      generar.mockImplementation(async (paginaId: string): Promise<ResultadoEnvio> => ({
        estado: 'generada',
        portadaId: paginaId === String(paginaIdA) ? 'pFalla' : 'pOk',
        nombre_pagina: 'Radar Illimani',
      }));
      despachar.mockImplementation(async (portadaId: string): Promise<ResultadoEnvio> => {
        if (portadaId === 'pFalla') throw new Error('Evolution caído');
        return { estado: 'enviada', numero_edicion: 1, nombre_pagina: 'LP Today' };
      });

      await expect(service.correrCorrida()).resolves.toBeUndefined();

      expect(despachar).toHaveBeenCalledTimes(2);
      const texto = textoResumen();
      expect(texto).toContain('✅ Enviadas: 1');
      expect(texto).toContain('❌ Errores: 1');
      expect(texto).toContain('Evolution caído');
    });
  });
});
