import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Model, Types } from 'mongoose';
import { TableroService, TableroDia } from './tablero.service';
import { AjustadorIaService } from './ajustador-ia.service';
import { TemplateRegistry, TemplateMeta } from './template-registry';
import { IndicadoresService, IndicadoresValores } from './indicadores.service';
import { estadoDeClima } from './indicadores-fuentes';
import { JsreportClient, JsreportClientError } from './jsreport-client';
import { EvolutionClient, EvolutionClientError } from '../whatsapp/evolution-client';
import { construirHtml, ContextoPortada, NotaParaRender, TextosNota } from './html-builder';
import { fechaDeHoy } from './fecha.util';
import { EdicionService } from './edicion.service';
import { MINIMO_NOTAS_PORTADA } from './candidatos';
import { aplicarEdiciones, filtrarCamposValidos, TextoEditadoPlano } from './textos-editados';
import { NotaPrensa, NotaPrensaDocument } from '../notas-prensa/nota-prensa.schema';
import { Pagina, PaginaDocument } from '../paginas/pagina.schema';
import { Portada, PortadaDocument } from './portada.schema';
import { PortadaConfig, PortadaConfigDocument } from './portada-config.schema';
import { PortadaBorrador, PortadaBorradorDocument } from './portada-borrador.schema';

export interface ResultadoEnvio {
  estado: 'enviada' | 'generada' | 'saltada' | 'error';
  // Solo lo devuelve generar(), para encadenar el despacho.
  portadaId?: string;
  motivo?: string;
  portada_id?: string;
  numero_edicion?: number;
  nombre_pagina?: string;
}

// Notas que armarContexto() efectivamente incluyó en el HTML compilado —
// puede ser un subconjunto de tablero.slots (ver el `continue` por nota
// borrada en armarContexto). Es lo único que debe terminar en
// Portada.notas: el doc de Mongo no puede decir que una nota salió si el
// PDF/JPG no la tuvo.
interface NotaIncluida {
  nota_prensa_id: Types.ObjectId;
  posicion: number;
  origen: string;
}

interface HtmlArmado {
  html: string;
  notasIncluidas: NotaIncluida[];
  // Huella de los indicadores que quedaron impresos en ESTE html. Se guarda en
  // la portada para que el cron de la mañana sepa si el JPG de anoche salió con
  // el dólar de ayer. Ver `huellaDeIndicadores`.
  indicadoresHuella: string;
}

const OUTPUT_DIR_DEFAULT = './portadas-output';
const MENSAJE_RENDER_GENERICO = 'No se pudo generar la portada por un error interno.';
const MENSAJE_WHATSAPP_GENERICO = 'No se pudo enviar la portada por WhatsApp por un error interno.';

@Injectable()
export class EnvioService {
  private readonly logger = new Logger(EnvioService.name);

  constructor(
    private readonly tableroService: TableroService,
    private readonly edicionService: EdicionService,
    private readonly ajustadorIa: AjustadorIaService,
    private readonly templateRegistry: TemplateRegistry,
    private readonly indicadoresService: IndicadoresService,
    private readonly jsreportClient: JsreportClient,
    private readonly evolutionClient: EvolutionClient,
    private readonly configService: ConfigService,
    @InjectModel(NotaPrensa.name) private readonly notaModel: Model<NotaPrensaDocument>,
    @InjectModel(Pagina.name) private readonly paginaModel: Model<PaginaDocument>,
    @InjectModel(Portada.name) private readonly portadaModel: Model<PortadaDocument>,
    @InjectModel(PortadaConfig.name) private readonly configModel: Model<PortadaConfigDocument>,
    @InjectModel(PortadaBorrador.name) private readonly borradorModel: Model<PortadaBorradorDocument>,
  ) {}

  async preview(paginaId: string): Promise<Buffer> {
    const tablero = await this.tableroService.obtenerTablero(paginaId);
    if (!tablero.suficientes) {
      throw new ConflictException('No hay notas suficientes para armar la portada (mínimo 3)');
    }
    const { html } = await this.armarHtml(tablero, { conIa: false });
    return this.jsreportClient.renderJpg(html);
  }

  // Genera la portada y la manda, todo seguido. Es el camino del envío manual
  // y el respaldo del cron de la mañana cuando no hay nada pre-generado.
  async enviar(
    paginaId: string,
    opts: {
      disparo: 'manual' | 'cron';
      forzar?: boolean;
      fechaObjetivo?: string;
      fechaBorrador?: string;
    },
  ): Promise<ResultadoEnvio> {
    const generada = await this.generar(paginaId, opts);
    if (generada.estado !== 'generada') return generada;
    return this.despachar(generada.portadaId as string);
  }

  // Deja la portada armada y guardada en disco, SIN mandarla. Se usa la noche
  // anterior (cron de las 20:30): a las 06:00 solo queda leer el JPG y
  // mandarlo, así el envío no depende de que OpenAI y jsreport respondan justo
  // a esa hora, ni tarda los ~25 minutos que toma armar las 20.
  //
  // `fechaObjetivo` es el día en que la portada se LEE, no el día en que se
  // arma: la edición generada esta noche sale mañana y va fechada mañana, que
  // es lo que se imprime en la cabecera.
  //
  // `fechaBorrador` es de qué edición sale la curación. Por default, la que el
  // usuario está curando ahora (EdicionService) — que es lo que corresponde
  // para un envío manual: sale lo que está viendo en el tablero. Los caminos
  // automáticos la pasan explícita (la edición que están armando) y así no
  // dependen de en qué minuto del día caiga la corrida.
  async generar(
    paginaId: string,
    opts: {
      disparo: 'manual' | 'cron';
      forzar?: boolean;
      fechaObjetivo?: string;
      fechaBorrador?: string;
    },
  ): Promise<ResultadoEnvio> {
    const fechaBorrador =
      opts.fechaBorrador ?? (await this.edicionService.enPreparacion(paginaId));
    const tablero = await this.tableroService.obtenerTablero(paginaId, { fechaBorrador });
    const fechaObjetivo = opts.fechaObjetivo ?? fechaDeHoy();
    const esParaHoy = fechaObjetivo === fechaDeHoy();

    if (esParaHoy && tablero.enviada_hoy && !opts.forzar) {
      throw new ConflictException(
        'La edición de hoy ya fue enviada — usá forzar=true para una segunda edición',
      );
    }

    if (!tablero.suficientes) {
      const ocupados = tablero.slots.filter((s) => s.candidato).length;
      return {
        estado: 'saltada',
        motivo: `Solo ${ocupados} notas (mínimo ${MINIMO_NOTAS_PORTADA})`,
        nombre_pagina: tablero.nombre_pagina,
      };
    }

    const numeroEdicion = tablero.numero_edicion_siguiente;
    const fecha = fechaObjetivo;
    const portada = await this.crearOReusarPortada(paginaId, fecha, numeroEdicion, opts.disparo);

    let pdfBuffer: Buffer;
    let jpgBuffer: Buffer;
    try {
      const { html, notasIncluidas, indicadoresHuella } = await this.armarHtml(tablero, {
        conIa: true,
        fecha: fechaObjetivo,
      });
      [pdfBuffer, jpgBuffer] = await Promise.all([
        this.jsreportClient.renderPdf(html),
        this.jsreportClient.renderJpg(html),
      ]);

      const baseName = `${fecha}-${tablero.template_slug}-ed${numeroEdicion}`;
      const outputDir = this.configService.get<string>('PORTADAS_OUTPUT_DIR') ?? OUTPUT_DIR_DEFAULT;
      fs.mkdirSync(outputDir, { recursive: true });
      const pdfPath = path.join(outputDir, `${baseName}.pdf`);
      const jpgPath = path.join(outputDir, `${baseName}.jpg`);
      fs.writeFileSync(pdfPath, pdfBuffer);
      fs.writeFileSync(jpgPath, jpgBuffer);
      // `notas` se escribe recién acá (no en el create() de arriba) porque
      // recién acá se sabe qué incluyó realmente el contexto — hasta que la
      // escritura a disco no cierra OK, el doc no puede afirmar qué nota
      // salió (ver armarContexto: un slot con nota borrada se omite).
      await this.portadaModel
        .updateOne(
          { _id: portada._id },
          {
            $set: {
              pdf_path: pdfPath,
              jpg_path: jpgPath,
              notas: notasIncluidas,
              indicadores_huella: indicadoresHuella,
            },
          },
        )
        .exec();
    } catch (error) {
      const motivo = this.mensajeDeError(error, MENSAJE_RENDER_GENERICO);
      await this.marcarError(portada._id as Types.ObjectId, motivo);
      return { estado: 'error', motivo, nombre_pagina: tablero.nombre_pagina };
    }

    // El número de edición se consume al GENERAR, no al enviar: si no, dos
    // generaciones seguidas (la nocturna y un forzar= manual) armarían dos
    // portadas con el mismo número.
    await this.configModel
      .updateOne({ pagina_id: new Types.ObjectId(paginaId) }, { $inc: { numero_edicion_actual: 1 } })
      .exec();
    // El borrador NO se borra: es el registro de lo que el usuario bloqueó ese
    // día, y hay dos cosas que lo necesitan vivo después de generar — el
    // rearmado (que reconstruye esta misma edición con los cambios) y un
    // segundo armado el mismo día. Borrarlo hacía que un envío forzado a
    // mediodía se llevara puestos todos los bloqueos para la corrida de las
    // 21:00. El del día siguiente es otro documento, así que no se pisan.

    return {
      estado: 'generada',
      numero_edicion: numeroEdicion,
      portada_id: String(portada._id),
      portadaId: String(portada._id),
      nombre_pagina: tablero.nombre_pagina,
    };
  }

  // Vuelve a armar una edición YA generada que todavía no salió, conservando
  // su fecha y su número (no consume uno nuevo). Es lo que hace que el tablero
  // se pueda tocar después de la corrida de las 21:00: se edita, se rearma, y
  // a las 06:00 sale la versión corregida.
  //
  // La curación se lee del borrador de ESTA edición (`portada.fecha`), sin
  // importar la hora a la que corra el rearmado. Antes el borrador se
  // indexaba por día de curación y acá había que deducirlo (`diaAnterior`,
  // con una excepción para la edición fechada hoy); esa deducción fallaba
  // justo en la madrugada, cuando la edición pendiente ya está fechada "hoy"
  // — el rearmado leía el borrador vacío del día nuevo y habría rearmado la
  // portada perdiendo todo lo bloqueado.
  async rearmar(portadaId: string): Promise<ResultadoEnvio> {
    const portada = await this.portadaModel.findById(portadaId).exec();
    if (!portada) throw new NotFoundException('No existe esa portada');
    const pagina = await this.paginaModel.findById(portada.pagina_id).exec();
    const nombrePagina = pagina?.nombre ?? 'Portada';

    if (portada.estado === 'enviada') {
      return { estado: 'saltada', motivo: 'La edición ya salió', nombre_pagina: nombrePagina };
    }
    const tablero = await this.tableroService.obtenerTablero(String(portada.pagina_id), {
      fechaBorrador: portada.fecha,
    });
    if (!tablero.suficientes) {
      return {
        estado: 'saltada',
        motivo: `Solo ${tablero.slots.filter((s) => s.candidato).length} notas (mínimo ${MINIMO_NOTAS_PORTADA})`,
        nombre_pagina: nombrePagina,
      };
    }

    try {
      const { html, notasIncluidas, indicadoresHuella } = await this.armarHtml(tablero, {
        conIa: true,
        fecha: portada.fecha,
      });
      const [pdfBuffer, jpgBuffer] = await Promise.all([
        this.jsreportClient.renderPdf(html),
        this.jsreportClient.renderJpg(html),
      ]);

      // Mismos paths que la generación original (mismo `fecha`, mismo número):
      // se pisa el archivo viejo en vez de dejar dos ediciones en disco.
      const baseName = `${portada.fecha}-${tablero.template_slug}-ed${portada.numero_edicion}`;
      const outputDir = this.configService.get<string>('PORTADAS_OUTPUT_DIR') ?? OUTPUT_DIR_DEFAULT;
      fs.mkdirSync(outputDir, { recursive: true });
      const pdfPath = path.join(outputDir, `${baseName}.pdf`);
      const jpgPath = path.join(outputDir, `${baseName}.jpg`);
      fs.writeFileSync(pdfPath, pdfBuffer);
      fs.writeFileSync(jpgPath, jpgBuffer);

      await this.portadaModel
        .updateOne(
          { _id: portada._id },
          {
            $set: {
              pdf_path: pdfPath,
              jpg_path: jpgPath,
              notas: notasIncluidas,
              indicadores_huella: indicadoresHuella,
              estado: 'generada',
              requiere_rearmado: false,
            },
            $unset: { error_message: '' },
          },
        )
        .exec();

      return {
        estado: 'generada',
        numero_edicion: portada.numero_edicion,
        portada_id: String(portada._id),
        portadaId: String(portada._id),
        nombre_pagina: nombrePagina,
      };
    } catch (error) {
      // A diferencia de generar(), acá NO se marca la portada en 'error': ya
      // hay una edición válida en disco. Si el rearmado falla, sale la versión
      // vieja (sin la corrección) en vez de no salir nada.
      const motivo = this.mensajeDeError(error, MENSAJE_RENDER_GENERICO);
      this.logger.error(`Falló el rearmado de la portada ${portadaId}: ${motivo}`);
      return { estado: 'error', motivo, nombre_pagina: nombrePagina };
    }
  }

  // Manda al grupo una portada YA generada: lee el JPG de disco y lo publica.
  // No vuelve a armar nada, así que a las 06:00 son segundos por medio en vez
  // de ~70 segundos.
  async despachar(portadaId: string): Promise<ResultadoEnvio> {
    const portada = await this.portadaModel.findById(portadaId).exec();
    if (!portada) throw new NotFoundException('No existe esa portada');

    const pagina = await this.paginaModel.findById(portada.pagina_id).exec();
    const nombrePagina = pagina?.nombre ?? 'Portada';

    if (!portada.jpg_path || !fs.existsSync(portada.jpg_path)) {
      // El archivo se borró o la NAS no está montada: se marca error para que
      // el cron pueda regenerarla en el momento en vez de quedarse mudo.
      const motivo = 'La imagen de la portada no está en disco';
      await this.marcarError(portada._id as Types.ObjectId, motivo);
      return { estado: 'error', motivo, nombre_pagina: nombrePagina };
    }

    const numeroWhatsapp = this.configService.get<string>('PORTADAS_WHATSAPP_DESTINO') ?? '';
    try {
      // Solo la imagen (decisión de producto, 2026-08-04): la portada se mira
      // en el chat, y el PDF adjunto obligaba a descargarlo para ver lo mismo.
      // Se SIGUE generando y guardando: el historial lo ofrece para descargar
      // (`GET /portadas/:paginaId/historial/:portadaId/archivo?formato=pdf`).
      //
      // Y SIN caption (2026-08-30, pedido del equipo de difusión): llevaba
      // `📰 *Medio* — fecha — Edición Nº`, dato que ya se lee en el masthead
      // de la propia portada. Una imagen con descripción es una burbuja
      // aparte en el chat; sin descripción, y mandadas uno atrás de otro
      // (ver PortadasCronService), las 22 llegan como un bloque que se
      // selecciona y se reenvía junto, que era el problema real: reenviar
      // 22 mensajes de a uno.
      await this.evolutionClient.enviarImagen(
        numeroWhatsapp,
        fs.readFileSync(portada.jpg_path),
        `${path.basename(portada.jpg_path)}`,
      );
    } catch (error) {
      const motivo = this.mensajeDeError(error, MENSAJE_WHATSAPP_GENERICO);
      await this.marcarError(portada._id as Types.ObjectId, motivo);
      return { estado: 'error', motivo, nombre_pagina: nombrePagina };
    }

    // $unset de error_message: si este envío es un retry que reusó un doc
    // en 'error' (ver crearOReusarPortada), no queda un mensaje de error
    // viejo colgado en un doc que terminó 'enviada' con éxito.
    await this.portadaModel
      .updateOne({ _id: portada._id }, { $set: { estado: 'enviada' }, $unset: { error_message: '' } })
      .exec();

    return {
      estado: 'enviada',
      numero_edicion: portada.numero_edicion,
      portada_id: String(portada._id),
      nombre_pagina: nombrePagina,
    };
  }

  // Portadas ya armadas para una fecha y todavía sin mandar.
  async pendientesDeEnvio(fecha: string): Promise<PortadaDocument[]> {
    return this.portadaModel.find({ fecha, estado: 'generada' }).exec();
  }

  // El índice único (pagina_id, fecha, numero_edicion) de portada.schema.ts
  // choca (code 11000) en DOS escenarios bien distintos, que hay que
  // distinguir para no romper el retry legítimo:
  //   1. Doble envío CONCURRENTE real (dos enviar() a la vez pasaron
  //      enviadaHoy() por la misma race de lectura) — el otro ya está
  //      'generada' (render en curso) o ya llegó a 'enviada'. Hay que
  //      bloquear con un mensaje honesto por estado.
  //   2. Retry SECUENCIAL tras un fallo — el intento anterior quedó en
  //      'error' (mismo numero_edicion, porque numero_edicion_actual nunca
  //      se incrementó) y este intento nuevo recalcula el mismo
  //      numero_edicion_siguiente. Bloquear esto sería un bug: el usuario
  //      nunca podría reintentar un envío que falló por, por ejemplo, un
  //      jsreport caído transitorio, sin esperar al día siguiente.
  // Fix: en 'error', reusar el doc existente (resetear a 'generada', mismo
  // criterio que publicaciones.service.ts reusa el Destino en 'error' en
  // vez de crear uno nuevo) en vez de bloquear.
  private async crearOReusarPortada(
    paginaId: string,
    fecha: string,
    numeroEdicion: number,
    disparo: 'manual' | 'cron',
  ): Promise<PortadaDocument> {
    try {
      return await this.portadaModel.create({
        pagina_id: new Types.ObjectId(paginaId),
        fecha,
        numero_edicion: numeroEdicion,
        estado: 'generada',
        disparo,
      });
    } catch (error) {
      if (!this.esErrorDeDuplicado(error)) {
        throw error;
      }

      const existente = await this.portadaModel
        .findOne({ pagina_id: new Types.ObjectId(paginaId), fecha, numero_edicion: numeroEdicion })
        .exec();

      if (existente?.estado === 'error') {
        // findOneAndUpdate ATÓMICO con estado: 'error' en el filtro (no
        // solo _id) — sin esto, dos enviar() concurrentes sobre el mismo
        // doc 'error' (ej. cron + reintento manual a la vez) pasan AMBOS
        // el findOne de arriba viéndolo en 'error', y un updateOne por
        // _id nunca choca entre sí: los dos resetean y los dos completan
        // el pipeline completo — doble envío real por WhatsApp + doble
        // $inc, sin ninguna red de seguridad (peor que el riesgo aceptado
        // de Destino, que al menos tiene el índice único como última
        // línea). Con el filtro { _id, estado: 'error' }, solo el primer
        // findOneAndUpdate encuentra el doc todavía en 'error' y gana la
        // carrera — el segundo ya no lo encuentra (alguien ya lo movió a
        // 'generada') y recibe null.
        const reseteado = await this.portadaModel
          .findOneAndUpdate(
            { _id: existente._id, estado: 'error' },
            {
              $set: { estado: 'generada', disparo },
              $unset: { error_message: '', pdf_path: '', jpg_path: '' },
            },
            { new: true },
          )
          .exec();

        if (reseteado) {
          return reseteado;
        }

        // Perdimos la carrera: otro enviar() concurrente reseteó este
        // mismo doc 'error' entre nuestro findOne y este
        // findOneAndUpdate. Cae al mismo mensaje que la rama 'generada'
        // de abajo — es exactamente la verdad para el perdedor: AHORA
        // MISMO hay un envío de esta edición en curso (el que ganó).
        throw new ConflictException(
          'Hay un envío de esta edición en curso — esperá a que termine antes de reintentar',
        );
      }

      if (existente?.estado === 'generada') {
        throw new ConflictException(
          'Hay un envío de esta edición en curso — esperá a que termine antes de reintentar',
        );
      }

      // 'enviada' (el caso real de doble envío concurrente que sí debe
      // bloquearse) o, en el caso raro de no encontrar el doc (no debería
      // pasar: el 11000 implica que existe), mismo mensaje por defecto.
      throw new ConflictException(
        'La edición de hoy ya fue enviada — usá forzar=true para una segunda edición',
      );
    }
  }

  // El historial expone `pdf_path`/`jpg_path`, que son rutas de disco del
  // server: el navegador no puede pedirlas. Esto resuelve el archivo de una
  // edición para servirlo por HTTP, anclado al directorio de salida — una ruta
  // guardada fuera de ahí (o un `..`) no puede leerse.
  async archivoDeEdicion(
    paginaId: string,
    portadaId: string,
    formato: 'jpg' | 'pdf',
  ): Promise<{ ruta: string; nombre: string }> {
    if (!Types.ObjectId.isValid(portadaId)) {
      throw new NotFoundException('No existe esa edición');
    }
    const portada = await this.portadaModel
      .findOne({ _id: new Types.ObjectId(portadaId), pagina_id: new Types.ObjectId(paginaId) })
      .exec();
    if (!portada) throw new NotFoundException('No existe esa edición');

    const guardada = formato === 'pdf' ? portada.pdf_path : portada.jpg_path;
    if (!guardada) {
      throw new NotFoundException(`La edición no tiene archivo ${formato}`);
    }

    const raiz = path.resolve(
      this.configService.get<string>('PORTADAS_OUTPUT_DIR') ?? OUTPUT_DIR_DEFAULT,
    );
    const absoluta = path.resolve(guardada);
    if (!absoluta.startsWith(`${raiz}${path.sep}`) || !fs.existsSync(absoluta)) {
      throw new NotFoundException(`La edición no tiene archivo ${formato}`);
    }
    return { ruta: absoluta, nombre: path.basename(absoluta) };
  }

  async historial(paginaId: string): Promise<PortadaDocument[]> {
    return this.portadaModel
      .find({ pagina_id: new Types.ObjectId(paginaId) })
      .sort({ createdAt: -1 })
      .limit(30)
      .exec();
  }

  // Compartido por preview() y enviar(): resuelve el template, reescribe cada
  // slot ocupado con el ajustador IA, arma el ContextoPortada y compila el
  // hbs. Cualquier falla acá (nota borrada, ajustador IA caído, template
  // roto) queda bajo el mismo try/catch de "falla el render" en enviar() —
  // preview() la deja propagarse tal cual (sin catch propio, a propósito:
  // acá no hay ningún doc `portadas` que marcar como error).
  // `conIa: false` (preview) arma exactamente la misma portada pero sin gastar
  // una llamada a OpenAI por slot — ver AjustadorIaService.ajustarSinIa.
  private async armarHtml(
    tablero: TableroDia,
    opciones: { conIa: boolean; fecha?: string } = { conIa: true },
  ): Promise<HtmlArmado> {
    const template = this.templateRegistry.resolver(tablero.template_slug);
    const { ctx, notasIncluidas } = await this.armarContexto(tablero, template.meta, opciones);
    return {
      html: construirHtml(ctx, template),
      notasIncluidas,
      indicadoresHuella: this.huellaDe(ctx.indicadores),
    };
  }

  private async armarContexto(
    tablero: TableroDia,
    meta: TemplateMeta,
    opciones: { conIa: boolean; fecha?: string } = { conIa: true },
  ): Promise<{ ctx: ContextoPortada; notasIncluidas: NotaIncluida[] }> {
    const pagina = await this.paginaModel.findById(tablero.pagina_id).exec();

    // Ediciones manuales de ESTA edición, una sola consulta por portada (no
    // por slot). `TableroDia.fecha` ES la fecha de la edición (tablero.service
    // la setea desde `fechaBorrador`), así que sirve de clave directa del
    // borrador sin depender del reloj.
    const borrador = await this.borradorModel
      .findOne({ pagina_id: new Types.ObjectId(tablero.pagina_id), fecha: tablero.fecha })
      .exec();
    const edicionesPorNota = new Map<string, TextoEditadoPlano>(
      (borrador?.textos_editados ?? []).map((t) => [
        String(t.nota_prensa_id),
        {
          posicion: t.posicion,
          notaPrensaId: String(t.nota_prensa_id),
          campos: t.campos,
        },
      ]),
    );

    const notas: NotaParaRender[] = [];
    // Mirror 1:1 de `notas` — mismo criterio de inclusión (se llena en el
    // mismo punto del loop, tras pasar el `continue` de nota fantasma), para
    // que Portada.notas en Mongo describa exactamente lo que el HTML
    // realmente incluyó, no lo que el tablero proponía antes de armar el
    // contexto.
    const notasIncluidas: NotaIncluida[] = [];
    for (const slot of tablero.slots) {
      if (!slot.candidato) continue;
      const slotTemplate = meta.slots.find((s) => s.posicion === slot.posicion);
      if (!slotTemplate) continue;
      const nota = await this.notaModel.findById(slot.candidato.notaPrensaId).exec();
      if (!nota) {
        // Nota fijada/candidata que se borró entre el armado del tablero y
        // el envío — se omite en vez de tumbar la portada entera por una
        // sola nota fantasma; un caso real pero raro (ventana de carrera).
        this.logger.warn(
          `Nota ${slot.candidato.notaPrensaId} del slot ${slot.posicion} ya no existe, se omite`,
        );
        continue;
      }
      const paraAjustar = {
        id: String(nota._id),
        titulo: nota.titulo,
        cuerpo: nota.cuerpo,
        extracto: nota.extracto,
        // Respaldo de los rótulos cortos (chip/cintillo/kicker/etiqueta): es
        // un dato obligatorio de la nota, así que nunca falta. Ver
        // `fallbackCampo` — sin esto, un rótulo de 11 caracteres se llenaba
        // con las primeras palabras del cuerpo y salía impreso "El 10 de".
        categoria: nota.categoria_slug,
      };
      // Task 23 (Capa 2): identidad editorial del medio — undefined en
      // templates sin editor_ia, mismo prompt que antes de esta task.
      const textosIa = opciones.conIa
        ? await this.ajustadorIa.ajustar(paraAjustar, tablero.template_slug, slotTemplate, meta.editor_ia)
        : await this.ajustadorIa.ajustarSinIa(
            paraAjustar,
            tablero.template_slug,
            slotTemplate,
            meta.editor_ia,
          );
      // El override va DESPUÉS del ajustador y no se cachea: es el único punto
      // donde nace el texto de una portada, así que acá gana contra el
      // rearmado, la regeneración y el preview por igual.
      //
      // FIX (review final, Critical): `reconciliarPorNota` mueve la edición
      // con su nota, pero conserva `campos` tal cual — y el PRESUPUESTO es
      // del SLOT, no de la nota. Si la nota terminó en un espacio con un
      // presupuesto más chico que el que tenía cuando se validó la edición
      // (un intercambio manual, o el reordenamiento automático del armado
      // nocturno, que ni pasa por `aplicarAccion`), mergear el override tal
      // cual lo manda a imprimirse cortado por el `overflow:hidden` del HTML
      // — exactamente lo que esta rama existe para evitar. Se revalida acá,
      // contra el slot que la nota ocupa AHORA (`slotTemplate`), y se
      // descartan SOLO las claves que ya no entran — no la entrada entera —
      // para no tirar el resto de una edición que sigue siendo válida.
      // `validarCampos` de paso limpia las claves fantasma (un campo editado
      // que ni existe en este slot, ej. un `chip` en un slot sin `chip`).
      const edicionDeLaNota = edicionesPorNota.get(String(nota._id));
      const edicionVigente = edicionDeLaNota
        ? { ...edicionDeLaNota, campos: filtrarCamposValidos(edicionDeLaNota.campos, slotTemplate) }
        : undefined;
      const textos = aplicarEdiciones(textosIa, edicionVigente) as TextosNota;
      notas.push({
        posicion: slot.posicion,
        textos,
        imagenPath: slot.candidato.imagenPath,
        // CandidatoPortada (candidatos.ts) no tiene campo `categoria` propio
        // — se usa la categoría real de la NotaPrensa ya cargada acá
        // (categoria_slug), en vez de dejarlo siempre undefined.
        categoria: nota.categoria_slug,
      });
      notasIncluidas.push({
        nota_prensa_id: new Types.ObjectId(slot.candidato.notaPrensaId),
        posicion: slot.posicion,
        origen: slot.origen,
      });
    }

    const indicadoresValores = await this.indicadoresService.obtener();

    const ctx: ContextoPortada = {
      nombre_pagina: tablero.nombre_pagina,
      url: this.sinProtocolo(pagina?.wordpress_url),
      whatsapp: this.whatsappDelTemplate(meta),
      // La fecha impresa es la del día en que se LEE la portada, que puede no
      // ser el día en que se arma (se genera la noche anterior). Mediodía a
      // propósito: evita que un desfase de zona horaria la corra un día.
      fecha: opciones.fecha ? new Date(`${opciones.fecha}T12:00:00-04:00`) : new Date(),
      region: pagina?.region,
      redes: tablero.redes ?? '',
      indicadores: this.indicadoresParaPortada(indicadoresValores, pagina?.region),
      notas,
      logoDataUris: this.cargarLogoDataUris(tablero.template_slug),
    };

    return { ctx, notasIncluidas };
  }

  // El número impreso en la portada (si el template lo usa) es de contacto
  // de LA PÁGINA, no PORTADAS_WHATSAPP_DESTINO (ese es el destino del envío
  // del sistema, un concepto totalmente distinto) — hoy ningún template
  // migrado imprime WhatsApp (los 4 declaran "sin_whatsapp_impreso" en
  // reglas_globales), así que esto queda como '' salvo que un template
  // futuro declare `reglas_globales.whatsapp`.
  private whatsappDelTemplate(meta: TemplateMeta): string {
    const valor = meta.reglas_globales?.whatsapp;
    return typeof valor === 'string' ? valor : '';
  }

  private sinProtocolo(url: string | undefined): string {
    return (url ?? '').replace(/^https?:\/\//, '');
  }

  // "6 ago" — cuándo se leyó el indicador. El documento editorial pide el dólar
  // "siempre con fuente y actualización"; sin fecha (singleton todavía sin
  // escribir) devuelve '' y el template no pinta el paréntesis vacío.
  // El bloque de servicio de la portada (franja del dólar/UFV/clima), armado
  // desde el singleton de indicadores para la región de esta página. Extraído
  // para que la huella de abajo se calcule sobre EXACTAMENTE lo que se imprime
  // y no sobre una copia que se puede desincronizar.
  private indicadoresParaPortada(
    valores: IndicadoresValores,
    region: string | undefined,
  ): ContextoPortada['indicadores'] {
    return {
      dolar: valores.dolar_oficial,
      ufv: valores.ufv,
      clima: this.indicadoresService.climaPara(region, valores),
      dolar_fuente: valores.dolar_fuente,
      dolar_actualizado: this.diaCorto(valores.dolar_actualizado ?? valores.updatedAt),
      dolar_paralelo: valores.dolar_paralelo,
      mostrar_ufv: valores.mostrar_ufv,
      clima_semana: this.indicadoresService
        .climaSemanalPara(region, valores)
        .map((dia) => ({ ...dia, estado: estadoDeClima(dia.codigo) })),
      coyuntura: valores.datos_coyuntura,
    };
  }

  // Identifica los indicadores que salieron impresos en una portada. Se guarda
  // en el documento al armar y el cron de las 06:00 la compara contra la
  // vigente: si cambió, la edición de anoche quedó con el dólar de ayer y hay
  // que rearmarla antes de mandarla.
  //
  // Se calcula sobre el bloque ya armado (no sobre el singleton crudo) porque
  // el clima es POR REGIÓN: dos medios distintos imprimen datos distintos del
  // mismo documento, y comparar el documento entero haría rearmar a los 20 por
  // un cambio que solo afecta a uno.
  async huellaDeIndicadores(region: string | undefined): Promise<string> {
    const valores = await this.indicadoresService.obtener();
    return this.huellaDe(this.indicadoresParaPortada(valores, region));
  }

  private huellaDe(indicadores: ContextoPortada['indicadores']): string {
    return createHash('md5').update(JSON.stringify(indicadores)).digest('hex');
  }

  private diaCorto(fecha: Date | null | undefined): string {
    if (!fecha) return '';
    return new Intl.DateTimeFormat('es-BO', {
      day: 'numeric',
      month: 'short',
      timeZone: 'America/La_Paz',
    })
      .format(fecha)
      .replace('.', '');
  }

  // Resuelve logo/logo_blanco por nombre de archivo real del template (cada
  // medio nombra su logo distinto) en vez de asumir un nombre fijo — el que
  // contiene "blanco"/"blanca" es logo_blanco, el resto (el primero) es logo.
  // SVG o PNG (Voces de Moxos trae su logo horizontal en PNG del kit de
  // marca, no hay versión vectorial).
  private cargarLogoDataUris(slug: string): Record<string, string> {
    const MIME_LOGO: Record<string, string> = {
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
    };
    const archivos = this.templateRegistry.listarAssets(slug);
    const resultado: Record<string, string> = {};
    let logoAsignado = false;
    for (const archivo of archivos) {
      const mime = MIME_LOGO[path.extname(archivo).toLowerCase()];
      if (!mime) continue;
      const ruta = this.templateRegistry.assetPath(slug, archivo);
      const dataUri = `data:${mime};base64,${fs.readFileSync(ruta).toString('base64')}`;
      if (/blanco|blanca/i.test(archivo)) {
        resultado.logo_blanco = dataUri;
      } else if (!logoAsignado) {
        resultado.logo = dataUri;
        logoAsignado = true;
      }
    }
    return resultado;
  }

  private async marcarError(portadaId: Types.ObjectId, motivo: string): Promise<void> {
    await this.portadaModel
      .updateOne({ _id: portadaId }, { $set: { estado: 'error', error_message: motivo } })
      .exec();
  }

  // El error crudo (ECONNREFUSED, mensajes de axios, stack traces) nunca
  // llega a Portada.error_message ni a la respuesta HTTP — siempre se
  // loguea completo acá (para diagnóstico real en prod) y se devuelve un
  // mensaje genérico, salvo que sea un error de cliente ya clasificado con
  // un statusCode 4xx (contenido accionable por quien reintenta — ej. un
  // 400 real de jsreport/Evolution), mismo criterio que
  // queue/render-client.ts + queue/render.processor.ts sanitizan los 500 de
  // render-service.
  private mensajeDeError(error: unknown, fallback: string): string {
    const mensajeCrudo = error instanceof Error ? error.message : String(error);
    this.logger.error(`${fallback} — error crudo: ${mensajeCrudo}`, error instanceof Error ? error.stack : undefined);

    const esErrorClienteAccionable =
      (error instanceof JsreportClientError || error instanceof EvolutionClientError) &&
      error.statusCode < 500;

    return esErrorClienteAccionable ? (error as Error).message : fallback;
  }

  // Mongo tira code 11000 (índice único violado) cuando dos enviar()
  // concurrentes chocan contra (pagina_id, fecha, numero_edicion). No
  // depender de `instanceof MongoServerError` (no está importado el driver
  // acá) — el shape `{ code: 11000 }` es estable entre versiones del driver.
  private esErrorDeDuplicado(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      (error as { code?: unknown }).code === 11000
    );
  }
}
