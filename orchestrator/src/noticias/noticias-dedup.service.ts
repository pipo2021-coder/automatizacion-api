import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import OpenAI from 'openai';
import { Noticia, NoticiaDocument, NoticiaEstado } from './noticia.schema';
import { similitudCoseno } from './coseno';

const VENTANA_DEDUP_HORAS = 72;
// Estados que cuentan como "este hecho ya lo vimos". 'duplicada' entra a
// propósito: es el resto del cluster de un hecho ya procesado, y sin ellas una
// copia nueva solo se compara contra los líderes (ver buscarOriginalProcesada).
const ESTADOS_YA_VISTOS: NoticiaEstado[] = [
  'procesando',
  'reescrita',
  'publicada',
  'duplicada',
];
const MODELO_EMBEDDING = 'text-embedding-3-small';
// Tope de embeddings calculados por tick. El grupo se arma con lo que ya tiene
// embedding; las que faltan entran en los ticks siguientes. Evita que una cola
// grande dispare cientos de llamadas de una.
const MAX_EMBEDDINGS_POR_TICK = 40;
// Tope de pendientes que se cargan para agrupar. Cada embedding son 1536
// floats: traer la cola entera sin límite es un problema de memoria, no de
// costo.
const MAX_PENDIENTES_A_AGRUPAR = 300;

// Un hecho cubierto por uno o más medios.
export interface GrupoNoticias {
  // La más antigua del grupo: el medio que lo publicó primero.
  lider: NoticiaDocument;
  // Las demás versiones del mismo hecho, todavía en 'extraida'.
  duplicadas: NoticiaDocument[];
  // Fuentes DISTINTAS que lo cubrieron (un medio que publica dos notas
  // parecidas cuenta una sola vez). Es la señal de importancia.
  cobertura: number;
}

@Injectable()
export class NoticiasDedupService {
  private readonly logger = new Logger(NoticiasDedupService.name);
  private readonly openai: OpenAI;

  constructor(
    @InjectModel(Noticia.name) private readonly noticiaModel: Model<Noticia>,
    private readonly configService: ConfigService,
  ) {
    this.openai = new OpenAI({ apiKey: this.configService.get<string>('OPENAI_API_KEY') });
  }

  // Calibrado con datos reales de producción (2026-07-29, 150 noticias de 14
  // medios bolivianos): con text-embedding-3-small sobre titular + primer
  // párrafo, dos coberturas del MISMO hecho por medios distintos dan entre
  // 0.71 y 0.96 — el incendio del Parque Industrial de Santa Cruz salió 0.76-
  // 0.88 entre 4 medios, y el acuerdo con el FMI 0.72-0.79 entre 4. El primer
  // par que NO es el mismo hecho (mismo tema, otra nota) aparece recién en
  // 0.726, así que 0.75 cae en un hueco limpio. El default anterior de 0.9
  // dejaba el mecanismo INERTE: en 588 noticias procesadas en producción no
  // detectó ni una sola duplicada.
  //
  // NOTICIAS_DEDUP_UMBRAL='' (env seteada pero vacía, distinto de no seteada)
  // parsea a Number('') === 0 — un umbral 0 marca CUALQUIER noticia como
  // duplicada de la primera candidata que encuentre, apagando la publicación
  // en silencio (ningún error, solo estado 'duplicada' en todo). Cualquier
  // valor no finito o <= 0 cae al default en vez de confiar ciegamente en la env.
  private get umbral(): number {
    const crudo = Number(this.configService.get('NOTICIAS_DEDUP_UMBRAL'));
    return Number.isFinite(crudo) && crudo > 0 ? crudo : 0.75;
  }

  async generarEmbedding(texto: string): Promise<number[]> {
    const respuesta = await this.openai.embeddings.create({
      model: MODELO_EMBEDDING,
      // La API corta sola por tokens, pero truncar acá abarata: titular +
      // arranque del cuerpo alcanza para "es la misma historia".
      input: texto.slice(0, 4000),
    });
    return respuesta.data[0].embedding;
  }

  private textoParaEmbedding(noticia: NoticiaDocument): string {
    const primerParrafo = (noticia.cuerpo_original ?? '').split('\n\n')[0] ?? '';
    return `${noticia.titulo_original}\n${primerParrafo}`;
  }

  // El embedding se calcula ANTES de procesar, sobre la cola entera, no al
  // publicar cada noticia: para saber cuántos medios cubren un hecho hay que
  // poder compararlo contra lo que todavía está esperando. Sigue siendo un
  // embedding por noticia en toda su vida, solo que se adelanta.
  async asegurarEmbeddings(): Promise<number> {
    const sinEmbedding = await this.noticiaModel
      .find({ estado: 'extraida', embedding: { $exists: false } })
      .sort({ createdAt: 1 })
      .limit(MAX_EMBEDDINGS_POR_TICK);

    let calculados = 0;
    for (const noticia of sinEmbedding) {
      try {
        noticia.embedding = await this.generarEmbedding(this.textoParaEmbedding(noticia));
        await noticia.save();
        calculados++;
      } catch (error: any) {
        // Un blip de OpenAI no debe frenar el tick: la noticia queda sin
        // embedding y entra en el lote del tick siguiente.
        this.logger.warn(
          `No se pudo generar el embedding de ${noticia._id}: ${error?.message ?? error}`,
        );
      }
    }
    return calculados;
  }

  private esSimilar(a: number[] | undefined, b: number[] | undefined): boolean {
    return (
      Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
      similitudCoseno(a, b) >= this.umbral
    );
  }

  // Agrupa la cola pendiente por hecho. Agrupación golosa: cada noticia entra
  // en el primer grupo cuyo líder se le parece, o abre uno nuevo. Alcanza para
  // esto y es O(n·grupos) sin depender de una librería de clustering.
  async agruparPendientes(): Promise<GrupoNoticias[]> {
    const pendientes = await this.noticiaModel
      .find({ estado: 'extraida', embedding: { $exists: true, $type: 'array' } })
      .sort({ createdAt: 1 }) // el más viejo primero: el líder es quien lo publicó antes
      .limit(MAX_PENDIENTES_A_AGRUPAR);

    const grupos: GrupoNoticias[] = [];
    for (const noticia of pendientes) {
      const grupo = grupos.find((g) => this.esSimilar(noticia.embedding, g.lider.embedding));
      if (grupo) {
        grupo.duplicadas.push(noticia);
      } else {
        grupos.push({ lider: noticia, duplicadas: [], cobertura: 0 });
      }
    }

    for (const grupo of grupos) {
      const fuentes = new Set(
        [grupo.lider, ...grupo.duplicadas].map((n) => String(n.fuente_id)),
      );
      grupo.cobertura = fuentes.size;
    }
    return grupos;
  }

  // ¿Este hecho ya se procesó antes (otra corrida)? Si sí, no es una noticia
  // nueva: es una ampliación de la que ya está publicada.
  //
  // Compara contra TODO el cluster del hecho, no solo contra los líderes. La
  // similitud no es transitiva: en el caso real del incendio del Parque
  // Industrial (2026-07-29) tres coberturas del mismo hecho se publicaron por
  // separado con similitudes de 0.76/0.83/0.88 entre sí — todas sobre el
  // umbral, pero cada una comparada contra un conjunto que no incluía a las
  // otras. Por eso las 'duplicada' también son candidatas: si la nueva se
  // parece a una copia ya absorbida, el original es el líder de ESE cluster
  // (se resuelve siguiendo duplicada_de), no la copia.
  async buscarOriginalProcesada(noticia: NoticiaDocument): Promise<NoticiaDocument | null> {
    if (!Array.isArray(noticia.embedding)) {
      // Sin embedding no hay dedup posible: publicar a ciegas es justamente lo
      // que produce copias repetidas en la red, así que queda registrado.
      this.logger.warn(
        `Noticia ${noticia._id} sin embedding: se publica sin chequeo de duplicados`,
      );
      return null;
    }
    const desde = new Date(Date.now() - VENTANA_DEDUP_HORAS * 3600_000);
    const candidatas = (await this.noticiaModel
      .find({
        _id: { $ne: noticia._id },
        embedding: { $exists: true, $type: 'array' },
        createdAt: { $gte: desde },
        $or: [
          { estado: { $in: ESTADOS_YA_VISTOS } },
          // Un fallo de publicación que ALCANZÓ a salir en alguna página
          // cuenta como visto: si no, la copia siguiente lo republica y esa
          // página termina con el mismo hecho dos veces. Uno que no publicó en
          // ninguna queda afuera a propósito — ahí la copia nueva es la forma
          // de recuperar la noticia, no un duplicado.
          { estado: 'error_publicacion', 'paginas_publicadas.0': { $exists: true } },
        ],
      })
      .sort({ createdAt: 1 })) as unknown as NoticiaDocument[];

    // La MÁS parecida, no la primera que pase el umbral: con el cluster entero
    // como candidato, la primera por fecha puede ser una copia lejana del
    // mismo hecho y el líder real quedar más atrás.
    let mejor: NoticiaDocument | null = null;
    let mejorPuntaje = 0;
    for (const candidata of candidatas) {
      if (!this.esSimilar(noticia.embedding, candidata.embedding)) continue;
      const puntaje = similitudCoseno(noticia.embedding, candidata.embedding as number[]);
      if (puntaje > mejorPuntaje) {
        mejorPuntaje = puntaje;
        mejor = candidata;
      }
    }
    if (!mejor) return null;
    return this.resolverLiderDelCluster(mejor, candidatas);
  }

  // Una 'duplicada' no es el original: apunta a su líder con duplicada_de. La
  // cadena puede tener más de un salto (una copia absorbida por otra que a su
  // vez resultó duplicada de una anterior), así que se sigue hasta la raíz.
  private resolverLiderDelCluster(
    match: NoticiaDocument,
    candidatas: NoticiaDocument[],
  ): NoticiaDocument {
    const porId = new Map(candidatas.map((c) => [String(c._id), c]));
    const visitados = new Set<string>();
    let actual = match;
    while (actual.estado === 'duplicada' && actual.duplicada_de) {
      const siguienteId = String(actual.duplicada_de);
      if (visitados.has(siguienteId)) break; // ciclo: quedarse con lo último sano
      visitados.add(siguienteId);
      const siguiente = porId.get(siguienteId);
      if (!siguiente) break; // el líder cayó fuera de la ventana: sirve el match
      actual = siguiente;
    }
    return actual;
  }
}
