import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { CronJob } from 'cron';
import { EnvioService, ResultadoEnvio } from './envio.service';
import { PortadaConfig, PortadaConfigDocument } from './portada-config.schema';
import { Portada, PortadaDocument } from './portada.schema';
import { Pagina, PaginaDocument } from '../paginas/pagina.schema';
import { fechaDeHoy, fechaDeManana, fechaLarga } from './fecha.util';

const NOMBRE_JOB = 'portadas-diaria';
const NOMBRE_JOB_GENERACION = 'portadas-generacion';
const HORA_DEFAULT = '06:00';
// Se arman la noche anterior y a la mañana solo se despachan: armar las 20
// toma ~25 minutos y depende de OpenAI y de jsreport, y a las 06:00 conviene
// que el envío sea inmediato y sin nada que pueda fallar. Si la corrida
// nocturna no dejó nada listo, la de la mañana genera y manda igual.
const HORA_GENERACION_DEFAULT = '21:00';
const TIMEZONE = 'America/La_Paz';
const FORMATO_HORA = /^([01]\d|2[0-3]):([0-5]\d)$/;

interface NombreConMotivo {
  nombre: string;
  motivo: string;
}

// Una portada ya lista en disco, esperando la fase de envío.
interface PortadaLista {
  portadaId: string;
  paginaId: string;
}

interface ResumenCorrida {
  enviadas: number;
  saltadas: NombreConMotivo[];
  yaEnviadas: string[];
  errores: NombreConMotivo[];
}

// Cron dinámico: la hora viene de env (PORTADAS_CRON_HORA), así que no se
// puede fijar con el decorador @Cron() en tiempo de compilación — mismo
// motivo que ingesta-cron.service.ts del news-scraper, acá con `CronJob` de
// la lib `cron` (dependencia transitiva de @nestjs/schedule) en vez de
// setInterval porque necesitamos una hora exacta del día, no un intervalo.
@Injectable()
export class PortadasCronService implements OnModuleInit {
  private readonly logger = new Logger(PortadasCronService.name);
  private corriendo = false;

  constructor(
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly configService: ConfigService,
    private readonly envioService: EnvioService,
    @InjectModel(PortadaConfig.name) private readonly configModel: Model<PortadaConfigDocument>,
    @InjectModel(Portada.name) private readonly portadaModel: Model<PortadaDocument>,
    @InjectModel(Pagina.name) private readonly paginaModel: Model<PaginaDocument>,
  ) {}

  onModuleInit(): void {
    const horaCruda = this.configService.get<string>('PORTADAS_CRON_HORA') ?? HORA_DEFAULT;
    const match = FORMATO_HORA.exec(horaCruda);
    if (!match) {
      this.logger.error(
        `PORTADAS_CRON_HORA inválida ("${horaCruda}") — se esperaba formato HH:MM. Cron de portadas NO registrado.`,
      );
      return;
    }
    const [, hora, minuto] = match;
    const cronTime = `0 ${minuto} ${hora} * * *`;
    const job = new CronJob(cronTime, () => void this.correrCorrida(), null, true, TIMEZONE);
    this.schedulerRegistry.addCronJob(NOMBRE_JOB, job);
    this.logger.log(`Cron de portadas (envío) registrado a las ${horaCruda} (${TIMEZONE})`);

    this.registrarGeneracion();
  }

  private registrarGeneracion(): void {
    const horaCruda =
      this.configService.get<string>('PORTADAS_GENERACION_HORA') ?? HORA_GENERACION_DEFAULT;
    const match = FORMATO_HORA.exec(horaCruda);
    if (!match) {
      this.logger.error(
        `PORTADAS_GENERACION_HORA inválida ("${horaCruda}") — se esperaba HH:MM. ` +
          `Las portadas se van a armar en el momento del envío.`,
      );
      return;
    }
    const [, hora, minuto] = match;
    const job = new CronJob(
      `0 ${minuto} ${hora} * * *`,
      () => void this.correrGeneracion(),
      null,
      true,
      TIMEZONE,
    );
    this.schedulerRegistry.addCronJob(NOMBRE_JOB_GENERACION, job);
    this.logger.log(`Cron de portadas (generación anticipada) registrado a las ${horaCruda} (${TIMEZONE})`);
  }

  // Arma las portadas de MAÑANA y las deja guardadas, sin mandarlas.
  async correrGeneracion(): Promise<void> {
    if (this.corriendo) {
      this.logger.warn('Ya hay una corrida de portadas en curso — se salta la generación');
      return;
    }
    this.corriendo = true;
    try {
      const configs = await this.configModel.find({ activa: true }).exec();
      const fecha = fechaDeManana();
      let generadas = 0;
      const fallidas: NombreConMotivo[] = [];

      for (const config of configs) {
        const paginaId = String(config.pagina_id);
        try {
          // Idempotente: si ya se generó (o incluso se envió) la de mañana, no
          // se arma de nuevo — un reintento manual del job no duplica ediciones.
          const yaHay = await this.portadaModel
            .findOne({ pagina_id: config.pagina_id, fecha, estado: { $in: ['generada', 'enviada'] } })
            .exec();
          if (yaHay) continue;

          const resultado = await this.envioService.generar(paginaId, {
            disparo: 'cron',
            fechaObjetivo: fecha,
            // Explícita, igual que la fecha impresa: el borrador es el de la
            // edición que se está armando. Sin esto dependería de en qué
            // minuto caiga la corrida (ver EdicionService).
            fechaBorrador: fecha,
          });
          if (resultado.estado === 'generada') generadas++;
          else if (resultado.estado === 'error') {
            fallidas.push({ nombre: resultado.nombre_pagina ?? paginaId, motivo: resultado.motivo ?? '' });
          }
        } catch (error) {
          const motivo = error instanceof Error ? error.message : String(error);
          fallidas.push({ nombre: await this.nombrePagina(config.pagina_id), motivo });
        }
      }

      this.logger.log(
        `Generación anticipada para el ${fecha}: ${generadas} portadas listas` +
          (fallidas.length > 0 ? ` · ${fallidas.length} fallaron` : ''),
      );
      for (const fallida of fallidas) {
        this.logger.warn(`No se pudo generar la portada de ${fallida.nombre}: ${fallida.motivo}`);
      }
    } catch (error) {
      const motivo = error instanceof Error ? error.message : String(error);
      this.logger.error(`La generación anticipada falló de punta a punta: ${motivo}`);
    } finally {
      this.corriendo = false;
    }
  }

  // Wrapper con guard — patrón noticias-pipeline.service.ts: si un tick
  // anterior sigue en curso (una portada con muchas páginas puede tardar
  // varios minutos entre jsreport + WhatsApp por página), el nuevo tick sale
  // sin hacer nada en vez de correr en paralelo sobre las mismas configs.
  async correrCorrida(): Promise<void> {
    if (this.corriendo) {
      this.logger.warn('Ya hay una corrida de portadas en curso — se salta este tick');
      return;
    }
    this.corriendo = true;
    try {
      await this.ejecutarCorrida();
    } catch (error) {
      const motivo = error instanceof Error ? error.message : String(error);
      this.logger.error(`Corrida de portadas falló de punta a punta: ${motivo}`);
    } finally {
      this.corriendo = false;
    }
  }

  private async ejecutarCorrida(): Promise<void> {
    const configs = await this.configModel.find({ activa: true }).exec();
    if (configs.length === 0) return;

    // Un solo ancla de tiempo para toda la corrida (lookup de `portadas` de
    // "hoy" y el encabezado del resumen) — evita que una corrida larga que
    // cruce medianoche muestre una fecha en el header distinta de la que
    // usó para decidir qué páginas ya estaban enviadas.
    const ahora = new Date();
    const fecha = fechaDeHoy(ahora);
    const resumen: ResumenCorrida = { enviadas: 0, saltadas: [], yaEnviadas: [], errores: [] };

    // DOS FASES, a propósito (2026-08-30). Antes el envío vivía adentro de este
    // bucle: se rearmaba una portada (~15s, y como el BCB publica el dólar a la
    // mañana los indicadores cambian TODOS los días, así que se rearman las 22)
    // y se la mandaba ahí mismo. Medido el 2026-08-29, las 22 salieron entre
    // las 10:00:00 y las 10:05:31: en el chat llegan goteando durante cinco
    // minutos y medio, mezcladas con lo que se haya hablado en el medio, y no
    // hay forma de seleccionarlas y reenviarlas como un bloque. Primero se
    // dejan las 22 listas en disco, después se mandan una atrás de otra.
    const listas: PortadaLista[] = [];
    for (const config of configs) {
      const lista = await this.prepararPagina(config, fecha, resumen);
      if (lista) listas.push(lista);
    }

    for (const { portadaId, paginaId } of listas) {
      await this.despacharPagina(portadaId, paginaId, resumen);
    }

    this.registrarResumen(ahora, resumen);
  }

  // Pre-chequea `portadas` directo (en vez de dejar que enviar() tire el
  // ConflictException de "ya fue enviada") para poder resolver el nombre de
  // la página sin depender de un ResultadoEnvio que en ese caso no existe, y
  // para no pagar el armado completo del tablero de una página que de
  // entrada ya sabemos que no hay que tocar. `forzar` nunca se pasa desde el
  // cron — una segunda edición manual es decisión humana, no automática.
  private async prepararPagina(
    config: PortadaConfigDocument,
    fecha: string,
    resumen: ResumenCorrida,
  ): Promise<PortadaLista | null> {
    const paginaId = String(config.pagina_id);
    try {
      const yaEnviada = await this.portadaModel
        .findOne({ pagina_id: config.pagina_id, fecha, estado: 'enviada' })
        .exec();
      if (yaEnviada) {
        resumen.yaEnviadas.push(await this.nombrePagina(config.pagina_id));
        return null;
      }

      // Camino normal: la portada ya se armó anoche y acá solo se manda. Se
      // incluye 'error' con imagen en disco: si el envío falló (WhatsApp
      // caído), se reintenta MANDAR la misma edición en vez de armar otra y
      // quemar un número de edición.
      const lista = await this.portadaModel
        .findOne({
          pagina_id: config.pagina_id,
          fecha,
          estado: { $in: ['generada', 'error'] },
          jpg_path: { $exists: true },
        })
        .exec();
      // Quedó marcada para rearmar y el rearmado no llegó a correr (reinicio
      // del servicio, o un cambio hecho pasada la medianoche). Se rearma ACÁ,
      // antes de mandar: es la última oportunidad de que salga con lo último.
      // Si el rearmado falla, `rearmar` deja la edición ya armada intacta y se
      // manda esa — vieja, pero completa.
      // La edición se armó anoche a las 21:00, pero el BCB publica el dólar del
      // día recién a la mañana y el cron de indicadores lo trae a las 05:30 —
      // media hora antes de esta corrida. Sin este chequeo, el JPG de anoche
      // sale con el valor de AYER y su propia franja lo delata ("BCB · 11 ago"
      // en una portada fechada 12 de agosto). Verificado sobre las 20 portadas
      // impresas del 2026-08-12: las 20 decían "Bs 11,77 · 11 ago" cuando el
      // valor del día ya era 11,71.
      const indicadoresCambiaron = lista ? await this.indicadoresCambiaron(lista) : false;
      if (lista && (lista.requiere_rearmado || indicadoresCambiaron)) {
        this.logger.log(
          `Rearmando la portada ${lista._id} antes de mandarla` +
            (indicadoresCambiaron && !lista.requiere_rearmado ? ' (cambiaron los indicadores)' : ''),
        );
        const rearmada = await this.envioService.rearmar(String(lista._id));
        if (rearmada.estado !== 'generada') {
          this.logger.warn(
            `No se pudo rearmar la portada ${lista._id} (${rearmada.motivo ?? rearmada.estado}) — ` +
              `sale la versión anterior`,
          );
        }
      }
      if (lista) return { portadaId: String(lista._id), paginaId };

      // Respaldo: la generación nocturna no dejó nada (falló, o la config se
      // activó después). Se arma ACÁ y se despacha en la fase 2 junto con las
      // demás — antes esto llamaba a `enviar()`, que arma Y manda de una, y ese
      // envío suelto en el medio del bucle rompía el bloque.
      const generada = await this.envioService.generar(paginaId, {
        disparo: 'cron',
        fechaObjetivo: fecha,
        fechaBorrador: fecha,
      });
      if (generada.estado !== 'generada' || !generada.portadaId) {
        this.clasificar(generada, paginaId, resumen);
        return null;
      }
      return { portadaId: generada.portadaId, paginaId };
    } catch (error) {
      // Una excepción acá (ConflictException por una carrera real entre el
      // pre-chequeo y generar(), NotFoundException si la página se borró
      // entre medio, o cualquier otra) no debe cortar el resto de las
      // páginas — se cuenta como error de ESTA página y se sigue.
      const motivo = error instanceof Error ? error.message : String(error);
      this.logger.error(`Cron de portadas: falló la página ${paginaId} — ${motivo}`);
      resumen.errores.push({ nombre: await this.nombrePagina(config.pagina_id), motivo });
      return null;
    }
  }

  // Fase 2: leer el JPG de disco y mandarlo. Son segundos por medio, así que
  // las 22 salen seguidas. Un fallo de una no corta las demás — mismo criterio
  // que la fase de preparación.
  private async despacharPagina(
    portadaId: string,
    paginaId: string,
    resumen: ResumenCorrida,
  ): Promise<void> {
    try {
      this.clasificar(await this.envioService.despachar(portadaId), paginaId, resumen);
    } catch (error) {
      const motivo = error instanceof Error ? error.message : String(error);
      this.logger.error(`Cron de portadas: falló el envío de ${paginaId} — ${motivo}`);
      resumen.errores.push({ nombre: await this.nombrePagina(new Types.ObjectId(paginaId)), motivo });
    }
  }

  // ¿Los indicadores de hoy son distintos de los que quedaron impresos anoche?
  // La huella se calcula por REGIÓN (el clima es propio de cada medio), así que
  // se resuelve la página de esta portada antes de compararla.
  //
  // Una portada vieja sin huella (armada antes de que este campo existiera) no
  // se rearma: no hay con qué comparar, y rearmar por las dudas costaría un
  // render de más en todas ellas la primera mañana.
  private async indicadoresCambiaron(portada: PortadaDocument): Promise<boolean> {
    if (!portada.indicadores_huella) return false;
    try {
      const pagina = await this.paginaModel.findById(portada.pagina_id).exec();
      const vigente = await this.envioService.huellaDeIndicadores(pagina?.region);
      return vigente !== portada.indicadores_huella;
    } catch (error) {
      // Un fallo leyendo los indicadores no puede impedir el envío: se manda lo
      // que ya está armado, que es exactamente lo que pasaba antes de esto.
      const motivo = error instanceof Error ? error.message : String(error);
      this.logger.warn(`No se pudo comparar los indicadores de ${portada._id} — ${motivo}`);
      return false;
    }
  }

  private clasificar(resultado: ResultadoEnvio, paginaId: string, resumen: ResumenCorrida): void {
    const nombre = resultado.nombre_pagina ?? paginaId;
    switch (resultado.estado) {
      case 'enviada':
        resumen.enviadas += 1;
        break;
      case 'saltada':
        resumen.saltadas.push({ nombre, motivo: resultado.motivo ?? 'sin motivo' });
        break;
      case 'error':
        resumen.errores.push({ nombre, motivo: resultado.motivo ?? 'sin motivo' });
        break;
    }
  }

  private async nombrePagina(paginaId: Types.ObjectId): Promise<string> {
    const pagina = await this.paginaModel.findById(paginaId).exec();
    return pagina?.nombre ?? String(paginaId);
  }

  // El resumen va al LOG, no al grupo (2026-08-30, pedido del equipo de
  // difusión). Al chat va solo el bloque de imágenes: un mensaje de texto
  // detrás de las 22 portadas las separa de lo que venga después y ensucia
  // justo lo que se quiere poder seleccionar y reenviar de una. El texto es el
  // mismo de siempre, así que un medio que no salió se sigue viendo — en
  // `docker compose logs orchestrator`, no en WhatsApp. Es exactamente el mismo
  // criterio que ya tenía la corrida de generación de las 21:00, que nunca
  // mandó nada por WhatsApp.
  private registrarResumen(ahora: Date, resumen: ResumenCorrida): void {
    this.logger.log(this.construirTexto(ahora, resumen));
  }

  private construirTexto(ahora: Date, resumen: ResumenCorrida): string {
    const lineas: string[] = [`📰 Portadas del ${fechaLarga(ahora)}`];

    if (resumen.enviadas > 0) {
      lineas.push(`✅ Enviadas: ${resumen.enviadas}`);
    }
    if (resumen.saltadas.length > 0) {
      const detalle = resumen.saltadas.map((s) => `${s.nombre}: ${s.motivo}`).join('; ');
      lineas.push(`⏭️ Saltadas: ${resumen.saltadas.length} (${detalle})`);
    }
    if (resumen.yaEnviadas.length > 0) {
      lineas.push(`🔁 Ya enviadas: ${resumen.yaEnviadas.length} (${resumen.yaEnviadas.join('; ')})`);
    }
    if (resumen.errores.length > 0) {
      const detalle = resumen.errores.map((e) => `${e.nombre}: ${e.motivo}`).join('; ');
      lineas.push(`❌ Errores: ${resumen.errores.length} (${detalle})`);
    }

    return lineas.join('\n');
  }
}
