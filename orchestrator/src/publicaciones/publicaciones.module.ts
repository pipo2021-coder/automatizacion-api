import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RenderEventsModule } from '../events/render-events.module';
import { HashtagsModule } from '../hashtags/hashtags.module';
import { Pagina, PaginaSchema } from '../paginas/pagina.schema';
import { MetaGraphModule } from '../publish-queue/meta-graph.module';
import { PublishQueueModule } from '../publish-queue/publish-queue.module';
import { RenderJob, RenderJobSchema } from '../trabajos/render-job.schema';
import { Trabajo, TrabajoSchema } from '../trabajos/trabajo.schema';
import { TextosIaModule } from '../textos-ia/textos-ia.module';
import { Destino, DestinoSchema } from './destino.schema';
import { MediaPublicoController } from './media-publico.controller';
import { PublicacionesController } from './publicaciones.controller';
import { PublicacionesService } from './publicaciones.service';
import { ProgramacionMetaService } from './programacion-meta.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Trabajo.name, schema: TrabajoSchema },
      { name: RenderJob.name, schema: RenderJobSchema },
      { name: Pagina.name, schema: PaginaSchema },
      { name: Destino.name, schema: DestinoSchema },
    ]),
    PublishQueueModule,
    RenderEventsModule,
    MetaGraphModule,
    HashtagsModule,
    TextosIaModule,
  ],
  controllers: [PublicacionesController, MediaPublicoController],
  providers: [PublicacionesService, ProgramacionMetaService],
  exports: [PublicacionesService],
})
export class PublicacionesModule {}
