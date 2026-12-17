import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { NotaPrensa, NotaPrensaDocument } from '../notas-prensa/nota-prensa.schema';
import { Pagina, PaginaDocument } from '../paginas/pagina.schema';
import { fechaDeHoy } from '../portadas/fecha.util';
import { Portada, PortadaDocument, PortadaEstado } from '../portadas/portada.schema';

// Lo que DORI (el copanelista de IA, otro proyecto) lee de las portadas: las
// notas que más medios eligieron para su portada del día. SOLO LECTURA: nada
// acá escribe en Mongo ni dispara generación, rearmado o envío.

export const MAX_NOTAS = 10;
export const MAX_TITULO = 200;
export const MAX_EXTRACTO = 300;
export const MAX_MEDIOS_POR_NOTA = 20;
export const MAX_NOTAS_POR_REGION = 5;

// 'error' queda afuera: esa portada no salió, o salió otra edición después.
const ESTADOS_VIGENTES: PortadaEstado[] = ['generada', 'enviada'];

export interface NotaParaDori {
  titulo: string;
  extracto: string;
  en_portadas: number;
  medios: string[];
}

export interface NotaDeRegion {
  titulo: string;
  en_portadas: number;
}

export interface RegionParaDori {
  region: string;
  medios: number;
  notas: NotaDeRegion[];
}

export interface PortadasHoyDori {
  fecha: string;
  medios: number;
  notas: NotaParaDori[];
  // Desglose por Pagina.region. Los medios sin región no aparecen acá, pero
  // siguen contando en `medios` y `notas` (el resumen nacional).
  regiones: RegionParaDori[];
}

interface PortadaLean {
  pagina_id: Types.ObjectId;
  numero_edicion: number;
  notas: Array<{ nota_prensa_id: Types.ObjectId; posicion: number }>;
}

interface PaginaLean {
  nombre: string;
  region?: string;
}

interface Agrupada {
  notaId: string;
  paginaIds: Set<string>;
  mejorPosicion: number;
}

// Espacios colapsados: el cuerpo trae saltos de párrafo que en una línea de
// contexto para una IA no aportan nada.
function limpiar(texto: string | undefined): string {
  return (texto ?? '').replace(/\s+/g, ' ').trim();
}

// Recorta en un límite de palabra (si no queda demasiado corto) y marca el
// corte con "…". El resultado nunca pasa de `max`, contando el "…".
function recortar(texto: string, max: number): string {
  if (texto.length <= max) {
    return texto;
  }
  const corte = texto.slice(0, max - 1);
  const ultimoEspacio = corte.lastIndexOf(' ');
  const base = ultimoEspacio > max * 0.6 ? corte.slice(0, ultimoEspacio) : corte;
  return `${base.trimEnd()}…`;
}

@Injectable()
export class DoriPortadasService {
  constructor(
    @InjectModel(Portada.name) private readonly portadaModel: Model<PortadaDocument>,
    @InjectModel(NotaPrensa.name) private readonly notaPrensaModel: Model<NotaPrensaDocument>,
    @InjectModel(Pagina.name) private readonly paginaModel: Model<PaginaDocument>,
  ) {}

  async portadasHoy(ahora: Date = new Date()): Promise<PortadasHoyDori> {
    const hoy = fechaDeHoy(ahora);
    const fecha = await this.fechaConPortadas(hoy);
    if (!fecha) {
      return { fecha: hoy, medios: 0, notas: [], regiones: [] };
    }

    const portadas = this.edicionMasAltaPorMedio(
      await this.portadaModel
        .find({ fecha, estado: { $in: ESTADOS_VIGENTES } })
        .select('pagina_id numero_edicion notas')
        .lean<PortadaLean[]>()
        .exec(),
    );

    const ordenadas = this.agrupar(portadas).sort(
      (a, b) =>
        b.paginaIds.size - a.paginaIds.size ||
        a.mejorPosicion - b.mejorPosicion ||
        a.notaId.localeCompare(b.notaId),
    );

    const notas = await this.notaPrensaModel
      .find({ _id: { $in: ordenadas.map((n) => new Types.ObjectId(n.notaId)) } })
      .select('titulo extracto cuerpo')
      .lean<Array<{ _id: Types.ObjectId; titulo?: string; extracto?: string; cuerpo?: string }>>()
      .exec();
    const notasPorId = new Map(notas.map((n) => [n._id.toString(), n]));

    // Una nota borrada después de salir en portada se saltea: el top se
    // completa con la siguiente.
    const elegidas = ordenadas.filter((n) => notasPorId.has(n.notaId)).slice(0, MAX_NOTAS);
    const paginas = await this.paginasPorId(portadas.map((p) => p.pagina_id.toString()));

    return {
      fecha,
      medios: portadas.length,
      notas: elegidas.map((n) => {
        const nota = notasPorId.get(n.notaId)!;
        return {
          titulo: recortar(limpiar(nota.titulo), MAX_TITULO),
          extracto: recortar(limpiar(nota.extracto || nota.cuerpo), MAX_EXTRACTO),
          en_portadas: n.paginaIds.size,
          medios: [...n.paginaIds]
            .map((id) => paginas.get(id)?.nombre)
            .filter((nombre): nombre is string => Boolean(nombre))
            .sort((a, b) => a.localeCompare(b, 'es'))
            .slice(0, MAX_MEDIOS_POR_NOTA),
        };
      }),
      regiones: this.regiones(portadas, paginas, notasPorId),
    };
  }

  // Mismas portadas que el resumen (misma fecha, edición más alta por medio),
  // partidas por la región de su página. Dentro de una región manda la mejor
  // posición —qué abrió cada medio— y a igualdad, en cuántas portadas salió.
  private regiones(
    portadas: PortadaLean[],
    paginas: Map<string, PaginaLean>,
    notasPorId: Map<string, { titulo?: string }>,
  ): RegionParaDori[] {
    const porRegion = new Map<string, PortadaLean[]>();
    for (const portada of portadas) {
      const region = paginas.get(portada.pagina_id.toString())?.region;
      if (!region) {
        continue;
      }
      porRegion.set(region, [...(porRegion.get(region) ?? []), portada]);
    }

    return [...porRegion.entries()]
      .map(([region, deLaRegion]) => ({
        region,
        medios: deLaRegion.length,
        notas: this.agrupar(deLaRegion)
          .filter((n) => notasPorId.has(n.notaId))
          .sort(
            (a, b) =>
              a.mejorPosicion - b.mejorPosicion ||
              b.paginaIds.size - a.paginaIds.size ||
              a.notaId.localeCompare(b.notaId),
          )
          .slice(0, MAX_NOTAS_POR_REGION)
          .map((n) => ({
            titulo: recortar(limpiar(notasPorId.get(n.notaId)!.titulo), MAX_TITULO),
            en_portadas: n.paginaIds.size,
          })),
      }))
      .sort((a, b) => b.medios - a.medios || a.region.localeCompare(b.region, 'es'));
  }

  // Hoy si hay; si no, la fecha más reciente ANTERIOR. Nunca una posterior:
  // la edición de mañana se arma a las 21:00 de hoy y todavía no salió.
  private async fechaConPortadas(hoy: string): Promise<string | null> {
    const deHoy = await this.portadaModel
      .findOne({ fecha: hoy, estado: { $in: ESTADOS_VIGENTES } })
      .select('fecha')
      .lean<{ fecha: string }>()
      .exec();
    if (deHoy) {
      return hoy;
    }
    const anterior = await this.portadaModel
      .findOne({ fecha: { $lt: hoy }, estado: { $in: ESTADOS_VIGENTES } })
      .sort({ fecha: -1 })
      .select('fecha')
      .lean<{ fecha: string }>()
      .exec();
    return anterior?.fecha ?? null;
  }

  // Un `forzar=true` manual puede dejar dos ediciones del mismo medio el
  // mismo día: vale la última.
  private edicionMasAltaPorMedio(portadas: PortadaLean[]): PortadaLean[] {
    const porMedio = new Map<string, PortadaLean>();
    for (const portada of portadas) {
      const clave = portada.pagina_id.toString();
      const actual = porMedio.get(clave);
      if (!actual || portada.numero_edicion > actual.numero_edicion) {
        porMedio.set(clave, portada);
      }
    }
    return [...porMedio.values()];
  }

  private agrupar(portadas: PortadaLean[]): Agrupada[] {
    const porNota = new Map<string, Agrupada>();
    for (const portada of portadas) {
      const medio = portada.pagina_id.toString();
      for (const { nota_prensa_id, posicion } of portada.notas ?? []) {
        const notaId = nota_prensa_id.toString();
        const grupo = porNota.get(notaId) ?? {
          notaId,
          paginaIds: new Set<string>(),
          mejorPosicion: posicion,
        };
        grupo.paginaIds.add(medio);
        grupo.mejorPosicion = Math.min(grupo.mejorPosicion, posicion);
        porNota.set(notaId, grupo);
      }
    }
    return [...porNota.values()];
  }

  private async paginasPorId(ids: string[]): Promise<Map<string, PaginaLean>> {
    if (ids.length === 0) {
      return new Map();
    }
    const paginas = await this.paginaModel
      .find({ _id: { $in: [...new Set(ids)].map((id) => new Types.ObjectId(id)) } })
      .select('nombre region')
      .lean<Array<PaginaLean & { _id: Types.ObjectId }>>()
      .exec();
    return new Map(paginas.map((p) => [p._id.toString(), p]));
  }
}
