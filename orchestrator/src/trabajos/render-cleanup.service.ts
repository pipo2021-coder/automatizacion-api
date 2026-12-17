import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Model, Types } from 'mongoose';
import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { RenderJob, RenderJobDocument } from './render-job.schema';
import { Trabajo, TrabajoDocument } from './trabajo.schema';

const UMBRAL_DESCARTADO_MS = 24 * 60 * 60 * 1000;
const UMBRAL_GUARDADO_MS = 72 * 60 * 60 * 1000;
const UMBRAL_SIN_DECISION_MS = 72 * 60 * 60 * 1000;

interface ResultadoLimpiezaPorEstado {
  cantidad: number;
  trabajoIds: Types.ObjectId[];
}

@Injectable()
export class RenderCleanupService {
  private readonly logger = new Logger(RenderCleanupService.name);

  constructor(
    @InjectModel(RenderJob.name)
    private readonly renderJobModel: Model<RenderJobDocument>,
    @InjectModel(Trabajo.name)
    private readonly trabajoModel: Model<TrabajoDocument>,
    private readonly configService: ConfigService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  async ejecutarLimpieza(): Promise<void> {
    await this.limpiarRendersVencidos();
  }

  async limpiarRendersVencidos(): Promise<{
    descartados: number;
    guardados: number;
    sinDecidir: number;
    trabajosHuerfanos: number;
  }> {
    const resultadoDescartados = await this.limpiarPorEstado(
      'descartado',
      UMBRAL_DESCARTADO_MS,
    );
    const resultadoGuardados = await this.limpiarPorEstado(
      'guardado',
      UMBRAL_GUARDADO_MS,
    );
    const resultadoSinDecidir = await this.limpiarPorEstado(
      'listo',
      UMBRAL_SIN_DECISION_MS,
    );

    const trabajosHuerfanos = await this.limpiarTrabajosHuerfanos([
      ...resultadoDescartados.trabajoIds,
      ...resultadoGuardados.trabajoIds,
      ...resultadoSinDecidir.trabajoIds,
    ]);

    const descartados = resultadoDescartados.cantidad;
    const guardados = resultadoGuardados.cantidad;
    const sinDecidir = resultadoSinDecidir.cantidad;
    this.logger.log(
      `Limpieza de renders: ${descartados} descartados, ${guardados} guardados, ${sinDecidir} sin decisión, ${trabajosHuerfanos} trabajos huérfanos`,
    );
    return { descartados, guardados, sinDecidir, trabajosHuerfanos };
  }

  private async limpiarPorEstado(
    estado: 'descartado' | 'guardado' | 'listo',
    umbralMs: number,
  ): Promise<ResultadoLimpiezaPorEstado> {
    const vencidos = await this.renderJobModel
      .find({ estado, updatedAt: { $lt: new Date(Date.now() - umbralMs) } })
      .exec();

    const trabajoIds: Types.ObjectId[] = [];
    for (const render of vencidos) {
      if (render.output_path) {
        await this.borrarArchivo(render.output_path);
      }
      await this.renderJobModel.deleteOne({ _id: render._id }).exec();
      trabajoIds.push(render.trabajo_id);
    }

    return { cantidad: vencidos.length, trabajoIds };
  }

  private async limpiarTrabajosHuerfanos(
    trabajoIds: Types.ObjectId[],
  ): Promise<number> {
    const idsUnicos = [...new Set(trabajoIds.map((id) => id.toString()))];
    let borrados = 0;

    for (const idStr of idsUnicos) {
      const trabajoId = new Types.ObjectId(idStr);
      const rendersRestantes = await this.renderJobModel
        .countDocuments({ trabajo_id: trabajoId })
        .exec();
      if (rendersRestantes > 0) {
        continue;
      }

      const trabajo = await this.trabajoModel.findById(trabajoId).exec();
      if (trabajo?.input_path) {
        await this.borrarArchivoAbsoluto(trabajo.input_path);
      }
      await this.trabajoModel.deleteOne({ _id: trabajoId }).exec();
      borrados += 1;
    }

    return borrados;
  }

  private async borrarArchivo(outputPath: string): Promise<void> {
    const renderServiceRoot =
      this.configService.get<string>('RENDER_SERVICE_ROOT') ?? '';
    const absolutePath = join(renderServiceRoot, outputPath);
    await this.borrarArchivoAbsoluto(absolutePath);
  }

  private async borrarArchivoAbsoluto(absolutePath: string): Promise<void> {
    try {
      await unlink(absolutePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return;
      }
      this.logger.warn(
        `No se pudo borrar el archivo ${absolutePath}: ${
          error instanceof Error ? error.message : 'error desconocido'
        }`,
      );
    }
  }
}
