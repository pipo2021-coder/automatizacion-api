import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CapasController } from './capas.controller';
import { CapasService } from './capas.service';
import { FuentesController } from './fuentes.controller';
import { FuentesService } from './fuentes.service';
import { LineaGraficaController } from './linea-grafica.controller';
import { LineaGraficaService } from './linea-grafica.service';
import { MedirController } from './medir.controller';
import { Pagina, PaginaSchema } from './paginas.schema';
import { PaginasService } from './paginas.service';
import { PiezasController } from './piezas.controller';
import { PiezasService } from './piezas.service';
import { WordpressCredencialesController } from './wordpress-credenciales.controller';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: Pagina.name, schema: PaginaSchema }]),
  ],
  controllers: [
    LineaGraficaController,
    WordpressCredencialesController,
    CapasController,
    PiezasController,
    MedirController,
    FuentesController,
  ],
  providers: [
    PaginasService,
    LineaGraficaService,
    CapasService,
    PiezasService,
    FuentesService,
  ],
  exports: [PaginasService, CapasService],
})
export class PaginasModule {}
