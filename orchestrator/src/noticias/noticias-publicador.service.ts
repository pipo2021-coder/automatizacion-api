import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { firstValueFrom } from 'rxjs';
import { randomUUID } from 'crypto';
import { writeFile } from 'fs/promises';
import { resolve } from 'path';
import { Pagina } from '../paginas/pagina.schema';
import { Usuario } from '../usuarios/usuario.schema';
import { DestinoWordpress } from '../notas-prensa/destino-wordpress.schema';
import { NotasPrensaService } from '../notas-prensa/notas-prensa.service';
import { Noticia, NoticiaDocument } from './noticia.schema';
import { NoticiasIaService } from './noticias-ia.service';
import { RegionNoticia } from './regiones';
import {
  ALCANCE_MINIMO,
  alcancePorCobertura,
  elegiblesConMacro,
  esCoberturaTotal,
  seleccionarPaginas,
} from './selector-paginas';

const MAX_IMAGEN_BYTES = 10 * 1024 * 1024; // mismo tope que el upload del Módulo C
// Cuántas páginas se redactan y crean en paralelo. Cada una es una llamada a
// OpenAI: en serie, una noticia de 10 páginas son 11 llamadas encadenadas
// (~5 min medidos en producción); con esto baja a ~1 min sin castigar el rate
// limit de OpenAI ni la cola de WordPress.
const CONCURRENCIA_PAGINAS = 5;
// Ventana para medir cuánto publicó cada página hace poco (reparto justo).
const VENTANA_CARGA_HORAS = 24;
// Ventana para contar qué fuentes están produciendo de verdad. El alcance se
// calcula contra esto, no contra la lista de fuentes configuradas: una fuente
// activa pero muerta (feed sin actualizar) no debe subir el umbral.
const VENTANA_FUENTES_HORAS = 24;
const EXTENSION_POR_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

@Injectable()
export class NoticiasPublicadorService {
  private readonly logger = new Logger(NoticiasPublicadorService.name);

  constructor(
    @InjectModel(Pagina.name) private readonly paginaModel: Model<Pagina>,
    @InjectModel(Usuario.name) private readonly usuarioModel: Model<Usuario>,
    @InjectModel(Noticia.name) private readonly noticiaModel: Model<Noticia>,
    @InjectModel(DestinoWordpress.name)
    private readonly destinoWordpressModel: Model<DestinoWordpress>,
    private readonly notasPrensaService: NotasPrensaService,
    private readonly iaService: NoticiasIaService,
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {}

  async descargarImagen(imagenUrl: string): Promise<string> {
    const respuesta = await firstValueFrom(
      this.httpService.get(imagenUrl, {
        responseType: 'arraybuffer',
        timeout: 20_000,
        maxContentLength: MAX_IMAGEN_BYTES,
        headers: { 'User-Agent': 'AutomatizacionBot/1.0' },
      }),
    );
    const contentType = String(respuesta.headers['content-type'] ?? '').split(';')[0];
    const extension = EXTENSION_POR_MIME[contentType];
    if (!extension) {
      throw new Error(`La imagen remota no es una imagen soportada (content-type: ${contentType})`);
    }
    // Mismo directorio que los uploads del Módulo C: el processor de la cola
    // lee el archivo por path desde el filesystem compartido.
    const destino = resolve(process.env.UPLOAD_DIR ?? './uploads', `noticia-${randomUUID()}${extension}`);
    await writeFile(destino, Buffer.from(respuesta.data));
    return destino;
  }

  // Fuentes que realmente publicaron algo hace poco. Es el denominador del
  // alcance: con 3 fuentes vivas, que 2 cubran un hecho ya es cobertura casi
  // total; con 14, no.
  private async contarFuentesProduciendo(): Promise<number> {
    const desde = new Date(Date.now() - VENTANA_FUENTES_HORAS * 3600_000);
    const fuentes = await this.noticiaModel.distinct('fuente_id', { createdAt: { $gte: desde } });
    return Math.max(1, fuentes.length);
  }

  // Cuántas notas recibió cada página hace poco, para repartir hacia las menos
  // cargadas. El azar sin memoria dejaba páginas con 7 notas y otras con 3 en
  // la misma jornada (medido en producción el 2026-07-29).
  private async cargaRecientePorPagina(): Promise<Map<string, number>> {
    const desde = new Date(Date.now() - VENTANA_CARGA_HORAS * 3600_000);
    const filas = await this.destinoWordpressModel.aggregate<{ _id: unknown; n: number }>([
      { $match: { createdAt: { $gte: desde } } },
      { $group: { _id: '$pagina_id', n: { $sum: 1 } } },
    ]);
    return new Map(filas.map((f) => [String(f._id), f.n]));
  }

  // Todas las fotos disponibles del hecho: la del medio que lo publicó primero
  // más las que aportaron los duplicados. Sin esto, el mismo hecho sale con la
  // foto idéntica en todas las páginas.
  private poolDeImagenes(noticia: NoticiaDocument): string[] {
    return [...new Set([noticia.imagen_url, ...(noticia.imagenes_url ?? [])].filter(Boolean))] as string[];
  }

  private async mapConConcurrencia<T, R>(
    items: T[],
    limite: number,
    fn: (item: T, indice: number) => Promise<R>,
  ): Promise<R[]> {
    const resultados: R[] = new Array(items.length);
    let siguiente = 0;
    const trabajadores = Array.from({ length: Math.min(limite, items.length) }, async () => {
      while (siguiente < items.length) {
        const i = siguiente++;
        resultados[i] = await fn(items[i], i);
      }
    });
    await Promise.all(trabajadores);
    return resultados;
  }

  async publicar(noticia: NoticiaDocument): Promise<{ notasPrensaIds: string[]; paginasIds: string[] }> {
    const email =
      this.configService.get<string>('NOTICIAS_USUARIO_EMAIL') ??
      this.configService.get<string>('SEED_ADMIN_EMAIL');
    const usuario = await this.usuarioModel.findOne({ email });
    if (!usuario) {
      throw new Error(`No existe el usuario sistema (${email}) para firmar las notas automáticas`);
    }

    // Mismo filtro que listSeleccionablesWordpress: solo páginas con sitio WP.
    const paginasWp = await this.paginaModel.find({ wordpress_url: { $exists: true, $ne: null } });
    const region = noticia.region as RegionNoticia;
    let regionEfectiva = region;

    // El alcance sale de cuántos medios cubrieron el hecho, no de un cupo fijo.
    const [fuentesProduciendo, cargaReciente] = await Promise.all([
      this.contarFuentesProduciendo(),
      this.cargaRecientePorPagina(),
    ]);

    // Una noticia departamental compite primero por las páginas de su región,
    // se amplía a su macro-región (occidente/valles/oriente) y solo rompe ese
    // tope cuando la cobertura dice "lo cubrió todo el mundo" (decisión de
    // producto 2026-07-30 — antes cualquier expansión pasaba por el pool
    // nacional y una noticia de Oruro podía caer en Pando).
    const coberturaTotal =
      region !== 'nacional' &&
      esCoberturaTotal(noticia.cobertura_medios ?? 1, fuentesProduciendo);
    const { primarias, hermanas } = elegiblesConMacro(region, paginasWp);
    let elegibles =
      region === 'nacional' || coberturaTotal
        ? [...paginasWp]
        : [...primarias, ...hermanas];
    // Macro entera sin páginas (hoy: ninguna, pero la red cambia): sale en el
    // pool nacional con el alcance mínimo — tirar la noticia sería
    // desperdiciar el embedding, la reescritura y la clasificación ya pagados.
    const sinPaginaPropia = elegibles.length === 0 && region !== 'nacional';
    if (sinPaginaPropia) {
      regionEfectiva = 'nacional';
      elegibles = [...paginasWp];
      this.logger.warn(
        `Noticia ${noticia._id}: la red no tiene páginas de "${region}" ni de su macro-región — sale en el pool nacional con alcance mínimo`,
      );
    }
    if (elegibles.length === 0) {
      throw new Error(`Sin páginas elegibles con WordPress para la región "${region}"`);
    }
    // 'mundo' es la señal de que el hecho ocurrió fuera de Bolivia (ver el
    // prompt de noticias-ia.service.ts): no es noticia local de ningún sitio de
    // la red, así que tiene su propio techo. Ojo: la categoría de la fuente
    // gana sobre la de la IA, así que una nota internacional de una fuente
    // monotemática (Diez → deportes) no queda marcada como internacional.
    const esInternacional = noticia.categoria_slug === 'mundo';
    const alcance = sinPaginaPropia
      ? Math.min(ALCANCE_MINIMO, elegibles.length)
      : alcancePorCobertura(noticia.cobertura_medios ?? 1, fuentesProduciendo, elegibles.length, {
          // Cobertura total ya juega con el pool de toda la red: le aplica el
          // mismo techo que a una nacional real (invisible mientras
          // TECHO_NACIONAL_RATIO sea 1, real el día que se reactive < 1).
          esNacional: regionEfectiva === 'nacional' || coberturaTotal,
          esInternacional,
        });
    // Ampliación: si el hecho ya salió en algunas páginas (una corrida previa
    // con menos cobertura), solo se publica el delta. Nunca se repite página.
    const yaPublicadas = new Set((noticia.paginas_publicadas ?? []).map(String));
    const faltan = alcance - yaPublicadas.size;
    if (faltan <= 0) {
      this.logger.log(
        `Noticia ${noticia._id}: cobertura ${noticia.cobertura_medios} → alcance ${alcance}, ya cubierto por ${yaPublicadas.size} páginas`,
      );
      return { notasPrensaIds: [], paginasIds: [] };
    }

    const elegidas = seleccionarPaginas(regionEfectiva, paginasWp, {
      cupo: faltan,
      excluir: yaPublicadas,
      publicacionesRecientes: cargaReciente,
      coberturaTotal,
    });
    if (elegidas.length === 0) {
      throw new Error(`Sin páginas elegibles con WordPress para la región "${region}"`);
    }

    // Una foto distinta por página, rotando el pool. Se baja cada URL una sola
    // vez aunque le toque a varias páginas.
    const pool = this.poolDeImagenes(noticia);
    if (pool.length === 0) {
      throw new Error('La noticia no tiene ninguna imagen para publicar');
    }
    const imagenPorUrl = new Map<string, string>();
    for (const url of pool.slice(0, elegidas.length)) {
      try {
        imagenPorUrl.set(url, await this.descargarImagen(url));
      } catch (error: any) {
        this.logger.warn(`No se pudo bajar la imagen ${url}: ${error?.message ?? error}`);
      }
    }
    if (imagenPorUrl.size === 0) {
      throw new Error('Ninguna imagen de la noticia se pudo descargar');
    }
    const imagenesUsables = [...imagenPorUrl.values()];

    // Prioridad de categoría: la de la fuente (estampada al extraer, p.ej.
    // Diez → 'deportes'), después la clasificada por la IA (que el pipeline
    // también guarda en categoria_slug), y recién ahí la global de la
    // instalación.
    const categoriaSlug =
      noticia.categoria_slug ??
      this.configService.get<string>('NOTICIAS_WP_CATEGORIA_SLUG') ??
      'noticias';

    // Una nota POR página, cada una con redacción propia: el mismo texto
    // idéntico replicado en varios sitios de la propia red es contenido
    // duplicado a ojos de los buscadores. Si la redacción propia falla, esa
    // página cae a la reescritura base (nunca se pierde la publicación por
    // un blip de OpenAI); si crear() falla para una página, las demás siguen.
    // En paralelo acotado: en serie esto era el cuello de botella del pipeline.
    const resultados = await this.mapConConcurrencia(
      elegidas,
      CONCURRENCIA_PAGINAS,
      async (pagina, indice) => {
        let titulo = noticia.titulo_reescrito!;
        let cuerpo = noticia.cuerpo_reescrito!;
        let extracto: string | undefined;
        // Solo se llenan si la redacción propia funcionó: el texto de respaldo
        // (cuerpo_reescrito) es plano y no tiene formato que ofrecer.
        let cuerpoHtml: string | undefined;
        let extractoHtml: string | undefined;
        try {
          const propia = await this.iaService.redactarParaPagina(
            noticia.titulo_original ?? titulo,
            noticia.cuerpo_original ?? cuerpo,
            { nombre: pagina.nombre, linea_editorial: pagina.linea_editorial, publico: pagina.publico },
          );
          titulo = propia.titulo;
          cuerpo = propia.cuerpo;
          cuerpoHtml = propia.cuerpoHtml || undefined;
          extracto = propia.bajada || undefined;
          extractoHtml = propia.bajadaHtml || undefined;
        } catch (error: any) {
          this.logger.warn(
            `Redacción propia para "${pagina.nombre}" falló, usando la reescritura base: ${error?.message ?? error}`,
          );
        }
        try {
          const nota = await this.notasPrensaService.crear({
            usuarioId: String(usuario._id),
            titulo,
            cuerpo,
            cuerpoHtml,
            extracto,
            extractoHtml,
            imagenesPaths: [imagenesUsables[indice % imagenesUsables.length]],
            categoriaSlug,
            paginasIds: [String(pagina._id)],
            origen: 'scraper',
          });
          return { notaId: String(nota.id), paginaId: String(pagina._id) };
        } catch (error: any) {
          this.logger.error(
            `Crear nota para "${pagina.nombre}" falló — la noticia sigue con las demás páginas: ${error?.message ?? error}`,
          );
          return null;
        }
      },
    );

    const exitosos = resultados.filter((r): r is { notaId: string; paginaId: string } => r !== null);
    if (exitosos.length === 0) {
      throw new Error('Ninguna página aceptó la nota — todas las creaciones fallaron');
    }
    this.logger.log(
      `Noticia ${noticia._id}: cobertura ${noticia.cobertura_medios} → alcance ${alcance}, ` +
        `${exitosos.length} páginas nuevas, ${imagenesUsables.length} foto(s) distintas`,
    );
    return {
      notasPrensaIds: exitosos.map((r) => r.notaId),
      paginasIds: exitosos.map((r) => r.paginaId),
    };
  }
}
