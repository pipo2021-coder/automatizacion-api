import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Pagina, PaginaSchema } from '../paginas/pagina.schema';
import { Destino, DestinoSchema } from '../publicaciones/destino.schema';
import { RenderJob, RenderJobSchema } from '../trabajos/render-job.schema';
import { Trabajo, TrabajoSchema } from '../trabajos/trabajo.schema';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Pagina.name, schema: PaginaSchema },
      { name: Trabajo.name, schema: TrabajoSchema },
      { name: RenderJob.name, schema: RenderJobSchema },
      { name: Destino.name, schema: DestinoSchema },
    ]),
  ],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
