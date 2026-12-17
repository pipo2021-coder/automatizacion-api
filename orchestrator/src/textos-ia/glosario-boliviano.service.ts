import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Bolivianismo, BolivianismoDocument } from './bolivianismo.schema';

interface EntradaGlosario {
  termino: string;
  definicion: string;
  region?: string[];
}

const CANTIDAD_GENERAL = 20;
const CANTIDAD_REGIONAL = 12;
const LARGO_MAXIMO_DEFINICION = 140;

function muestraAleatoria(
  entradas: EntradaGlosario[],
  cantidad: number,
): EntradaGlosario[] {
  const copia = [...entradas];
  for (let i = copia.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copia[i], copia[j]] = [copia[j], copia[i]];
  }
  return copia.slice(0, cantidad);
}

function formatearEntrada(entrada: EntradaGlosario): string {
  const definicion =
    entrada.definicion.length > LARGO_MAXIMO_DEFINICION
      ? `${entrada.definicion.slice(0, LARGO_MAXIMO_DEFINICION)}…`
      : entrada.definicion;
  return `- ${entrada.termino}: ${definicion}`;
}

// El glosario completo (~2000 documentos chicos) se cachea en memoria al
// bootear el módulo — se muestrea en cada llamada a la IA (generar()
// título/subtítulo y generarVariacionesCaption()) y un round-trip a Mongo
// por cada una sería puro overhead para datos que casi no cambian. Se
// puede forzar una recarga sin reiniciar el proceso con recargar()
// (pensado para cuando se re-corra seed-glosario.ts contra producción
// tras completar el Excel de regiones).
@Injectable()
export class GlosarioBolivianoService implements OnModuleInit {
  private readonly logger = new Logger(GlosarioBolivianoService.name);
  private cache: EntradaGlosario[] = [];

  constructor(
    @InjectModel(Bolivianismo.name)
    private readonly bolivianismoModel: Model<BolivianismoDocument>,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.recargar();
  }

  async recargar(): Promise<void> {
    const documentos = await this.bolivianismoModel
      .find()
      .select({ termino: 1, definicion: 1, region: 1, _id: 0 })
      .lean()
      .exec();
    this.cache = documentos;
    this.logger.log(`Glosario boliviano cargado: ${this.cache.length} términos`);
  }

  muestraGlosarioBoliviano(regiones: (string | undefined)[]): string {
    const regionesNormalizadas = new Set(
      regiones
        .filter((r): r is string => !!r)
        .map((r) => r.trim().toLowerCase()),
    );

    const poolGeneral = this.cache.filter((e) => !e.region || e.region.length === 0);
    const poolRegional = this.cache.filter((e) =>
      e.region?.some((r) => regionesNormalizadas.has(r.trim().toLowerCase())),
    );

    const seleccion = [
      ...muestraAleatoria(poolGeneral, CANTIDAD_GENERAL),
      ...muestraAleatoria(poolRegional, CANTIDAD_REGIONAL),
    ];

    return seleccion.map(formatearEntrada).join('\n');
  }
}
