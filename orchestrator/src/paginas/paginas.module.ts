import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CapasController } from './capas.controller';
import { LineaGraficaClient } from './linea-grafica-client';
import { LineaGraficaController } from './linea-grafica.controller';
import { Pagina, PaginaSchema } from './pagina.schema';
import { PaginasController } from './paginas.controller';
import { PaginasService } from './paginas.service';
import { WordpressCredencialesClient } from './wordpress-credenciales-client';
import { WordpressCredencialesController } from './wordpress-credenciales.controller';

@Module({
  imports: [
    HttpModule,
    MongooseModule.forFeature([{ name: Pagina.name, schema: PaginaSchema }]),
  ],
  controllers: [
    PaginasController,
    LineaGraficaController,
    WordpressCredencialesController,
    CapasController,
  ],
  providers: [PaginasService, LineaGraficaClient, WordpressCredencialesClient],
  exports: [PaginasService],
})
export class PaginasModule {}
