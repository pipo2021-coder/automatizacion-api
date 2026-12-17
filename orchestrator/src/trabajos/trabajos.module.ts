import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DownloadQueueModule } from '../download-queue/download-queue.module';
import { Destino, DestinoSchema } from '../publicaciones/destino.schema';
import { PublicacionesModule } from '../publicaciones/publicaciones.module';
import { Pagina, PaginaSchema } from '../paginas/pagina.schema';
import { RenderQueueModule } from '../queue/render-queue.module';
import { TextosQueueModule } from '../textos-queue/textos-queue.module';
import { RenderCleanupService } from './render-cleanup.service';
import { RenderJob, RenderJobSchema } from './render-job.schema';
import { RendersController } from './renders.controller';
import { Trabajo, TrabajoSchema } from './trabajo.schema';
import { TrabajosController } from './trabajos.controller';
import { TrabajosService } from './trabajos.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Trabajo.name, schema: TrabajoSchema },
      { name: RenderJob.name, schema: RenderJobSchema },
      { name: Pagina.name, schema: PaginaSchema },
      { name: Destino.name, schema: DestinoSchema },
    ]),
    RenderQueueModule,
    TextosQueueModule,
    DownloadQueueModule,
    // Solo para POST /trabajos/directo — TrabajosService delega la creación
    // de Destinos + encolado a publicar a PublicacionesService (ver
    // crearDirecto()). Dirección única (Trabajos -> Publicaciones):
    // PublicacionesModule no importa TrabajosModule ni nada que lo importe,
    // así que esto no repite el ciclo de módulos documentado en
    // Automatizacion/CLAUDE.md (MetaGraphModule).
    PublicacionesModule,
  ],
  controllers: [TrabajosController, RendersController],
  providers: [TrabajosService, RenderCleanupService],
  exports: [TrabajosService],
})
export class TrabajosModule {}
