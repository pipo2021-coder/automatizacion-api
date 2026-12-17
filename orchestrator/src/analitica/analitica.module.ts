import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DestinoWordpress, DestinoWordpressSchema } from '../notas-prensa/destino-wordpress.schema';
import { NotaPrensa, NotaPrensaSchema } from '../notas-prensa/nota-prensa.schema';
import { Pagina, PaginaSchema } from '../paginas/pagina.schema';
import { PortadasModule } from '../portadas/portadas.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { AnaliticaController } from './analitica.controller';
import { AnaliticaCronService } from './analitica-cron.service';
import { AnaliticaEnvioService } from './analitica-envio.service';
import { AnaliticaService } from './analitica.service';
import { GaClient } from './ga-client';
import { PublicacionesDelDiaService } from './publicaciones-del-dia.service';
import { PropiedadGa, PropiedadGaSchema } from './propiedad-ga.schema';

// `JsreportClient` se toma de PortadasModule, que ya lo exporta: es el mismo
// servicio de rasterizado (chrome-pdf) que arma las portadas, y duplicarlo
// como provider acá daría dos instancias apuntando al mismo contenedor.
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: PropiedadGa.name, schema: PropiedadGaSchema },
      { name: Pagina.name, schema: PaginaSchema },
      { name: DestinoWordpress.name, schema: DestinoWordpressSchema },
      { name: NotaPrensa.name, schema: NotaPrensaSchema },
    ]),
    PortadasModule,
    WhatsappModule,
  ],
  controllers: [AnaliticaController],
  providers: [
    GaClient,
    PublicacionesDelDiaService,
    AnaliticaService,
    AnaliticaEnvioService,
    AnaliticaCronService,
  ],
})
export class AnaliticaModule {}
