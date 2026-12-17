import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { CATEGORIAS_NOTICIA, CategoriaNoticia } from '../trabajos/categorias-noticia';
import { GlosarioBolivianoService } from './glosario-boliviano.service';

export type TonoGeneracion = 'serio' | 'informal';

// Estas llamadas corrían en `gpt-4o` desde el día uno, y eran el único lugar
// del proyecto que no usaba un modelo mini: 261 llamadas por semana (medido en
// producción el 2026-08-27) se llevaban ~el 70% de la factura de OpenAI, porque
// gpt-4o cuesta 16,7x más que mini por token en ambos lados. La tarea
// —reescribir un caption ya redactado ajustándolo al tono de cada página— no
// necesita el modelo grande. Configurable por si la calidad de los captions
// pide volver: alcanza con `OPENAI_MODEL_TEXTOS=gpt-4o` en el .env, sin deploy
// de código.
// OJO al elegir un modelo acá: la familia gpt-5 (nano incluido) RECHAZA
// `temperature` distinta de 1 (400 "Unsupported value") y gasta cientos de
// tokens de razonamiento por respuesta, así que para textos cortos sale MÁS
// cara que mini. Verificado contra la API real, no asumido.
const MODELO_DEFAULT = 'gpt-4o-mini';

export interface PaginaParaGenerar {
  paginaId: string;
  nombre: string;
  linea_editorial?: string;
  publico?: string;
  region?: string;
  plataformas: ('facebook' | 'instagram')[];
}

export interface TextoGenerado {
  paginaId: string;
  plataforma: 'facebook' | 'instagram';
  titulo: string;
  subtitulo: string;
}

export interface FaltanteGeneracion {
  paginaId: string;
  plataforma: string;
}

export interface GeneracionResultado {
  categoria?: CategoriaNoticia;
  generados: TextoGenerado[];
  faltantes: FaltanteGeneracion[];
}

export interface DestinoParaCaption {
  destinoId: string;
  paginaNombre: string;
  lineaEditorial?: string;
  publico?: string;
  region?: string;
  plataforma: 'facebook' | 'instagram';
}

export interface CaptionGenerado {
  destinoId: string;
  caption: string;
}

export interface GeneracionCaptionResultado {
  generados: CaptionGenerado[];
  faltantes: string[];
}

export class TextosIaClientError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
  }
}

// Forma que espera el SDK para `response_format: json_schema`.
interface EsquemaJson {
  name: string;
  strict: true;
  schema: Record<string, unknown>;
}

interface RespuestaIaTexto {
  paginaId?: string;
  plataforma?: string;
  titulo?: string;
  subtitulo?: string;
}

interface RespuestaIaVariante {
  destinoId?: string;
  caption?: string;
}

function esCategoriaValida(
  valor: string | undefined,
): valor is CategoriaNoticia {
  return CATEGORIAS_NOTICIA.includes(valor as CategoriaNoticia);
}

const INSTRUCCION_TONO_INFORMAL =
  'Cuando se te da la región (un departamento de Bolivia — La Paz, El Alto, ' +
  'Santa Cruz, Cochabamba, Oruro, Potosí, Chuquisaca, Tarija, Beni o Pando), ' +
  'adaptá el acento y la jerga real de esa región (por ejemplo: camba en ' +
  'Santa Cruz, paceño/con influencia aymara en La Paz y El Alto, valluno/con ' +
  'influencia quechua en Cochabamba) de forma sutil — nunca forzada ni ' +
  'caricaturesca, y siempre entendible para cualquier lector boliviano. Sin ' +
  'región, usá español boliviano informal. Se te da además una lista de ' +
  'vocabulario boliviano real de referencia — usalo solo si alguna palabra ' +
  'encaja naturalmente, nunca la fuerces ni la uses si suena rara en el ' +
  'contexto.';

const INSTRUCCION_TONO_SERIO =
  'Mantené siempre un tono neutral, formal y profesional: español boliviano ' +
  'estándar, sin modismos, sin jerga regional y sin coloquialismos, aunque ' +
  'se te dé la región de la página. Como lo escribiría un medio de ' +
  'comunicación serio.';

@Injectable()
export class TextosIaService {
  private readonly logger = new Logger(TextosIaService.name);
  private readonly openai: OpenAI;

  constructor(
    private readonly configService: ConfigService,
    private readonly glosarioBolivianoService: GlosarioBolivianoService,
  ) {
    this.openai = new OpenAI({
      apiKey: this.configService.get<string>('OPENAI_API_KEY'),
    });
  }

  private get modelo(): string {
    return this.configService.get<string>('OPENAI_MODEL_TEXTOS') ?? MODELO_DEFAULT;
  }

  async generar(
    contexto: string,
    paginas: PaginaParaGenerar[],
    tono: TonoGeneracion = 'informal',
  ): Promise<GeneracionResultado> {
    const prompt = this.armarPrompt(contexto, paginas, tono);

    let rawContent: string;
    try {
      const response = await this.openai.chat.completions.create({
        model: this.modelo,
        messages: [
          {
            role: 'system',
            content:
              'Sos un editor de redes sociales para medios de noticias bolivianos. ' +
              'Generás títulos y bajadas cortos, directos, sin clickbait engañoso, ' +
              'ajustados al tono de cada página cuando se te da su línea editorial y ' +
              'público. ' +
              (tono === 'serio' ? INSTRUCCION_TONO_SERIO : INSTRUCCION_TONO_INFORMAL),
          },
          { role: 'user', content: prompt },
        ],
        temperature: 0.5,
        response_format: { type: 'json_schema', json_schema: this.esquemaTextos() },
      });
      rawContent = response.choices[0].message.content ?? '';
    } catch (error) {
      const statusCode =
        typeof error === 'object' && error !== null && 'status' in error
          ? Number((error as { status: unknown }).status)
          : 500;
      this.logger.error(
        `Falló la llamada a OpenAI: ${(error as Error).message}`,
      );
      throw new TextosIaClientError(
        'No se pudo generar los textos con IA.',
        Number.isFinite(statusCode) ? statusCode : 500,
      );
    }

    return this.procesarRespuesta(rawContent, paginas);
  }

  async generarVariacionesCaption(
    captionBase: string,
    contexto: string | undefined,
    destinos: DestinoParaCaption[],
    tono: TonoGeneracion = 'informal',
  ): Promise<GeneracionCaptionResultado> {
    const prompt = this.armarPromptCaption(captionBase, contexto, destinos, tono);

    let rawContent: string;
    try {
      const response = await this.openai.chat.completions.create(
        {
          model: this.modelo,
          messages: [
            {
              role: 'system',
              content:
                'Sos un editor de redes sociales para medios de noticias bolivianos. ' +
                'Te dan un caption base ya escrito y una lista de destinos (página + red ' +
                'social). Para cada destino reescribís el MISMO mensaje de fondo — igual ' +
                'información y sentido, palabras distintas — sin inventar nada que no esté ' +
                'en el caption base, ajustando el tono típico de cada red: Facebook admite ' +
                'más texto y contexto, Instagram va más corto y directo. ' +
                (tono === 'serio' ? INSTRUCCION_TONO_SERIO : INSTRUCCION_TONO_INFORMAL),
            },
            { role: 'user', content: prompt },
          ],
          temperature: 0.5,
          response_format: { type: 'json_schema', json_schema: this.esquemaVariantes() },
        },
        { timeout: 30_000 },
      );
      rawContent = response.choices[0].message.content ?? '';
    } catch (error) {
      const statusCode =
        typeof error === 'object' && error !== null && 'status' in error
          ? Number((error as { status: unknown }).status)
          : 500;
      this.logger.error(
        `Falló la llamada a OpenAI (caption masivo): ${(error as Error).message}`,
      );
      throw new TextosIaClientError(
        'No se pudo generar las variantes de caption con IA.',
        Number.isFinite(statusCode) ? statusCode : 500,
      );
    }

    return this.procesarRespuestaCaption(rawContent, destinos);
  }

  private armarPromptCaption(
    captionBase: string,
    contexto: string | undefined,
    destinos: DestinoParaCaption[],
    tono: TonoGeneracion,
  ): string {
    const destinosDescritos = destinos
      .map((destino) => {
        const metadata = [
          destino.lineaEditorial && `línea editorial: ${destino.lineaEditorial}`,
          destino.publico && `público: ${destino.publico}`,
          destino.region && `región: ${destino.region}`,
        ]
          .filter(Boolean)
          .join(', ');
        return (
          `- destinoId: "${destino.destinoId}", página: "${destino.paginaNombre}"` +
          (metadata ? ` (${metadata})` : '') +
          `, red: "${destino.plataforma}"`
        );
      })
      .join('\n');

    const glosario =
      tono === 'informal'
        ? `\n\nVocabulario boliviano de referencia (opcional — usalo solo si encaja ` +
          `naturalmente, no lo fuerces):\n${this.glosarioBolivianoService.muestraGlosarioBoliviano(destinos.map((d) => d.region))}`
        : '';

    return (
      `Caption base a reescribir:\n${captionBase}\n\n` +
      (contexto ? `Contexto de la noticia:\n${contexto}\n\n` : '') +
      `Destinos para los que generar una variante (uno por cada destino listado):\n` +
      `${destinosDescritos}` +
      glosario +
      '\n\nDevolvé un JSON con esta forma exacta: ' +
      '{ "variantes": [ { "destinoId": string, "caption": string }, ... ] } ' +
      '— un elemento por cada destinoId pedido arriba, en el mismo orden.'
    );
  }

  private procesarRespuestaCaption(
    rawContent: string,
    destinos: DestinoParaCaption[],
  ): GeneracionCaptionResultado {
    let parsed: { variantes?: RespuestaIaVariante[] };
    try {
      parsed = JSON.parse(rawContent) as { variantes?: RespuestaIaVariante[] };
    } catch {
      this.logger.error(
        `La IA no devolvió JSON válido (caption masivo). Respuesta cruda: ${rawContent}`,
      );
      parsed = { variantes: [] };
    }

    const variantes = Array.isArray(parsed.variantes) ? parsed.variantes : [];
    const porDestinoId = new Map<string, RespuestaIaVariante>();
    for (const variante of variantes) {
      if (variante.destinoId) {
        porDestinoId.set(variante.destinoId, variante);
      }
    }

    const generados: CaptionGenerado[] = [];
    const faltantes: string[] = [];

    for (const destino of destinos) {
      const variante = porDestinoId.get(destino.destinoId);
      if (variante?.caption) {
        generados.push({ destinoId: destino.destinoId, caption: variante.caption });
      } else {
        faltantes.push(destino.destinoId);
      }
    }

    return { generados, faltantes };
  }

  private armarPrompt(
    contexto: string,
    paginas: PaginaParaGenerar[],
    tono: TonoGeneracion,
  ): string {
    const paginasDescritas = paginas
      .map((pagina) => {
        const metadata = [
          pagina.linea_editorial && `línea editorial: ${pagina.linea_editorial}`,
          pagina.publico && `público: ${pagina.publico}`,
          pagina.region && `región: ${pagina.region}`,
        ]
          .filter(Boolean)
          .join(', ');
        return (
          `- paginaId: "${pagina.paginaId}", nombre: "${pagina.nombre}"` +
          (metadata ? ` (${metadata})` : '') +
          `, redes: [${pagina.plataformas.map((p) => `"${p}"`).join(', ')}]`
        );
      })
      .join('\n');

    const glosario =
      tono === 'informal'
        ? `\n\nVocabulario boliviano de referencia (opcional — usalo solo si encaja ` +
          `naturalmente, no lo fuerces):\n${this.glosarioBolivianoService.muestraGlosarioBoliviano(paginas.map((p) => p.region))}`
        : '';

    return (
      `Contexto de la noticia:\n${contexto}\n\n` +
      `Categoría de la noticia: elegí UNA de esta lista exacta (copiá el texto tal cual, ` +
      `sin traducir ni inventar otra): ${CATEGORIAS_NOTICIA.join(', ')}.\n\n` +
      `Páginas y redes para las que generar título+subtítulo (una combinación por cada ` +
      `red listada de cada página):\n${paginasDescritas}` +
      glosario +
      '\n\nDevolvé un JSON con esta forma exacta: ' +
      '{ "categoria": string (una de la lista de arriba), "textos": [ { "paginaId": string, ' +
      '"plataforma": "facebook"|"instagram", "titulo": string, "subtitulo": string }, ... ] } ' +
      '— un elemento en "textos" por cada combinación página+red pedida arriba, en el mismo orden.'
    );
  }

  // Esquemas ESTRICTOS: la API rechaza una respuesta con otra forma en vez de
  // devolverla. Los dos parseos de acá descartan en silencio los ítems sin
  // `paginaId`/`plataforma` o sin `destinoId` — con el esquema, esos ítems no
  // pueden llegar incompletos, así que la página deja de quedarse sin texto
  // por una respuesta mal armada.
  private esquemaTextos(): EsquemaJson {
    return {
      name: 'textos_por_pagina',
      strict: true,
      schema: {
        type: 'object',
        properties: {
          categoria: { type: 'string', enum: [...CATEGORIAS_NOTICIA] },
          textos: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                paginaId: { type: 'string' },
                plataforma: { type: 'string', enum: ['facebook', 'instagram'] },
                titulo: { type: 'string' },
                subtitulo: { type: 'string' },
              },
              required: ['paginaId', 'plataforma', 'titulo', 'subtitulo'],
              additionalProperties: false,
            },
          },
        },
        required: ['categoria', 'textos'],
        additionalProperties: false,
      },
    };
  }

  private esquemaVariantes(): EsquemaJson {
    return {
      name: 'variantes_de_caption',
      strict: true,
      schema: {
        type: 'object',
        properties: {
          variantes: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                destinoId: { type: 'string' },
                caption: { type: 'string' },
              },
              required: ['destinoId', 'caption'],
              additionalProperties: false,
            },
          },
        },
        required: ['variantes'],
        additionalProperties: false,
      },
    };
  }

  private procesarRespuesta(
    rawContent: string,
    paginas: PaginaParaGenerar[],
  ): GeneracionResultado {
    let parsed: { categoria?: string; textos?: RespuestaIaTexto[] };
    try {
      parsed = JSON.parse(rawContent) as {
        categoria?: string;
        textos?: RespuestaIaTexto[];
      };
    } catch {
      this.logger.error(
        `La IA no devolvió JSON válido. Respuesta cruda: ${rawContent}`,
      );
      parsed = { textos: [] };
    }

    const categoria = esCategoriaValida(parsed.categoria)
      ? parsed.categoria
      : undefined;

    const textos = Array.isArray(parsed.textos) ? parsed.textos : [];
    const porClave = new Map<string, RespuestaIaTexto>();
    for (const texto of textos) {
      if (texto.paginaId && texto.plataforma) {
        porClave.set(`${texto.paginaId}:${texto.plataforma}`, texto);
      }
    }

    const generados: TextoGenerado[] = [];
    const faltantes: FaltanteGeneracion[] = [];

    for (const pagina of paginas) {
      for (const plataforma of pagina.plataformas) {
        const clave = `${pagina.paginaId}:${plataforma}`;
        const texto = porClave.get(clave);
        if (texto?.titulo && texto?.subtitulo) {
          generados.push({
            paginaId: pagina.paginaId,
            plataforma,
            titulo: texto.titulo,
            subtitulo: texto.subtitulo,
          });
        } else {
          faltantes.push({ paginaId: pagina.paginaId, plataforma });
        }
      }
    }

    return { categoria, generados, faltantes };
  }
}
