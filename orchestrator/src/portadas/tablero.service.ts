import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'crypto';
import { Model, Types } from 'mongoose';
import { PortadaConfig, PortadaConfigDocument } from './portada-config.schema';
import { PortadaBorrador, PortadaBorradorDocument, OrigenFijado } from './portada-borrador.schema';
import { Portada, PortadaDocument } from './portada.schema';
import { Pagina, PaginaDocument } from '../paginas/pagina.schema';
import { NotaPrensa, NotaPrensaDocument } from '../notas-prensa/nota-prensa.schema';
import { CandidatosService } from './candidatos.service';
import { TemplateRegistry, TemplateMeta } from './template-registry';
import { AsignadorIaService } from './asignador-ia.service';
import { EdicionService } from './edicion.service';
import { fechaDeHoy } from './fecha.util';
import { AccionSlotDto } from './dto/accion-slot.dto';
import { reconciliarPorNota, TextoEditadoPlano } from './textos-editados';
import {
  armarSlots,
  colocarFijadosYFlags,
  AsignacionIa,
  CandidatoPortada,
  FlagPortada,
  MINIMO_NOTAS_PORTADA,
  SlotFijadoInput,
  SlotPortada,
} from './candidatos';

// Minúsculas y sin tildes: "Cochabamba" matchea "cochabamba" y "Potosí"
// matchea "potosi", que es como se escribe en un buscador apurado.
function normalizarBusqueda(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export interface ResumenMedio {
  pagina_id: string;
  nombre_pagina: string;
  template_slug: string;
  enviada_hoy: boolean;
  suficientes: boolean;
}

export interface TableroDia {
  pagina_id: string;
  nombre_pagina: string;
  // Arrobas del medio, para que la portada las imprima (lo pide el documento
  // editorial). Vive en PortadaConfig, no en Pagina — ver el comentario del
  // campo en portada-config.schema.ts.
  redes: string;
  fecha: string;
  numero_edicion_siguiente: number;
  template_slug: string;
  total_slots: number;
  suficientes: boolean;
  // Informativo: ya salió la edición de HOY (cartel "la edición de hoy ya
  // salió" + botón de forzar reenvío). NO implica que el tablero esté
  // cerrado — lo que se cura entonces es la edición siguiente.
  enviada_hoy: boolean;
  // Siempre `false` desde que el borrador se indexa por edición y no por día
  // (edicion.service.ts): el tablero cura, por definición, una edición que
  // todavía no salió — apenas sale, `fecha` pasa a la siguiente y el tablero
  // arranca limpio. Se conserva en la respuesta para no romper el contrato
  // del front, que lo usa para deshabilitar las acciones.
  bloqueado: boolean;
  slots: SlotPortada[];
}

interface PoolActual {
  pagina: PaginaDocument;
  config: PortadaConfigDocument;
  totalSlots: number;
  slotsConFoto: number[];
  templateMeta: TemplateMeta;
  candidatos: CandidatoPortada[];
  flags: FlagPortada[];
  // El borrador ya lo carga poolActual() (necesita las notas bloqueadas para
  // el pool) — se expone acá para que aplicarAccion lo reuse en vez de pedir
  // un findOne nuevo solo para leer textos_editados.
  borrador: PortadaBorradorDocument | null;
}

@Injectable()
export class TableroService {
  constructor(
    @InjectModel(PortadaConfig.name) private readonly configModel: Model<PortadaConfigDocument>,
    @InjectModel(PortadaBorrador.name) private readonly borradorModel: Model<PortadaBorradorDocument>,
    @InjectModel(Portada.name) private readonly portadaModel: Model<PortadaDocument>,
    @InjectModel(Pagina.name) private readonly paginaModel: Model<PaginaDocument>,
    @InjectModel(NotaPrensa.name) private readonly notaModel: Model<NotaPrensaDocument>,
    private readonly candidatosService: CandidatosService,
    private readonly templateRegistry: TemplateRegistry,
    private readonly asignadorIa: AsignadorIaService,
    private readonly edicionService: EdicionService,
  ) {}

  async resolverContexto(paginaId: string): Promise<{
    pagina: PaginaDocument;
    config: PortadaConfigDocument;
    totalSlots: number;
    slotsConFoto: number[];
    templateMeta: TemplateMeta;
  }> {
    const pagina = await this.paginaModel.findById(paginaId).exec();
    if (!pagina) throw new NotFoundException('No existe la página');
    const config = await this.configModel
      .findOne({ pagina_id: pagina._id, activa: true })
      .exec();
    if (!config) throw new NotFoundException('La página no tiene portada habilitada');
    const { meta } = this.templateRegistry.resolver(config.template_slug);
    const slotsConFoto = meta.slots.filter((s) => s.foto).map((s) => s.posicion);
    return { pagina, config, totalSlots: meta.total_slots, slotsConFoto, templateMeta: meta };
  }

  // `fechaBorrador` es la FECHA DE LA EDICIÓN cuyo borrador se lee: dónde
  // viven los espacios fijados. Por default, la edición en preparación
  // (EdicionService) — la que todavía no salió. Los caminos de armado pasan la
  // fecha de la edición que están armando. El pool de notas NO depende de
  // esto: es una ventana móvil de 24h.
  // `permitirIa: false` evita la llamada a OpenAI de la asignación semántica y
  // reusa la última cacheada. Se usa al APLICAR UNA ACCIÓN del tablero: cada
  // fijar/mover/liberar cambia el pool libre, o sea el hash del cache, así que
  // cada clic pagaba una asignación nueva (timeout de 60s) — dos, contando la
  // del tablero que se devuelve. Con la red del server intermitente eso son
  // decenas de segundos por clic: el usuario cree que el botón no hizo nada y
  // vuelve a apretar. La asignación se recalcula donde importa: al abrir el
  // tablero y en la corrida de las 21:00.
  // `pool` permite reusar un pool ya armado en esta misma request. Armarlo
  // cuesta ~1 s (consulta las notas publicadas del medio en la ventana de 24 h
  // y su cobertura), y `aplicarAccion` lo necesita ANTES de decidir el cambio,
  // así que sin esto cada click del editor lo pagaba dos veces. Los candidatos
  // no dependen de lo que escribe la acción —`aplicarFijar` rechaza cualquier
  // nota que no esté ya en el pool—, y los espacios fijados se releen de la
  // base en `construirSlots`, que es lo único que la acción modifica.
  async obtenerTablero(
    paginaId: string,
    opts: { fechaBorrador?: string; permitirIa?: boolean; pool?: PoolActual } = {},
  ): Promise<TableroDia> {
    const fechaBorrador = opts.fechaBorrador ?? (await this.edicionService.enPreparacion(paginaId));
    const permitirIa = opts.permitirIa ?? true;
    const { pagina, config, totalSlots, slotsConFoto, templateMeta, candidatos, flags } =
      opts.pool ?? (await this.poolActual(paginaId, fechaBorrador));
    const { slots, suficientes } = await this.construirSlots(
      pagina,
      config,
      totalSlots,
      slotsConFoto,
      templateMeta,
      candidatos,
      flags,
      fechaBorrador,
      permitirIa,
    );
    return {
      pagina_id: String(pagina._id),
      nombre_pagina: pagina.nombre,
      redes: config.redes ?? '',
      fecha: fechaBorrador,
      numero_edicion_siguiente: config.numero_edicion_actual + 1,
      template_slug: config.template_slug,
      total_slots: totalSlots,
      suficientes,
      enviada_hoy: await this.enviadaHoy(pagina._id as Types.ObjectId),
      bloqueado: false,
      slots,
    };
  }

  // Una fila por medio con portada activa, para el listado de Portadas.
  // NO arma el tablero de cada uno: `suficientes` se calcula contando el pool
  // de candidatos, sin pasar por la asignación semántica (que llama a OpenAI y
  // se cachea por día). Pedir 20 tableros para pintar un listado recalculaba
  // 20 selecciones de notas por visita — pedido del frontend, 2026-08-04.
  async resumen(): Promise<ResumenMedio[]> {
    const configs = await this.configModel.find({ activa: true }).lean().exec();
    if (configs.length === 0) return [];

    const paginas = await this.paginaModel
      .find({ _id: { $in: configs.map((c) => c.pagina_id) } })
      .exec();
    const paginaPorId = new Map(paginas.map((p) => [String(p._id), p]));

    // Una sola consulta para las 20 páginas en vez de una por medio.
    const enviadasHoy = await this.portadaModel
      .find({
        pagina_id: { $in: configs.map((c) => c.pagina_id) },
        fecha: fechaDeHoy(),
        // `estado: 'enviada'` explícito, igual que enviadaHoy(): la portada de
        // hoy existe desde las 21:00 de anoche en estado 'generada', y sin este
        // filtro el listado decía "ya salió" entre medianoche y el envío de
        // las 06:00.
        estado: 'enviada',
      })
      .select('pagina_id')
      .lean()
      .exec();
    const yaEnviadas = new Set(enviadasHoy.map((p) => String(p.pagina_id)));

    const filas: ResumenMedio[] = [];
    for (const config of configs) {
      const pagina = paginaPorId.get(String(config.pagina_id));
      if (!pagina) continue; // página borrada con la config viva
      const { meta } = this.templateRegistry.resolver(config.template_slug);
      const { candidatos } = await this.candidatosService.obtenerCandidatos(pagina, meta.total_slots);
      filas.push({
        pagina_id: String(pagina._id),
        nombre_pagina: pagina.nombre,
        template_slug: config.template_slug,
        enviada_hoy: yaEnviadas.has(String(pagina._id)),
        suficientes: candidatos.length >= MINIMO_NOTAS_PORTADA,
      });
    }
    return filas;
  }

  // Buscador para la acción `fijar` del tablero: devuelve EXACTAMENTE el mismo
  // universo que `aplicarFijar` acepta (el pool de candidatos del día, que ya
  // incluye las flags), filtrado por texto. Si devolviera cualquier nota de la
  // base, el frontend dejaría elegir notas que después `fijar` rechaza con 404.
  // `q` matchea título y extracto, sin distinguir mayúsculas ni tildes.
  async buscarCandidatos(paginaId: string, q?: string): Promise<CandidatoPortada[]> {
    const { candidatos } = await this.poolActual(
      paginaId,
      await this.edicionService.enPreparacion(paginaId),
    );
    const termino = normalizarBusqueda(q ?? '');
    if (!termino) return candidatos;
    return candidatos.filter((c) =>
      normalizarBusqueda(`${c.titulo} ${c.extracto ?? ''}`).includes(termino),
    );
  }

  // Se resuelve la edición UNA sola vez y se usa para leer y para escribir: si
  // se pidiera dos veces, un envío que caiga justo en el medio haría escribir
  // el cambio en el borrador de una edición distinta de la que se leyó.
  async aplicarAccion(paginaId: string, accion: AccionSlotDto): Promise<TableroDia> {
    const fechaEdicion = await this.edicionService.enPreparacion(paginaId);
    const pool = await this.poolActual(paginaId, fechaEdicion);
    const { pagina, totalSlots, slotsConFoto, templateMeta, candidatos, flags, borrador } = pool;
    const { slots, fijados, vetadas } = await this.construirSlots(
      pagina,
      pool.config,
      totalSlots,
      slotsConFoto,
      templateMeta,
      candidatos,
      flags,
      fechaEdicion,
      false,
    );

    let nuevosFijados: SlotFijadoInput[];
    let nuevasVetadas = vetadas;
    switch (accion.accion) {
      case 'fijar':
        nuevosFijados = this.aplicarFijar(candidatos, flags, slots, fijados, accion);
        // Volver a fijarla a mano es la ÚNICA forma de deshacer un veto. El
        // buscador la sigue ofreciendo (el filtro vive en el armado, no en el
        // pool), así que sin esto quedaría inelegible hasta que salga la
        // edición: se elegiría desde "Cambiar" y no pasaría nada.
        nuevasVetadas = vetadas.filter((v) => v !== accion.nota_prensa_id);
        break;
      case 'mover':
        nuevosFijados = this.aplicarMover(slots, fijados, accion);
        break;
      case 'liberar':
        nuevosFijados = this.aplicarLiberar(slots, fijados, accion);
        break;
      case 'quitar':
        ({ fijados: nuevosFijados, vetadas: nuevasVetadas } = this.aplicarQuitar(
          slots,
          fijados,
          vetadas,
          accion,
        ));
        break;
      default:
        throw new NotFoundException('Acción no soportada');
    }

    await this.borradorModel
      .findOneAndUpdate(
        { pagina_id: pagina._id, fecha: fechaEdicion },
        {
          $set: {
            slots_fijados: nuevosFijados.map((f) => ({
              posicion: f.posicion,
              nota_prensa_id: new Types.ObjectId(f.notaPrensaId),
              origen: f.origen,
            })),
            flags_vetadas: nuevasVetadas.map((id) => new Types.ObjectId(id)),
          },
        },
        { upsert: true, setDefaultsOnInsert: true },
      )
      .exec();

    const tableroFinal = await this.obtenerTablero(paginaId, {
      fechaBorrador: fechaEdicion,
      permitirIa: false,
      pool,
    });

    // La edición manual sigue a la NOTA: se recalcula su posición desde la
    // ocupación final y la que ya no está en ningún espacio se cae. Así el
    // intercambio de dos espacios conserva los dos textos (las notas siguen en
    // la edición, solo cambian de lugar) — borrarlos era el error de la primera
    // versión del diseño.
    //
    // Se hace en una escritura aparte, DESPUÉS de tener los slots finales, para
    // no volver a construirlos: el caso común es un borrador sin ediciones, que
    // ni siquiera llega a escribir.
    const editadas = this.textosEditadosDeBorrador(borrador);
    if (editadas.length > 0) {
      const ocupacion = tableroFinal.slots.map((slot) => ({
        posicion: slot.posicion,
        notaPrensaId: slot.candidato ? String(slot.candidato.notaPrensaId) : null,
      }));
      const vigentes = reconciliarPorNota(editadas, ocupacion);
      await this.borradorModel
        .updateOne(
          { pagina_id: pagina._id, fecha: fechaEdicion },
          {
            $set: {
              textos_editados: vigentes.map((t) => ({
                posicion: t.posicion,
                nota_prensa_id: new Types.ObjectId(t.notaPrensaId),
                campos: t.campos,
              })),
            },
          },
        )
        .exec();
    }

    return tableroFinal;
  }

  // El pool se pide con las notas ya bloqueadas en el borrador: son las que
  // tienen que estar sí o sí, aunque hayan salido de la ventana de 24h.
  private async poolActual(paginaId: string, fechaBorrador: string): Promise<PoolActual> {
    const { pagina, config, totalSlots, slotsConFoto, templateMeta } = await this.resolverContexto(paginaId);
    const borrador = await this.borradorModel
      .findOne({ pagina_id: pagina._id, fecha: fechaBorrador })
      .exec();
    const bloqueadas = this.fijadosDeBorrador(borrador).map((f) => f.notaPrensaId);
    const { candidatos, flags } = await this.candidatosService.obtenerCandidatos(
      pagina,
      totalSlots,
      bloqueadas,
    );
    return { pagina, config, totalSlots, slotsConFoto, templateMeta, candidatos, flags, borrador };
  }

  // Punto único donde se arma el tablero del día: lee el borrador, resuelve
  // fijados, resuelve (con cache) la asignación semántica IA de Task 23 para
  // lo que quedó libre, y llama a armarSlots — usado tanto por
  // obtenerTablero (GET) como por aplicarAccion (necesita ver EXACTAMENTE
  // lo mismo que el usuario vio en su último GET para poder mover/fijar/
  // liberar sobre la posición correcta).
  private async construirSlots(
    pagina: PaginaDocument,
    config: PortadaConfigDocument,
    totalSlots: number,
    slotsConFoto: number[],
    templateMeta: TemplateMeta,
    candidatos: CandidatoPortada[],
    flags: FlagPortada[],
    // Sin default a propósito: un default de "hoy" acá fue justo lo que hizo
    // que el tablero perdiera lo fijado al cruzar la medianoche.
    fechaBorrador: string,
    permitirIa = true,
  ): Promise<{
    slots: SlotPortada[];
    suficientes: boolean;
    fijados: SlotFijadoInput[];
    vetadas: string[];
  }> {
    const borrador = await this.borradorModel
      .findOne({ pagina_id: pagina._id, fecha: fechaBorrador })
      .exec();
    const fijados = this.fijadosDeBorrador(borrador);
    const vetadas = this.vetadasDeBorrador(borrador);

    // Único punto por donde pasan el GET del tablero, el PATCH de una acción,
    // la generación de las 21:00, el rearmado y el envío — por eso el veto se
    // aplica acá y no en el pool: filtrado en el pool, `fijar` no podría
    // volver a elegir una nota vetada ni el buscador ofrecerla.
    // Se sacan de los tres lados a propósito. De `flags` es lo obvio; de
    // `candidatos` hace falta porque una flag que no venía del pool propio
    // entra igual como candidato (extraFlags, candidatos.service.ts) y el
    // ranking la devolvería como 'auto' — el botón parecería no hacer nada.
    // De `fijados` es defensivo: una entrada vetada no debería quedar (quitar
    // la borra), pero si quedara volvería a plantar la nota en su posición.
    const esVetada = new Set(vetadas);
    const candidatosVisibles = candidatos.filter((c) => !esVetada.has(c.notaPrensaId));
    const flagsVisibles = flags.filter((f) => !esVetada.has(f.notaPrensaId));
    const fijadosVisibles = fijados.filter((f) => !esVetada.has(f.notaPrensaId));

    const asignacionIa = await this.resolverAsignacionIa({
      paginaId: pagina._id as Types.ObjectId,
      templateSlug: config.template_slug,
      templateMeta,
      candidatos: candidatosVisibles,
      fijados: fijadosVisibles,
      flags: flagsVisibles,
      totalSlots,
      borrador,
      fechaBorrador,
      permitirIa,
    });
    const { slots, suficientes } = armarSlots({
      candidatos: candidatosVisibles,
      fijados: fijadosVisibles,
      flags: flagsVisibles,
      totalSlots,
      slotsConFoto,
      asignacionIa,
    });
    return { slots, suficientes, fijados, vetadas };
  }

  // Task 23 (Capa 1 del editor IA): resuelve la asignación semántica para
  // las posiciones que quedan libres tras fijados/flags — con cache en el
  // borrador por hash del pool libre (template + posiciones libres +
  // candidatos libres), para no gastar una llamada a OpenAI en cada GET del
  // tablero. Sin `editor_ia` en el template → undefined siempre, SIN tocar
  // el borrador ni el modelo de notas (0 llamadas de ningún tipo) — el
  // template determina si esta capa existe para esa página, no algo que se
  // decida acá.
  private async resolverAsignacionIa(params: {
    paginaId: Types.ObjectId;
    templateSlug: string;
    templateMeta: TemplateMeta;
    candidatos: CandidatoPortada[];
    fijados: SlotFijadoInput[];
    flags: FlagPortada[];
    totalSlots: number;
    borrador: PortadaBorradorDocument | null;
    fechaBorrador: string;
    permitirIa: boolean;
  }): Promise<AsignacionIa | undefined> {
    if (!params.templateMeta.editor_ia) return undefined;

    // Sin permiso para llamar: se devuelve la última asignación cacheada tal
    // cual, aunque el pool haya cambiado. armarSlots tolera una asignación
    // vieja (ignora los slots que ya no encajan), y mantenerla es además lo
    // que hace que el tablero no se reacomode solo entre clic y clic.
    if (!params.permitirIa) {
      return this.asignacionCacheada(params.borrador);
    }

    const { slots: slotsPrevios, colocadas } = colocarFijadosYFlags({
      candidatos: params.candidatos,
      fijados: params.fijados,
      flags: params.flags,
      totalSlots: params.totalSlots,
    });
    const posicionesLibres = slotsPrevios.filter((s) => !s.candidato).map((s) => s.posicion);
    const candidatosLibres = params.candidatos.filter((c) => !colocadas.has(c.notaPrensaId));
    if (posicionesLibres.length === 0 || candidatosLibres.length === 0) return undefined;

    const poolHash = this.calcularPoolHash(params.templateSlug, posicionesLibres, candidatosLibres);
    if (params.borrador?.asignacion_ia_pool_hash === poolHash) {
      return this.asignacionCacheada(params.borrador);
    }

    const categoriaPorId = await this.categoriasDe(candidatosLibres);
    const resultado = await this.asignadorIa.asignar(
      candidatosLibres.map((c) => ({
        id: c.notaPrensaId,
        titulo: c.titulo,
        extracto: c.extracto,
        categoria: categoriaPorId.get(c.notaPrensaId),
      })),
      posicionesLibres,
      params.templateMeta,
    );

    const asignacionArray = resultado
      ? Array.from(resultado.entries()).map(([posicion, notaId]) => ({
          posicion,
          nota_prensa_id: new Types.ObjectId(notaId),
        }))
      : [];
    await this.borradorModel
      .findOneAndUpdate(
        { pagina_id: params.paginaId, fecha: params.fechaBorrador },
        { $set: { asignacion_ia: asignacionArray, asignacion_ia_pool_hash: poolHash } },
        { upsert: true, setDefaultsOnInsert: true },
      )
      .exec();

    return resultado ?? undefined;
  }

  // Categoría real de cada candidato libre — CandidatoPortada (candidatos.ts)
  // no carga `categoria` a propósito (mismo criterio ya documentado en
  // envio.service.ts: se resuelve aparte desde NotaPrensa cuando hace
  // falta, no se le agrega el campo al tipo de dominio compartido).
  private async categoriasDe(candidatos: CandidatoPortada[]): Promise<Map<string, string>> {
    const notas = await this.notaModel
      .find({ _id: { $in: candidatos.map((c) => new Types.ObjectId(c.notaPrensaId)) } })
      .select('categoria_slug')
      .exec();
    return new Map(notas.map((n) => [String(n._id), n.categoria_slug]));
  }

  // md5 estable (posiciones/candidatos ordenados) — cambia si cambia el pool
  // libre (nota nueva, nota que dejó de estar libre por una fijada nueva,
  // posición que se liberó/ocupó), no cambia por nada más.
  private calcularPoolHash(
    templateSlug: string,
    posiciones: number[],
    candidatos: CandidatoPortada[],
  ): string {
    const payload = JSON.stringify({
      template_slug: templateSlug,
      posiciones: [...posiciones].sort((a, b) => a - b),
      candidatos: candidatos.map((c) => c.notaPrensaId).sort(),
    });
    return createHash('md5').update(payload).digest('hex');
  }

  private asignacionCacheada(borrador: PortadaBorradorDocument | null): AsignacionIa | undefined {
    const cacheado = borrador?.asignacion_ia ?? [];
    return cacheado.length > 0
      ? new Map(cacheado.map((a) => [a.posicion, String(a.nota_prensa_id)]))
      : undefined;
  }

  private fijadosDeBorrador(borrador: PortadaBorradorDocument | null): SlotFijadoInput[] {
    return (borrador?.slots_fijados ?? []).map((s) => ({
      posicion: s.posicion,
      notaPrensaId: String(s.nota_prensa_id),
      origen: s.origen,
    }));
  }

  private textosEditadosDeBorrador(
    borrador: PortadaBorradorDocument | null,
  ): TextoEditadoPlano[] {
    return (borrador?.textos_editados ?? []).map((t) => ({
      posicion: t.posicion,
      notaPrensaId: String(t.nota_prensa_id),
      campos: t.campos,
    }));
  }

  private vetadasDeBorrador(borrador: PortadaBorradorDocument | null): string[] {
    return (borrador?.flags_vetadas ?? []).map((id) => String(id));
  }

  private async enviadaHoy(paginaId: Types.ObjectId): Promise<boolean> {
    const enviada = await this.portadaModel
      .findOne({ pagina_id: paginaId, fecha: fechaDeHoy(), estado: 'enviada' })
      .exec();
    return enviada !== null;
  }

  private validarPosicion(posicion: number, totalSlots: number): void {
    if (posicion < 1 || posicion > totalSlots) {
      throw new BadRequestException(`Posición fuera de rango (1-${totalSlots})`);
    }
  }

  // fijar: la nota debe existir entre los candidatos actuales del pool o
  // entre las flags del día (aunque no esté visible en un slot hoy — puede
  // ser una nota propia extra que no entró en el ranking por falta de
  // lugar). Si la posición destino la ocupa una flag → 409, hay que
  // liberarla primero. Si la nota es una flag, conserva ese origen (mover
  // una flag no la "desflaggea"); si no, queda 'manual'.
  private aplicarFijar(
    candidatos: CandidatoPortada[],
    flags: FlagPortada[],
    slots: SlotPortada[],
    fijados: SlotFijadoInput[],
    accion: AccionSlotDto,
  ): SlotFijadoInput[] {
    const notaId = accion.nota_prensa_id as string;
    const posicion = accion.posicion as number;
    this.validarPosicion(posicion, slots.length);
    const esFlag = flags.some((f) => f.notaPrensaId === notaId);
    const enCandidatos = candidatos.some((c) => c.notaPrensaId === notaId);
    if (!esFlag && !enCandidatos) {
      throw new NotFoundException('La nota no está entre los candidatos ni las flags del tablero actual');
    }
    // Si la nota YA está en un espacio, fijarla en otro es exactamente un
    // movimiento: se delega para que valga el intercambio (si no, fijar sobre
    // una flag seguía dando 409 aunque hubiera hueco adonde mandarla).
    const posicionActual = slots.findIndex((s) => s.candidato?.notaPrensaId === notaId) + 1;
    if (posicionActual > 0) {
      return this.aplicarMover(slots, fijados, {
        accion: 'mover',
        posicion_origen: posicionActual,
        posicion_destino: posicion,
      } as AccionSlotDto);
    }
    const slotDestino = slots[posicion - 1];
    if (slotDestino?.origen === 'fijada_flag') {
      // La nota entrante no ocupa ningún espacio (quedó fuera del ranking),
      // así que no hay hueco adonde mandar la flag y sacarla de la portada no
      // está permitido: acá el 409 sigue siendo la respuesta correcta.
      throw new ConflictException('Esa posición la ocupa una nota fijada de portada; movela primero');
    }
    const origen: OrigenFijado = esFlag ? 'flag' : 'manual';
    const restantes = fijados.filter((f) => f.posicion !== posicion && f.notaPrensaId !== notaId);
    return [...restantes, { posicion, notaPrensaId: notaId, origen }];
  }

  // mover: toma lo que el tablero calculado tiene en posicion_origen (vacío
  // → 404). Auto → entrada manual nueva en destino. Fijada (manual o flag)
  // → se reubica conservando su origen — el origen real se lee del SLOT ya
  // calculado (slotOrigen.origen), no del array crudo `fijados`: una flag
  // colocada automáticamente por armarSlots en su posicionPreferida NO
  // tiene entrada propia en el borrador todavía, así que buscarla en
  // `fijados` la degradaba a 'manual' en su primer movimiento, perdiendo la
  // protección 409 de "movible, no removible". Destino con fijada_flag →
  // 409. Destino con una entrada manual del borrador → se descarta (el
  // filtro por posicion la elimina), esa posición vuelve a auto.
  private aplicarMover(
    slots: SlotPortada[],
    fijados: SlotFijadoInput[],
    accion: AccionSlotDto,
  ): SlotFijadoInput[] {
    const origen = accion.posicion_origen as number;
    const destino = accion.posicion_destino as number;
    this.validarPosicion(origen, slots.length);
    this.validarPosicion(destino, slots.length);
    const slotOrigen = slots[origen - 1];
    if (!slotOrigen?.candidato) {
      throw new NotFoundException('No hay ninguna nota en la posición de origen');
    }
    const slotDestino = slots[destino - 1];
    const notaId = slotOrigen.candidato.notaPrensaId;
    const origenTipo: OrigenFijado = slotOrigen.origen === 'fijada_flag' ? 'flag' : 'manual';

    // Destino ocupado → INTERCAMBIO: la nota que estaba ahí baja al hueco que
    // deja la arrastrada. Antes esto era un 409 cuando el destino tenía una
    // flag ("movela primero"), y con flags en los primeros espacios reordenar
    // se volvía imposible (bug reportado en prod, 2026-08-10). El intercambio
    // respeta igual «movible, no removible»: la flag no se saca de la portada,
    // solo cambia de lugar, y conserva su origen 'flag'.
    // La desplazada se fija explícitamente aunque viniera de 'auto': si
    // quedara suelta, el recálculo la devolvería adonde diga el ranking y el
    // intercambio no se vería.
    const nuevas: SlotFijadoInput[] = [
      { posicion: destino, notaPrensaId: notaId, origen: origenTipo },
    ];
    const desplazada = destino === origen ? undefined : slotDestino?.candidato?.notaPrensaId;
    if (desplazada) {
      nuevas.push({
        posicion: origen,
        notaPrensaId: desplazada,
        origen: slotDestino?.origen === 'fijada_flag' ? 'flag' : 'manual',
      });
    }

    const tocadas = new Set([notaId, ...(desplazada ? [desplazada] : [])]);
    const restantes = fijados.filter(
      (f) => f.posicion !== destino && f.posicion !== origen && !tocadas.has(f.notaPrensaId),
    );
    return [...restantes, ...nuevas];
  }

  // liberar: elimina la entrada del borrador en esa posición, sea manual o
  // flag (para una flag esto deshace el movimiento — reaparece en su
  // posicionPreferida, la nota no se saca, «movible, no removible»). Sin
  // entrada en esa posición → no-op.
  private aplicarLiberar(
    slots: SlotPortada[],
    fijados: SlotFijadoInput[],
    accion: AccionSlotDto,
  ): SlotFijadoInput[] {
    const posicion = accion.posicion as number;
    this.validarPosicion(posicion, slots.length);
    return fijados.filter((f) => f.posicion !== posicion);
  }

  // quitar: saca de ESTA edición una nota marcada para portada. Es la única
  // acción que la remueve — `liberar` sobre una flag solo deshace su
  // movimiento y el armado siguiente la replanta en su posicionPreferida
  // («movible, no removible»), así que hasta ahora no había forma de sacarla
  // desde el tablero, y el flag tampoco muere con la edición que lo usó (vale
  // 24h desde que se creó la nota, ver flagsDelDia en candidatos.service.ts).
  // Vetar NO desmarca la nota: sigue yendo en la portada de los otros medios,
  // y en la edición siguiente vuelve a aparecer si el flag sigue vigente.
  // Solo aplica a `fijada_flag`: un espacio 'auto' o una fijada manual se
  // resuelven con liberar/fijar y abrirlo cambiaría el criterio de curación.
  private aplicarQuitar(
    slots: SlotPortada[],
    fijados: SlotFijadoInput[],
    vetadas: string[],
    accion: AccionSlotDto,
  ): { fijados: SlotFijadoInput[]; vetadas: string[] } {
    const posicion = accion.posicion as number;
    this.validarPosicion(posicion, slots.length);
    const slot = slots[posicion - 1];
    if (!slot?.candidato) {
      throw new NotFoundException('No hay ninguna nota en esa posición');
    }
    if (slot.origen !== 'fijada_flag') {
      throw new BadRequestException(
        'Solo se puede quitar una nota marcada para portada; para el resto usá liberar',
      );
    }
    const notaId = slot.candidato.notaPrensaId;
    return {
      // La entrada del borrador se borra además del veto: si la flag había
      // sido movida a mano, su SlotFijado quedaría apuntando a una nota que
      // ya no se coloca.
      fijados: fijados.filter((f) => f.posicion !== posicion && f.notaPrensaId !== notaId),
      vetadas: [...new Set([...vetadas, notaId])],
    };
  }
}
