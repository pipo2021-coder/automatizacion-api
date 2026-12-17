import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Noticia, NoticiaDocument } from './noticia.schema';
import { GrupoNoticias, NoticiasDedupService } from './noticias-dedup.service';
import { NoticiasIaService } from './noticias-ia.service';
import { NoticiasPublicadorService } from './noticias-publicador.service';

const LOTE_POR_TICK = 5;
const MAX_INTENTOS_IA = 3;
// De cada tick, cuántos grupos se eligen por cobertura. El resto del lote se
// reserva para los más viejos: priorizar sin reserva mata de hambre a las
// noticias de un solo medio, que quedarían al fondo para siempre.
const GRUPOS_POR_PRIORIDAD = 4;
// Una noticia que lleva más de esto esperando ya no es noticia. Sin TTL la
// cola crece sin techo y el sistema termina publicando cosas de anteayer.
const TTL_COLA_HORAS = 12;

@Injectable()
export class NoticiasPipelineService implements OnModuleInit {
  private readonly logger = new Logger(NoticiasPipelineService.name);
  private corriendo = false;

  constructor(
    @InjectModel(Noticia.name) private readonly noticiaModel: Model<Noticia>,
    private readonly dedupService: NoticiasDedupService,
    private readonly iaService: NoticiasIaService,
    private readonly publicadorService: NoticiasPublicadorService,
  ) {}

  // Barrido de arranque: modelo single-instance (un solo orchestrator corriendo
  // el pipeline), así que cualquier noticia en 'procesando' al bootear es, por
  // definición, huérfana de un proceso anterior que murió a mitad de camino
  // (reclamarSiguiente solo mira 'extraida', nunca la vuelve a tomar sola).
  // Ventana residual asumida a propósito: si el proceso murió justo entre
  // NotasPrensaService.crear() (Módulo C ya creó la nota) y el save final que
  // marca 'publicada', re-encolarla como 'extraida' puede reprocesarla y
  // terminar en una segunda nota de prensa para la misma noticia. Se acepta
  // ese doble-publicado angosto en vez de la alternativa (dejar la noticia
  // huérfana para siempre) — perder una noticia silenciosamente es peor que
  // una duplicación rara y visible. 'reescrita' queda afuera a propósito:
  // riesgo ya aceptado en otro lado (ver comentario en procesarNoticia).
  async onModuleInit(): Promise<void> {
    const resultado = await this.noticiaModel.updateMany(
      { estado: 'procesando' },
      { estado: 'extraida' },
    );
    const recuperadas = (resultado as any)?.modifiedCount ?? 0;
    if (recuperadas > 0) {
      this.logger.warn(
        `Barrido de arranque: ${recuperadas} noticia(s) huérfana(s) en 'procesando' vueltas a 'extraida'.`,
      );
    }
  }

  // Wrapper fino sobre el método testeable — patrón render-cleanup.service.ts
  @Cron(CronExpression.EVERY_MINUTE)
  async manejarTick(): Promise<void> {
    if (this.corriendo) return;
    this.corriendo = true;
    try {
      await this.procesarPendientes();
    } catch (error: any) {
      this.logger.error(`Tick del pipeline falló: ${error?.message ?? error}`);
    } finally {
      this.corriendo = false;
    }
  }

  async procesarPendientes(): Promise<void> {
    await this.vencerNoticiasViejas();
    // El embedding se calcula sobre la cola ANTES de elegir qué procesar: sin
    // eso no se puede saber cuántos medios cubren un hecho, que es lo que
    // define la prioridad y el alcance.
    await this.dedupService.asegurarEmbeddings();

    const grupos = await this.dedupService.agruparPendientes();
    if (grupos.length === 0) return;

    for (const grupo of this.ordenarPorPrioridad(grupos)) {
      const noticia = await this.reclamarLider(grupo.lider);
      if (!noticia) continue; // otro tick se lo llevó
      try {
        await this.absorberDuplicadas(noticia, grupo);
        await this.procesarNoticia(noticia);
      } catch (error: any) {
        // Defensa en profundidad: procesarNoticia ya evita dejar escapar
        // excepciones (dedup/IA con reintentos acotados, save final con
        // retry best-effort), pero si de todos modos algo se cuela (ej.
        // Mongo caído justo en un save interno no cubierto), la noticia
        // queda huérfana en 'procesando' — visible en logs, pero NO debe
        // cortar el resto del lote: cada noticia es independiente.
        this.logger.error(
          `Noticia ${noticia._id} quedó en estado inconsistente tras un fallo no controlado: ${
            error?.message ?? error
          }`,
        );
      }
    }
  }

  // Prioridad = cobertura, con un lugar reservado para el grupo más viejo.
  ordenarPorPrioridad(grupos: GrupoNoticias[]): GrupoNoticias[] {
    const porCobertura = [...grupos].sort((a, b) => b.cobertura - a.cobertura);
    const elegidos = porCobertura.slice(0, Math.min(GRUPOS_POR_PRIORIDAD, LOTE_POR_TICK));
    const yaElegido = new Set(elegidos.map((g) => String(g.lider._id)));
    // Los grupos vienen ordenados por createdAt del líder (ver agruparPendientes).
    const masViejo = grupos.find((g) => !yaElegido.has(String(g.lider._id)));
    if (masViejo && elegidos.length < LOTE_POR_TICK) elegidos.push(masViejo);
    return elegidos;
  }

  // Reclamo atómico del líder del grupo: aunque dos ticks se pisen, cada
  // noticia la procesa exactamente uno.
  async reclamarLider(lider: NoticiaDocument): Promise<NoticiaDocument | null> {
    return this.noticiaModel.findOneAndUpdate(
      { _id: lider._id, estado: 'extraida' },
      { estado: 'procesando' },
      { new: true },
    );
  }

  // Las otras versiones del mismo hecho no se tiran: aportan su foto (para que
  // no salga la misma imagen en todas las páginas) y su fuente (que es lo que
  // mide la importancia del hecho).
  async absorberDuplicadas(lider: NoticiaDocument, grupo: GrupoNoticias): Promise<void> {
    lider.cobertura_medios = grupo.cobertura;
    if (grupo.duplicadas.length === 0) {
      await lider.save();
      return;
    }

    const fotos = new Set(lider.imagenes_url ?? []);
    const ids: Types.ObjectId[] = [];
    for (const duplicada of grupo.duplicadas) {
      if (duplicada.imagen_url) fotos.add(duplicada.imagen_url);
      ids.push(duplicada._id);
    }
    lider.imagenes_url = [...fotos];
    await lider.save();

    // Solo las que siguen en 'extraida': si otro tick ya reclamó alguna, no se
    // le pisa el estado.
    await this.noticiaModel.updateMany(
      { _id: { $in: ids }, estado: 'extraida' },
      { estado: 'duplicada', duplicada_de: lider._id },
    );
    this.logger.log(
      `Hecho ${lider._id}: ${grupo.cobertura} medio(s), ${grupo.duplicadas.length} duplicada(s) absorbida(s), ${lider.imagenes_url.length + 1} foto(s)`,
    );
  }

  // TTL de la cola. Se mide por tiempo de espera (createdAt), no por la fecha
  // de publicación del medio: lo que importa acá es cuánto lleva sin salir.
  async vencerNoticiasViejas(): Promise<void> {
    const corte = new Date(Date.now() - TTL_COLA_HORAS * 3600_000);
    const resultado = await this.noticiaModel.updateMany(
      { estado: 'extraida', createdAt: { $lt: corte } },
      { estado: 'descartada', error_message: `Vencida: más de ${TTL_COLA_HORAS}h en la cola` },
    );
    const vencidas = (resultado as any)?.modifiedCount ?? 0;
    if (vencidas > 0) this.logger.log(`TTL: ${vencidas} noticia(s) vencida(s) en la cola`);
  }

  async procesarNoticia(noticia: NoticiaDocument): Promise<void> {
    // 1. ¿El hecho ya se procesó en una corrida anterior? Consulta a Mongo
    // sobre embeddings ya calculados (el de esta noticia se generó en
    // asegurarEmbeddings, antes de reclamarla), pero se mantiene el
    // tratamiento de fallo acotado: un blip no debe dejarla huérfana en
    // 'procesando' para siempre (nadie reclama ese estado).
    let original: NoticiaDocument | null;
    try {
      original = await this.dedupService.buscarOriginalProcesada(noticia);
    } catch (error: any) {
      await this.registrarFalloIa(noticia, error);
      return;
    }
    if (original) {
      await this.ampliarOriginal(original, noticia);
      return;
    }

    // 2. Reescritura + clasificación (una sola llamada).
    try {
      const reescrita = await this.iaService.reescribirYClasificar(
        noticia.titulo_original ?? '',
        noticia.cuerpo_original ?? '',
        { regionFuente: noticia.region_fuente },
      );
      noticia.titulo_reescrito = reescrita.titulo;
      noticia.cuerpo_reescrito = reescrita.cuerpo;
      noticia.region = reescrita.region;
      // La categoría de la fuente (p.ej. Diez → 'deportes') gana sobre la
      // clasificación de la IA — una fuente monotemática no se reclasifica.
      noticia.categoria_slug = noticia.categoria_slug ?? reescrita.categoria;
      noticia.estado = 'reescrita';
      await noticia.save();
    } catch (error: any) {
      await this.registrarFalloIa(noticia, error);
      return;
    }

    // 3. Último chequeo de duplicados, ya con la reescritura hecha. El del
    // paso 1 no alcanza: entre medio corre la reescritura y, sobre todo,
    // publicar() tarda minutos (una llamada a OpenAI por página). En esa
    // ventana otra copia del mismo hecho puede haber salido publicada, y sin
    // este segundo control las dos terminan en la red (caso real del incendio
    // del Parque Industrial, 2026-07-29: 3 coberturas publicadas por
    // separado). Es una consulta a Mongo más cosenos sobre embeddings ya
    // calculados — no cuesta ni una llamada a OpenAI.
    try {
      const aparecidaMientrasTanto = await this.dedupService.buscarOriginalProcesada(noticia);
      if (aparecidaMientrasTanto) {
        await this.ampliarOriginal(aparecidaMientrasTanto, noticia);
        return;
      }
    } catch (error: any) {
      // Un blip acá no justifica perder la noticia: ya está reescrita y el
      // chequeo del paso 1 pasó. Sigue a publicar, que es el estado anterior
      // a este control.
      this.logger.warn(
        `Re-chequeo de duplicados de ${noticia._id} falló, se publica igual: ${
          error?.message ?? error
        }`,
      );
    }

    // 4. Selección + imagen + nota de prensa (la cola del Módulo C se
    // encarga del resto: reintentos y estado por página en destinos_wordpress).
    try {
      const resultado = await this.publicadorService.publicar(noticia);
      // Compat: nota_prensa_id conserva la primera; el detalle completo por
      // página vive en notas_prensa_ids (1 nota por página desde la redacción
      // propia).
      noticia.nota_prensa_id = new Types.ObjectId(resultado.notasPrensaIds[0]);
      noticia.notas_prensa_ids = resultado.notasPrensaIds.map((id) => new Types.ObjectId(id));
      noticia.paginas_publicadas = resultado.paginasIds.map((id) => new Types.ObjectId(id));
      noticia.estado = 'publicada';
    } catch (error: any) {
      noticia.estado = 'error_publicacion';
      noticia.error_message = String(error?.message ?? error).slice(0, 500);
    }
    await this.guardarConReintento(noticia);
  }

  // Un medio más levantó un hecho que ya se publicó. No se descarta: aporta su
  // foto al pool y sube la cobertura, y con la cobertura nueva el hecho puede
  // llegar a más páginas. Así una noticia sale al instante con el alcance que
  // merece en ese momento y se amplía sola si resulta ser importante — sin
  // retener nada ni editar lo ya publicado (solo se crean notas en páginas
  // donde todavía no salió).
  async ampliarOriginal(original: NoticiaDocument, duplicada: NoticiaDocument): Promise<void> {
    duplicada.estado = 'duplicada';
    duplicada.duplicada_de = original._id as Types.ObjectId;
    await duplicada.save();

    if (duplicada.imagen_url && !(original.imagenes_url ?? []).includes(duplicada.imagen_url)) {
      original.imagenes_url = [...(original.imagenes_url ?? []), duplicada.imagen_url];
    }
    // Cobertura = fuentes DISTINTAS del hecho: la original más las de todas
    // sus duplicadas. Se recuenta en vez de incrementar, así un medio que
    // publica dos versiones de la misma nota no infla el número.
    const fuentesDuplicadas = await this.noticiaModel.distinct('fuente_id', {
      duplicada_de: original._id,
    });
    const fuentes = new Set([...fuentesDuplicadas, original.fuente_id].map(String));
    original.cobertura_medios = fuentes.size;
    await original.save();

    // Solo tiene sentido ampliar algo que llegó a publicarse. Un
    // 'error_publicacion' que alcanzó a salir en PARTE de la red también
    // cuenta: publicar() excluye las páginas donde el hecho ya salió, así que
    // ampliarlo completa la cobertura en vez de duplicarla. Uno que no publicó
    // en ninguna queda afuera, igual que antes.
    const yaSalioEnAlgunaPagina = (original.paginas_publicadas ?? []).length > 0;
    if (original.estado !== 'publicada' && !yaSalioEnAlgunaPagina) return;
    try {
      const resultado = await this.publicadorService.publicar(original);
      if (resultado.paginasIds.length === 0) return;
      original.notas_prensa_ids = [
        ...original.notas_prensa_ids,
        ...resultado.notasPrensaIds.map((id) => new Types.ObjectId(id)),
      ];
      original.paginas_publicadas = [
        ...original.paginas_publicadas,
        ...resultado.paginasIds.map((id) => new Types.ObjectId(id)),
      ];
      await this.guardarConReintento(original);
      this.logger.log(
        `Ampliación de ${original._id}: cobertura ${original.cobertura_medios}, +${resultado.paginasIds.length} página(s)`,
      );
    } catch (error: any) {
      // La ampliación es best-effort: lo ya publicado no se toca y la
      // cobertura nueva queda guardada para el próximo intento.
      this.logger.warn(
        `No se pudo ampliar ${original._id}: ${error?.message ?? error}`,
      );
    }
  }

  // Política compartida por cualquier llamada a OpenAI del pipeline (dedup
  // por embeddings o reescritura/clasificación): vuelve a 'extraida' para
  // que un tick futuro la reintente, o cae a 'error_ia' al agotar intentos.
  private async registrarFalloIa(noticia: NoticiaDocument, error: any): Promise<void> {
    noticia.intentos_ia += 1;
    if (noticia.intentos_ia >= MAX_INTENTOS_IA) {
      noticia.estado = 'error_ia';
      noticia.error_message = String(error?.message ?? error).slice(0, 500);
    } else {
      noticia.estado = 'extraida';
    }
    await noticia.save();
  }

  // Best-effort: un blip transitorio de Mongo en el save final del camino de
  // éxito/error_publicacion no debe matar el resto del lote. Reintenta una
  // vez; si sigue fallando, deja un log claro con el _id (no hay mucho más
  // para hacer si Mongo no escribe) en vez de dejar que la excepción se
  // propague sin control.
  private async guardarConReintento(noticia: NoticiaDocument): Promise<void> {
    try {
      await noticia.save();
    } catch (error: any) {
      this.logger.warn(
        `Save final de la noticia ${noticia._id} falló, reintentando una vez: ${error?.message ?? error}`,
      );
      try {
        await noticia.save();
      } catch (error2: any) {
        this.logger.error(
          `Save final de la noticia ${noticia._id} falló de nuevo — queda en estado '${noticia.estado}' sin persistir, requiere revisión manual: ${
            error2?.message ?? error2
          }`,
        );
      }
    }
  }
}
