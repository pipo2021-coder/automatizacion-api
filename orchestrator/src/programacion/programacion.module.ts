import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RenderEventsModule } from '../events/render-events.module';
import { Columna, ColumnaSchema } from '../opinion/columna.schema';
import { DestinoColumna, DestinoColumnaSchema } from '../opinion/destino-columna.schema';
import { OpinionPublishQueueModule } from '../opinion-publish/opinion-publish-queue.module';
import {
  DestinoWordpress,
  DestinoWordpressSchema,
} from '../notas-prensa/destino-wordpress.schema';
import { NotaPrensa, NotaPrensaSchema } from '../notas-prensa/nota-prensa.schema';
import { Pagina, PaginaSchema } from '../paginas/pagina.schema';
import { Destino, DestinoSchema } from '../publicaciones/destino.schema';
import { PublishQueueModule } from '../publish-queue/publish-queue.module';
import { RenderJob, RenderJobSchema } from '../trabajos/render-job.schema';
import { Trabajo, TrabajoSchema } from '../trabajos/trabajo.schema';
import { WordpressPublishQueueModule } from '../wordpress-publish/wordpress-publish-queue.module';
import { ProgramacionCalendarioService } from './programacion-calendario.service';
import { ProgramacionLiberadorService } from './programacion-liberador.service';
import { ProgramacionController } from './programacion.controller';

// Importa solo módulos de COLA y modelos — nunca PublicacionesModule,
// NotasPrensaModule ni OpinionModule. Esos ya importan colas/workers, y
// cruzarlos arma ciclos de módulos que ni tsc ni nest build detectan (§6 del
// CLAUDE.md, MetaGraphModule).
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Destino.name, schema: DestinoSchema },
      { name: DestinoWordpress.name, schema: DestinoWordpressSchema },
      { name: DestinoColumna.name, schema: DestinoColumnaSchema },
      { name: RenderJob.name, schema: RenderJobSchema },
      { name: Trabajo.name, schema: TrabajoSchema },
      { name: NotaPrensa.name, schema: NotaPrensaSchema },
      { name: Columna.name, schema: ColumnaSchema },
      { name: Pagina.name, schema: PaginaSchema },
    ]),
    PublishQueueModule,
    WordpressPublishQueueModule,
    OpinionPublishQueueModule,
    RenderEventsModule,
  ],
  controllers: [ProgramacionController],
  providers: [ProgramacionLiberadorService, ProgramacionCalendarioService],
})
export class ProgramacionModule {}
