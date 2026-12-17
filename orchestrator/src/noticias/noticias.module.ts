import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { MongooseModule } from '@nestjs/mongoose';
import { Noticia, NoticiaSchema } from './noticia.schema';
import { Pagina, PaginaSchema } from '../paginas/pagina.schema';
import { Usuario, UsuarioSchema } from '../usuarios/usuario.schema';
import { DestinoWordpress, DestinoWordpressSchema } from '../notas-prensa/destino-wordpress.schema';
import { NotasPrensaModule } from '../notas-prensa/notas-prensa.module';
import { NoticiasDedupService } from './noticias-dedup.service';
import { NoticiasIaModule } from './noticias-ia.module';
import { NoticiasPublicadorService } from './noticias-publicador.service';
import { NoticiasPipelineService } from './noticias-pipeline.service';
import { FuentesController } from './fuentes.controller';
import { FuentesClient } from './fuentes-client';

@Module({
  imports: [
    HttpModule,
    MongooseModule.forFeature([
      { name: Noticia.name, schema: NoticiaSchema },
      { name: Pagina.name, schema: PaginaSchema },
      { name: Usuario.name, schema: UsuarioSchema },
      // Para medir la carga reciente por página (reparto justo del alcance).
      { name: DestinoWordpress.name, schema: DestinoWordpressSchema },
    ]),
    NotasPrensaModule,
    NoticiasIaModule,
  ],
  controllers: [FuentesController],
  providers: [
    NoticiasDedupService,
    NoticiasPublicadorService,
    NoticiasPipelineService,
    FuentesClient,
  ],
})
export class NoticiasModule {}
