import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { createReadStream } from 'node:fs';
import { extname, join } from 'node:path';
import type { Response } from 'express';
import { RenderJob, RenderJobDocument } from '../trabajos/render-job.schema';
import { validarFirmaMedia } from './media-url.util';

const CONTENT_TYPE_BY_EXTENSION: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

@Controller('renders')
export class MediaPublicoController {
  constructor(
    private readonly configService: ConfigService,
    @InjectModel(RenderJob.name)
    private readonly renderJobModel: Model<RenderJobDocument>,
  ) {}

  @Get(':id/media-publico')
  async mediaPublico(
    @Param('id') id: string,
    @Query('exp') expQuery: string,
    @Query('sig') sigQuery: string,
    @Res() res: Response,
  ) {
    const exp = Number(expQuery);
    const secret = this.configService.get<string>('MEDIA_URL_SECRET') ?? '';

    if (
      !expQuery ||
      !sigQuery ||
      Number.isNaN(exp) ||
      !validarFirmaMedia(id, exp, sigQuery, secret)
    ) {
      res.status(403);
      res.json({ message: 'Firma inválida o vencida.' });
      return;
    }

    const renderJob = await this.renderJobModel.findById(id).exec();
    if (!renderJob?.output_path) {
      res.status(404);
      res.json({ message: 'El archivo del render no se encontró.' });
      return;
    }

    const renderServiceRoot =
      this.configService.get<string>('RENDER_SERVICE_ROOT') ?? '';
    const absolutePath = join(renderServiceRoot, renderJob.output_path);
    const contentType =
      CONTENT_TYPE_BY_EXTENSION[extname(absolutePath).toLowerCase()] ??
      'application/octet-stream';

    res.setHeader('Content-Type', contentType);
    const stream = createReadStream(absolutePath);
    stream.on('error', () => {
      if (res.headersSent) {
        res.end();
        return;
      }
      res.status(404);
      res.json(new NotFoundException('El archivo del render no se encontró en disco.').getResponse());
    });
    stream.pipe(res);
  }
}
