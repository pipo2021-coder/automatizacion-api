import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Fuente, FuenteDocument } from '../fuentes/fuente.schema';
import { Noticia } from '../noticias/noticia.schema';
import { HttpFetcher } from './http-fetcher.service';
import { ItemListado } from './listado.types';
import { parseSitemapNews } from './parse-sitemap-news';
import { parseRss } from './parse-rss';
import { parseWpJson } from './parse-wp-json';
import { parseHtmlPortada } from './parse-html-portada';
import { extraerArticulo } from './articulo-extractor';

const sleep = (ms: number) => new Promise((resolver) => setTimeout(resolver, ms));

// A partir de cuántas noticias compartiendo la MISMA imagen se sospecha que es
// un placeholder del sitio. No se descarta la noticia: una foto real reusada
// en varias notas es legítima (El Deber tiene un caso de 5). Solo se avisa,
// para poder sumar el patrón a esImagenGenerica si resulta ser un default.
const REPETICIONES_IMAGEN_SOSPECHOSA = 5;

@Injectable()
export class IngestaService {
  private readonly logger = new Logger(IngestaService.name);
  // Guard de solapamiento: si una corrida tarda más que el intervalo del
  // cron, la siguiente se saltea en vez de duplicar requests a los medios.
  private corriendo = false;

  constructor(
    @InjectModel(Fuente.name) private readonly fuenteModel: Model<Fuente>,
    @InjectModel(Noticia.name) private readonly noticiaModel: Model<Noticia>,
    private readonly fetcher: HttpFetcher,
    private readonly configService: ConfigService,
  ) {}

  private get delayMs(): number {
    return Number(this.configService.get('SCRAPE_DELAY_MS') ?? 750);
  }

  private get maxPorCorrida(): number {
    return Number(this.configService.get('SCRAPE_MAX_POR_CORRIDA') ?? 30);
  }

  // Solo se ingiere lo publicado dentro de esta ventana. Sin ella, el listado
  // de una fuente (sobre todo un sitemap-news, que trae cientos de URLs) se
  // consume de a maxPorCorrida por corrida durante horas, metiendo miles de
  // noticias viejas: medido en producción el 2026-07-29, ~870 noticias/hora
  // entrando contra ~46/hora publicándose. El tope por corrida NO es un
  // sustituto — solo reparte esa avalancha en el tiempo.
  private get ventanaHoras(): number {
    const crudo = Number(this.configService.get('SCRAPE_VENTANA_HORAS'));
    return Number.isFinite(crudo) && crudo > 0 ? crudo : 6;
  }

  private get corteVentana(): Date {
    return new Date(Date.now() - this.ventanaHoras * 3600_000);
  }

  async obtenerListado(fuente: Fuente): Promise<ItemListado[]> {
    switch (fuente.estrategia) {
      case 'sitemap-news':
        return parseSitemapNews(await this.fetcher.getTexto(fuente.url_listado));
      case 'rss':
        return parseRss(await this.fetcher.getTexto(fuente.url_listado));
      case 'wp-json':
        return parseWpJson(await this.fetcher.getJson(fuente.url_listado));
      case 'html':
        return parseHtmlPortada(await this.fetcher.getTexto(fuente.url_listado), fuente.url_base);
    }
  }

  // Bookkeeping (ultima_corrida/ultimo_error) compartido por las dos formas
  // de disparar una corrida — el sweep periódico (correrTodas) y el trigger
  // manual (FuentesController.correr, vía /fuentes/:id/correr) —, para que
  // GET /fuentes (y su proxy admin en orchestrator) siempre refleje la
  // última corrida real sin importar quién la disparó.
  async correrFuenteYRegistrar(
    fuente: FuenteDocument,
  ): Promise<{ nuevas: number; errores: number; descartadas: number }> {
    const resultado = await this.correrFuente(fuente);
    fuente.ultima_corrida = new Date();
    fuente.ultimo_error = undefined;
    await fuente.save();
    return resultado;
  }

  async correrFuente(
    fuente: FuenteDocument,
  ): Promise<{ nuevas: number; errores: number; descartadas: number }> {
    const items = await this.obtenerListado(fuente);
    const urls = items.map((i) => i.url);
    const existentes = new Set(
      (await this.noticiaModel.find({ url: { $in: urls } }).select('url').lean()).map((n) => n.url),
    );
    const corte = this.corteVentana;
    // Etapa 1 del filtro de ventana, ANTES de bajar nada: sitemap-news, rss y
    // wp-json traen la fecha exacta en el listado; html la trae por path, con
    // granularidad de día (cota superior, ver parse-html-portada). Un item sin
    // fecha pasa — no se puede saber todavía, lo resuelve la etapa 2.
    const recientes = items.filter(
      (i) => !existentes.has(i.url) && (!i.fecha || i.fecha >= corte),
    );
    // El tope se aplica DESPUÉS de la ventana, para que el presupuesto de la
    // corrida se gaste en lo nuevo y no en lo viejo.
    const nuevas = recientes.slice(0, this.maxPorCorrida);

    let extraidas = 0;
    let errores = 0;
    let descartadas = 0;
    for (const item of nuevas) {
      await sleep(this.delayMs);
      try {
        const html = await this.fetcher.getTexto(item.url);
        const articulo = extraerArticulo(html, item.url);
        // Etapa 2: con la fecha real de los meta tags ya se puede cortar por
        // hora. Se registra la URL como 'descartada' para no volver a bajarla
        // en cada corrida (mismo criterio que 'error_extraccion').
        const fechaReal = articulo.fecha ?? item.fecha;
        if (fechaReal && fechaReal < corte) {
          await this.noticiaModel
            .create({
              url: item.url,
              fuente_id: fuente._id,
              estado: 'descartada',
              fecha_original: fechaReal,
              error_message: `Fuera de la ventana de ${this.ventanaHoras}h`,
            })
            .catch(() => undefined);
          descartadas++;
          continue;
        }
        const repeticiones = await this.noticiaModel.countDocuments({
          imagen_url: articulo.imagenUrl,
        });
        if (repeticiones >= REPETICIONES_IMAGEN_SOSPECHOSA) {
          // Red de seguridad para placeholders de URL opaca que ningún patrón
          // puede ver (getogimage de Unitel entró 26 veces mientras esto era
          // solo un warn): la MISMA imagen exacta en tantas notas distintas no
          // es una foto de la noticia. Se registra como descartada para no
          // re-descubrir la URL en cada corrida.
          this.logger.warn(
            `${fuente.nombre}: la imagen ${articulo.imagenUrl} ya se usó en ${repeticiones} noticias — placeholder del sitio, artículo descartado`,
          );
          await this.noticiaModel
            .create({
              url: item.url,
              fuente_id: fuente._id,
              estado: 'descartada',
              error_message: `og:image repetida en ${repeticiones} noticias — placeholder del sitio`,
            })
            .catch(() => undefined);
          descartadas++;
          continue;
        }
        await this.noticiaModel.create({
          url: item.url,
          fuente_id: fuente._id,
          titulo_original: articulo.titulo,
          cuerpo_original: articulo.cuerpo,
          imagen_url: articulo.imagenUrl,
          fecha_original: articulo.fecha ?? item.fecha,
          estado: 'extraida',
          // La categoría y la región viajan con la noticia (no con la fuente)
          // para que el orchestrator no necesite conocer la colección fuentes.
          categoria_slug: fuente.categoria_slug,
          region_fuente: fuente.region,
        });
        extraidas++;
      } catch (error: any) {
        // Carrera con otra corrida (índice único de url): la noticia ya está, no es error.
        if (error?.code === 11000) continue;
        // Se registra la URL fallida para que no se re-descubra en cada corrida.
        await this.noticiaModel
          .create({
            url: item.url,
            fuente_id: fuente._id,
            estado: 'error_extraccion',
            error_message: String(error?.message ?? error).slice(0, 500),
          })
          .catch(() => undefined);
        errores++;
      }
    }
    return { nuevas: extraidas, errores, descartadas };
  }

  async correrTodas(): Promise<void> {
    if (this.corriendo) {
      this.logger.warn('Corrida anterior todavía en curso — se saltea esta');
      return;
    }
    this.corriendo = true;
    try {
      const fuentes = await this.fuenteModel.find({ activa: true });
      for (const fuente of fuentes) {
        try {
          const resultado = await this.correrFuenteYRegistrar(fuente);
          this.logger.log(
            `${fuente.nombre}: ${resultado.nuevas} nuevas, ${resultado.descartadas} fuera de ventana, ${resultado.errores} errores`,
          );
        } catch (error: any) {
          // Una fuente rota (sitemap movido, sitio caído) nunca frena a las demás.
          fuente.ultimo_error = String(error?.message ?? error).slice(0, 500);
          this.logger.error(`${fuente.nombre}: ${fuente.ultimo_error}`);
          await fuente.save();
        }
      }
    } finally {
      this.corriendo = false;
    }
  }
}
