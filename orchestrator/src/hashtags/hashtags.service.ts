import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Hashtag, HashtagDocument } from './hashtag.schema';

const LIMIT_DEFAULT = 10;
const LIMIT_MAXIMO = 20;

function escaparRegex(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || Number.isNaN(limit)) {
    return LIMIT_DEFAULT;
  }
  return Math.min(Math.max(Math.trunc(limit), 1), LIMIT_MAXIMO);
}

@Injectable()
export class HashtagsService {
  private readonly logger = new Logger(HashtagsService.name);

  constructor(
    @InjectModel(Hashtag.name)
    private readonly hashtagModel: Model<HashtagDocument>,
  ) {}

  async buscar(q: string | undefined, limit?: number): Promise<string[]> {
    if (!q) {
      return [];
    }

    const qNormalizado = q.toLowerCase();
    const regex = new RegExp(escaparRegex(qNormalizado), 'i');

    const documentos = await this.hashtagModel
      .find({ termino_normalizado: regex })
      .sort({ usos: -1, termino: 1 })
      .limit(clampLimit(limit))
      .select('termino')
      .exec();

    return documentos.map((doc) => doc.termino);
  }

  async registrarUsos(hashtags: string[]): Promise<void> {
    for (const termino of hashtags) {
      const termino_normalizado = termino.toLowerCase();
      try {
        await this.hashtagModel
          .findOneAndUpdate(
            { termino_normalizado },
            { $inc: { usos: 1 }, $setOnInsert: { termino } },
            { upsert: true },
          )
          .exec();
      } catch (error) {
        this.logger.error(
          `No se pudo registrar el uso del hashtag "${termino}": ${
            error instanceof Error ? error.message : 'error desconocido'
          }`,
        );
      }
    }
  }
}
