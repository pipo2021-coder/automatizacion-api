import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Pagina, PaginaDocument } from '../paginas/pagina.schema';
import { GaClient, PaginaVista, ParteDeTorta, PuntoDiario, TotalesSitio } from './ga-client';
import { PropiedadGa, PropiedadGaDocument } from './propiedad-ga.schema';
import { PublicacionesDelDiaService, PublicacionesPorOrigen } from './publicaciones-del-dia.service';
import {
  buscarDia,
  pendienteDiaria,
  proyeccionDeCierre,
  sumarEntre,
  variacion,
  Variacion,
} from './metricas';

export interface SitioDelReporte {
  nombre: string;
  paginaId: string;
  propertyId: string;
  // Cuántas notas se publicaron en ESTE sitio ese día, y de dónde salieron.
  // No viene de GA4 sino de nuestra base: permite leer el tráfico contra el
  // volumen publicado.
  publicaciones: PublicacionesPorOrigen;
  totales: TotalesSitio;
  usuarios: Variacion;
  // Contra el MISMO día de la semana pasada: comparar un lunes con un domingo
  // es la forma más fácil de leer una caída donde no la hay.
  usuariosVsSemana: Variacion;
  serie30: PuntoDiario[];
  topPaginas: PaginaVista[];
  canales: ParteDeTorta[];
  dispositivos: ParteDeTorta[];
  // Los siguientes se miden sobre 28 días, no sobre el día del reporte: un
  // patrón horario o una distribución de ciudades con los datos de una sola
  // jornada es ruido, no información.
  fuentes: ParteDeTorta[];
  paginasDeEntrada: ParteDeTorta[];
  ciudades: ParteDeTorta[];
  paises: ParteDeTorta[];
  porHora: ParteDeTorta[];
  porDiaDeSemana: ParteDeTorta[];
  nuevosVsRecurrentes: ParteDeTorta[];
  acumuladoMes: number;
  proyeccionMes: number | null;
  pendiente: number | null;
  error?: string;
}

export interface ReporteWeb {
  fecha: string;
  sitios: SitioDelReporte[];
  red: {
    usuarios: Variacion;
    usuariosVsSemana: Variacion;
    sesiones: Variacion;
    vistas: number;
    acumuladoMes: number;
    proyeccionMes: number | null;
    serie30: PuntoDiario[];
    topPaginas: Array<PaginaVista & { medio: string }>;
    canales: ParteDeTorta[];
    dispositivos: ParteDeTorta[];
    fuentes: ParteDeTorta[];
    ciudades: ParteDeTorta[];
    paises: ParteDeTorta[];
    porHora: ParteDeTorta[];
    porDiaDeSemana: ParteDeTorta[];
    nuevosVsRecurrentes: ParteDeTorta[];
    usuariosNuevos: number;
    tasaInteraccion: number;
    publicaciones: PublicacionesPorOrigen;
  };
  sinDatos: string[];
}

const TOP_POR_SITIO = 5;
const TOP_DE_RED = 10;

@Injectable()
export class AnaliticaService {
  private readonly logger = new Logger(AnaliticaService.name);

  constructor(
    private readonly gaClient: GaClient,
    private readonly publicacionesDelDia: PublicacionesDelDiaService,
    @InjectModel(PropiedadGa.name) private readonly propiedadModel: Model<PropiedadGaDocument>,
    @InjectModel(Pagina.name) private readonly paginaModel: Model<PaginaDocument>,
  ) {}

  // `hoy` se recibe en vez de leerse del reloj para que el reporte sea
  // reproducible: el mismo día pedido dos veces da el mismo PDF.
  async armarReporte(hoy: Date): Promise<ReporteWeb> {
    const ayer = sumarDias(hoy, -1);
    const anteayer = sumarDias(hoy, -2);
    const mismoDiaSemanaPasada = sumarDias(hoy, -8);
    const inicioMes = primerDiaDelMes(ayer);
    const desdeSerie = sumarDias(hoy, -31);
    const desdePatrones = sumarDias(hoy, -29);

    const propiedades = await this.propiedadesActivas();
    const publicaciones = await this.publicacionesDelDia.contar(iso(ayer));
    const sitios: SitioDelReporte[] = [];
    const sinDatos: string[] = [];

    for (const { nombre, propertyId, paginaId } of propiedades) {
      try {
        sitios.push(
          await this.armarSitio(nombre, propertyId, paginaId, publicaciones.porPagina.get(paginaId), {
            ayer: iso(ayer),
            anteayer: iso(anteayer),
            semanaPasada: iso(mismoDiaSemanaPasada),
            inicioMes: iso(inicioMes),
            desdeSerie: iso(desdeSerie),
            desdePatrones: iso(desdePatrones),
          }),
        );
      } catch (error) {
        // Un sitio con la propiedad mal configurada no puede dejar sin reporte
        // a los otros 19: se lista aparte, con el motivo, y el PDF sale igual.
        const motivo = error instanceof Error ? error.message : String(error);
        this.logger.warn(`Sin datos de "${nombre}" (${propertyId}): ${motivo}`);
        sinDatos.push(`${nombre}: ${motivo}`);
      }
    }

    sitios.sort((a, b) => b.totales.usuarios - a.totales.usuarios);
    return {
      fecha: iso(ayer),
      sitios,
      // El total de la red sale del conteo global, no de sumar los sitios: un
      // medio sin propiedad de GA4 igual publicó notas y tiene que contarse.
      red: { ...this.consolidar(sitios, ayer), publicaciones: sinMapa(publicaciones) },
      sinDatos,
    };
  }

  private async armarSitio(
    nombre: string,
    propertyId: string,
    paginaId: string,
    publicaciones: PublicacionesPorOrigen | undefined,
    fechas: {
      ayer: string;
      anteayer: string;
      semanaPasada: string;
      inicioMes: string;
      desdeSerie: string;
      desdePatrones: string;
    },
  ): Promise<SitioDelReporte> {
    const [
      totales,
      serie30,
      topPaginas,
      canales,
      dispositivos,
      fuentes,
      paginasDeEntrada,
      ciudades,
      paises,
      porHora,
      porDiaDeSemana,
      nuevosVsRecurrentes,
    ] = await Promise.all([
      this.gaClient.totales(propertyId, fechas.ayer, fechas.ayer),
      this.gaClient.serieDiaria(propertyId, fechas.desdeSerie, fechas.ayer),
      this.gaClient.topPaginas(propertyId, fechas.ayer, fechas.ayer, TOP_POR_SITIO),
      this.gaClient.canales(propertyId, fechas.ayer, fechas.ayer),
      this.gaClient.dispositivos(propertyId, fechas.ayer, fechas.ayer),
      this.gaClient.fuentes(propertyId, fechas.desdePatrones, fechas.ayer),
      this.gaClient.paginasDeEntrada(propertyId, fechas.desdePatrones, fechas.ayer),
      this.gaClient.ciudades(propertyId, fechas.desdePatrones, fechas.ayer),
      this.gaClient.paises(propertyId, fechas.desdePatrones, fechas.ayer),
      this.gaClient.porHora(propertyId, fechas.desdePatrones, fechas.ayer),
      this.gaClient.porDiaDeSemana(propertyId, fechas.desdePatrones, fechas.ayer),
      this.gaClient.nuevosVsRecurrentes(propertyId, fechas.desdePatrones, fechas.ayer),
    ]);

    // Anteayer y el mismo día de la semana pasada salen de la serie de 30 días
    // que ya se pidió: dos consultas menos por sitio, o 40 menos por corrida.
    const usuariosAnteayer = buscarDia(serie30, fechas.anteayer)?.usuarios ?? 0;
    const usuariosSemanaPasada = buscarDia(serie30, fechas.semanaPasada)?.usuarios ?? 0;
    const acumuladoMes = sumarEntre(serie30, fechas.inicioMes, fechas.ayer);
    const diaDelMes = Number(fechas.ayer.slice(8, 10));

    return {
      nombre,
      paginaId,
      propertyId,
      publicaciones: publicaciones ?? { automaticas: 0, manuales: 0, total: 0 },
      totales,
      usuarios: variacion(totales.usuarios, usuariosAnteayer),
      usuariosVsSemana: variacion(totales.usuarios, usuariosSemanaPasada),
      serie30,
      topPaginas,
      canales,
      dispositivos,
      fuentes,
      paginasDeEntrada,
      ciudades,
      paises,
      porHora,
      porDiaDeSemana,
      nuevosVsRecurrentes,
      acumuladoMes,
      proyeccionMes: proyeccionDeCierre(acumuladoMes, diaDelMes, diasDelMes(fechas.ayer)),
      pendiente: pendienteDiaria(serie30),
    };
  }

  // `publicaciones` lo agrega armarReporte con el conteo global, por eso queda
  // fuera de lo que devuelve este método.
  private consolidar(sitios: SitioDelReporte[], ayer: Date): Omit<ReporteWeb['red'], 'publicaciones'> {
    const sumar = (extraer: (s: SitioDelReporte) => number) =>
      sitios.reduce((acc, s) => acc + extraer(s), 0);

    const serie30 = this.serieDeRed(sitios);
    const acumuladoMes = sumar((s) => s.acumuladoMes);
    const diaDelMes = ayer.getUTCDate();

    return {
      usuarios: variacion(sumar((s) => s.totales.usuarios), sumar((s) => s.usuarios.anterior)),
      usuariosVsSemana: variacion(
        sumar((s) => s.totales.usuarios),
        sumar((s) => s.usuariosVsSemana.anterior),
      ),
      sesiones: variacion(sumar((s) => s.totales.sesiones), 0),
      vistas: sumar((s) => s.totales.vistas),
      acumuladoMes,
      proyeccionMes: proyeccionDeCierre(acumuladoMes, diaDelMes, diasDelMes(iso(ayer))),
      serie30,
      topPaginas: sitios
        .flatMap((s) => s.topPaginas.map((p) => ({ ...p, medio: s.nombre })))
        .sort((a, b) => b.vistas - a.vistas)
        .slice(0, TOP_DE_RED),
      canales: agrupar(sitios.flatMap((s) => s.canales)),
      dispositivos: agrupar(sitios.flatMap((s) => s.dispositivos)),
      fuentes: agrupar(sitios.flatMap((s) => s.fuentes)).slice(0, 10),
      ciudades: agrupar(sitios.flatMap((s) => s.ciudades)).slice(0, 12),
      paises: agrupar(sitios.flatMap((s) => s.paises)).slice(0, 6),
      // Hora y día vuelven a ordenarse por su valor tras agrupar: `agrupar`
      // ordena por sesiones y un eje horario desordenado no se lee.
      porHora: ordenarNumerico(agrupar(sitios.flatMap((s) => s.porHora))),
      porDiaDeSemana: ordenarNumerico(agrupar(sitios.flatMap((s) => s.porDiaDeSemana))),
      nuevosVsRecurrentes: agrupar(sitios.flatMap((s) => s.nuevosVsRecurrentes)),
      usuariosNuevos: sumar((s) => s.totales.usuariosNuevos),
      // Promedio ponderado por sesiones: promediar los 20 porcentajes a secas
      // le daría el mismo peso a un sitio de 3 sesiones que a uno de 300.
      tasaInteraccion: promedioPonderado(
        sitios.map((s) => [s.totales.tasaInteraccion, s.totales.sesiones]),
      ),
    };
  }

  private serieDeRed(sitios: SitioDelReporte[]): PuntoDiario[] {
    const porFecha = new Map<string, PuntoDiario>();
    for (const sitio of sitios) {
      for (const punto of sitio.serie30) {
        const previo = porFecha.get(punto.fecha);
        if (previo) {
          previo.usuarios += punto.usuarios;
          previo.sesiones += punto.sesiones;
        } else {
          porFecha.set(punto.fecha, { ...punto });
        }
      }
    }
    return [...porFecha.values()].sort((a, b) => a.fecha.localeCompare(b.fecha));
  }

  private async propiedadesActivas(): Promise<
    Array<{ nombre: string; propertyId: string; paginaId: string }>
  > {
    const propiedades = await this.propiedadModel.find({ activa: true }).lean().exec();
    if (propiedades.length === 0) return [];
    const paginas = await this.paginaModel
      .find({ _id: { $in: propiedades.map((p) => p.pagina_id) } })
      .select('nombre')
      .lean()
      .exec();
    const nombrePorId = new Map(paginas.map((p) => [String(p._id), p.nombre]));
    return propiedades.map((p) => ({
      nombre: nombrePorId.get(String(p.pagina_id)) ?? `Página ${p.pagina_id}`,
      propertyId: p.property_id,
      paginaId: String(p.pagina_id),
    }));
  }
}

// El Map de páginas no viaja al HTML: cada sitio ya lleva el suyo.
function sinMapa(publicaciones: {
  automaticas: number;
  manuales: number;
  total: number;
}): PublicacionesPorOrigen {
  return {
    automaticas: publicaciones.automaticas,
    manuales: publicaciones.manuales,
    total: publicaciones.total,
  };
}

function ordenarNumerico(partes: ParteDeTorta[]): ParteDeTorta[] {
  return [...partes].sort((a, b) => Number(a.nombre) - Number(b.nombre));
}

function promedioPonderado(pares: Array<[number, number]>): number {
  const peso = pares.reduce((acc, [, p]) => acc + p, 0);
  if (peso === 0) return 0;
  return pares.reduce((acc, [valor, p]) => acc + valor * p, 0) / peso;
}

function agrupar(partes: ParteDeTorta[]): ParteDeTorta[] {
  const total = new Map<string, number>();
  for (const parte of partes) {
    total.set(parte.nombre, (total.get(parte.nombre) ?? 0) + parte.sesiones);
  }
  return [...total.entries()]
    .map(([nombre, sesiones]) => ({ nombre, sesiones }))
    .sort((a, b) => b.sesiones - a.sesiones);
}

// Fechas en UTC a propósito: solo se usan para armar strings YYYY-MM-DD que
// viajan a GA4, y GA4 las interpreta en la zona horaria de cada propiedad.
// Hacer la cuenta en horario local agregaría un corrimiento de un día según a
// qué hora corra el cron, sin ganar nada.
function sumarDias(fecha: Date, dias: number): Date {
  const copia = new Date(fecha.getTime());
  copia.setUTCDate(copia.getUTCDate() + dias);
  return copia;
}

function iso(fecha: Date): string {
  return fecha.toISOString().slice(0, 10);
}

function primerDiaDelMes(fecha: Date): Date {
  return new Date(Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth(), 1));
}

function diasDelMes(fechaIso: string): number {
  const [anio, mes] = fechaIso.split('-').map(Number);
  return new Date(Date.UTC(anio, mes, 0)).getUTCDate();
}
