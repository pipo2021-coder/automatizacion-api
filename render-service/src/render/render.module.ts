import { Module } from '@nestjs/common';
import { PaginasModule } from '../paginas/paginas.module';
import { PreviewController } from '../paginas/preview.controller';
import { PreviewVideoController } from '../paginas/preview-video.controller';
import { RenderController } from './render.controller';
import { RenderService } from './render.service';

// PreviewController vive físicamente en `paginas/` (misma familia de rutas
// que CapasController/MedirController) pero se registra ACÁ, no en
// PaginasModule — necesita RenderService (provider propio de este módulo) y
// CapasService (exportado por PaginasModule, que este módulo ya importa),
// y este módulo ya tiene una vía de una sola dirección hacia PaginasModule
// (RenderService depende de PaginasService). Que PaginasModule importara
// este módulo de vuelta para poder inyectar RenderService sería un ciclo
// real de módulos de NestJS — ver el comentario grande en
// preview.controller.ts.
@Module({
  imports: [PaginasModule],
  controllers: [RenderController, PreviewController, PreviewVideoController],
  providers: [RenderService],
})
export class RenderModule {}
