import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  INDICADORES_SINGLETON_ID,
  DiaDeClima,
  Indicadores,
  IndicadoresDocument,
} from './indicadores.schema';

// Valores por defecto cuando todavía no existe el documento singleton —
// nunca se persisten solos, solo se devuelven en memoria (obtener() no crea
// el doc; actualizar() sí, vía upsert).
export const INDICADORES_DEFAULT: IndicadoresValores = {
  dolar_oficial: 'Bs 11,80',
  dolar_fuente: 'BCB',
  dolar_paralelo: '',
  ufv: '2,68',
  mostrar_ufv: true,
  datos_coyuntura: [],
  clima_por_region: {},
  clima_semana_por_region: {},
  dolar_actualizado: null,
  updatedAt: null,
};

export type IndicadoresValores = Pick<
  Indicadores,
  | 'dolar_oficial'
  | 'dolar_fuente'
  | 'dolar_paralelo'
  | 'ufv'
  | 'mostrar_ufv'
  | 'datos_coyuntura'
  | 'clima_por_region'
  | 'clima_semana_por_region'
> & {
  // Cuándo cambió el dólar por última vez (ver el schema). Cae a `updatedAt`
  // en los documentos escritos antes de que este campo existiera.
  dolar_actualizado?: Date | null;
  // Cuándo se escribieron por última vez. `null` cuando todavía no existe el
  // documento y lo que se devuelve son los defaults en memoria — el frontend
  // avisa en ámbar si pasaron más de 24h, y con el cron de indicadores ese
  // aviso pasa a significar "el job se rompió", así que sin este campo no
  // tiene con qué mostrarlo (pedido del frontend, 2026-08-04).
  // Opcional en el tipo (no en la respuesta): `climaPara()` y los tests arman
  // objetos de valores sin fecha, y obligarlos a inventar una no aporta nada.
  updatedAt?: Date | null;
};

@Injectable()
export class IndicadoresService {
  constructor(
    @InjectModel(Indicadores.name) private readonly indicadoresModel: Model<IndicadoresDocument>,
  ) {}

  // Sin doc todavía → defaults en memoria, SIN crearlo (evita escribir en
  // Mongo por un simple GET). Filtro por _id fijo (no {}) — mismo motivo
  // que en actualizar().
  async obtener(): Promise<IndicadoresValores> {
    const doc = await this.indicadoresModel.findOne({ _id: INDICADORES_SINGLETON_ID }).exec();
    if (!doc) return { ...INDICADORES_DEFAULT };
    return this.aValores(doc);
  }

  // Upsert singleton anclado a _id fijo (INDICADORES_SINGLETON_ID) — un
  // filtro {} sin índice único deja pasar una carrera real entre dos
  // upserts concurrentes sin doc previo (insertan DOS documentos). $set
  // solo de los campos definidos en `cambios` — un PATCH parcial nunca pisa
  // el resto con undefined.
  async actualizar(cambios: Partial<IndicadoresValores>): Promise<IndicadoresValores> {
    const set: Partial<IndicadoresValores> = {};
    if (cambios.dolar_oficial !== undefined) {
      set.dolar_oficial = cambios.dolar_oficial;
      // La fecha que se imprime al lado de la cifra se sella acá y solo acá.
      // El cron solo manda `dolar_oficial` cuando el scraping del BCB devolvió
      // algo (`if (bcb.dolarOficial)`), así que una corrida fallida deja la
      // fecha anterior en pie en vez de mostrar hoy junto al valor de ayer.
      set.dolar_actualizado = new Date();
    }
    if (cambios.dolar_fuente !== undefined) set.dolar_fuente = cambios.dolar_fuente;
    if (cambios.dolar_paralelo !== undefined) set.dolar_paralelo = cambios.dolar_paralelo;
    if (cambios.ufv !== undefined) set.ufv = cambios.ufv;
    if (cambios.mostrar_ufv !== undefined) set.mostrar_ufv = cambios.mostrar_ufv;
    if (cambios.datos_coyuntura !== undefined) set.datos_coyuntura = cambios.datos_coyuntura;
    if (cambios.clima_por_region !== undefined) set.clima_por_region = cambios.clima_por_region;
    if (cambios.clima_semana_por_region !== undefined) {
      set.clima_semana_por_region = cambios.clima_semana_por_region;
    }

    const doc = await this.indicadoresModel
      .findOneAndUpdate(
        { _id: INDICADORES_SINGLETON_ID },
        { $set: set },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .exec();
    return this.aValores(doc);
  }

  private aValores(doc: IndicadoresDocument): IndicadoresValores {
    return {
      dolar_oficial: doc.dolar_oficial,
      // Los campos nuevos nacen con `default` en el schema, pero un documento
      // singleton ya escrito antes de este cambio no los tiene: Mongoose los
      // hidrata como undefined y la portada imprimiría "undefined" o dejaría de
      // pintar la UFV. El `??` es la migración.
      dolar_fuente: doc.dolar_fuente ?? INDICADORES_DEFAULT.dolar_fuente,
      dolar_actualizado: doc.dolar_actualizado ?? null,
      dolar_paralelo: doc.dolar_paralelo ?? '',
      ufv: doc.ufv,
      mostrar_ufv: doc.mostrar_ufv ?? true,
      datos_coyuntura: doc.datos_coyuntura ?? [],
      clima_por_region: doc.clima_por_region ?? {},
      clima_semana_por_region: doc.clima_semana_por_region ?? {},
      // `timestamps: true` del schema lo mantiene; no está en la clase.
      updatedAt: (doc as unknown as { updatedAt?: Date }).updatedAt ?? null,
    };
  }

  climaPara(region: string | undefined, indicadores: IndicadoresValores): string {
    if (!region) return '';
    return indicadores.clima_por_region?.[region] ?? '';
  }

  // Pronóstico semanal de la región del medio, tal como lo pide el documento
  // editorial. Sin dato (región nueva, o el singleton escrito antes de este
  // cambio) devuelve [] y el template no pinta la tira — nunca a medias.
  climaSemanalPara(
    region: string | undefined,
    indicadores: IndicadoresValores,
  ): DiaDeClima[] {
    if (!region) return [];
    return indicadores.clima_semana_por_region?.[region] ?? [];
  }
}
