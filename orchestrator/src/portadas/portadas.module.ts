import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { MongooseModule } from '@nestjs/mongoose';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { PortadaConfig, PortadaConfigSchema } from './portada-config.schema';
import { PortadaBorrador, PortadaBorradorSchema } from './portada-borrador.schema';
import { Portada, PortadaSchema } from './portada.schema';
import { PortadaTexto, PortadaTextoSchema } from './portada-texto.schema';
import { Indicadores, IndicadoresSchema } from './indicadores.schema';
import { Pagina, PaginaSchema } from '../paginas/pagina.schema';
import { NotaPrensa, NotaPrensaSchema } from '../notas-prensa/nota-prensa.schema';
import { DestinoWordpress, DestinoWordpressSchema } from '../notas-prensa/destino-wordpress.schema';
import { Noticia, NoticiaSchema } from '../noticias/noticia.schema';
import { PortadaConfigsController } from './portada-configs.controller';
import { PortadasController } from './portadas.controller';
import { TemplateRegistry } from './template-registry';
import { JsreportClient } from './jsreport-client';
import { CandidatosService } from './candidatos.service';
import { IndicadoresService } from './indicadores.service';
import { AjustadorIaService } from './ajustador-ia.service';
import { AsignadorIaService } from './asignador-ia.service';
import { EdicionService } from './edicion.service';
import { TableroService } from './tablero.service';
import { EnvioService } from './envio.service';
import { RearmadoService } from './rearmado.service';
import { TextosSlotService } from './textos-slot.service';
import { PortadasCronService } from './portadas-cron.service';
import { IndicadoresCronService } from './indicadores-cron.service';

@Module({
  imports: [
    HttpModule,
    WhatsappModule,
    MongooseModule.forFeature([
      { name: PortadaConfig.name, schema: PortadaConfigSchema },
      { name: PortadaBorrador.name, schema: PortadaBorradorSchema },
      { name: Portada.name, schema: PortadaSchema },
      { name: PortadaTexto.name, schema: PortadaTextoSchema },
      { name: Indicadores.name, schema: IndicadoresSchema },
      { name: Pagina.name, schema: PaginaSchema },
      { name: NotaPrensa.name, schema: NotaPrensaSchema },
      { name: DestinoWordpress.name, schema: DestinoWordpressSchema },
      { name: Noticia.name, schema: NoticiaSchema },
    ]),
  ],
  // Los controllers con rutas :paginaId (Task 19, tablero) van DESPUÉS de
  // PortadaConfigsController en este array — gotcha de orden de matcheo de
  // rutas ya documentado en el proyecto (rutas fijas "templates"/"configs"/
  // "indicadores" deben resolver antes que un :paginaId genérico).
  controllers: [PortadaConfigsController, PortadasController],
  providers: [
    TemplateRegistry,
    JsreportClient,
    CandidatosService,
    IndicadoresService,
    AjustadorIaService,
    AsignadorIaService,
    EdicionService,
    TableroService,
    EnvioService,
    RearmadoService,
    TextosSlotService,
    PortadasCronService,
    IndicadoresCronService,
  ],
  exports: [TemplateRegistry, JsreportClient, CandidatosService, IndicadoresService, AjustadorIaService],
})
export class PortadasModule {}
