import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { MongooseModule } from '@nestjs/mongoose';
import { Fuente, FuenteSchema } from '../fuentes/fuente.schema';
import { Noticia, NoticiaSchema } from '../noticias/noticia.schema';
import { HttpFetcher } from './http-fetcher.service';
import { IngestaService } from './ingesta.service';
import { IngestaCronService } from './ingesta-cron.service';

@Module({
  imports: [
    HttpModule,
    MongooseModule.forFeature([
      { name: Fuente.name, schema: FuenteSchema },
      { name: Noticia.name, schema: NoticiaSchema },
    ]),
  ],
  providers: [HttpFetcher, IngestaService, IngestaCronService],
  exports: [IngestaService],
})
export class IngestaModule {}
