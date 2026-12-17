import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { NotaPrensa, NotaPrensaSchema } from '../notas-prensa/nota-prensa.schema';
import { Pagina, PaginaSchema } from '../paginas/pagina.schema';
import { Portada, PortadaSchema } from '../portadas/portada.schema';
import { DoriApiKeyGuard } from './dori-api-key.guard';
import { DoriController } from './dori.controller';
import { DoriPortadasService } from './dori-portadas.service';

// Solo modelos, a propósito: nada de PortadasModule ni NotasPrensaModule. Así
// este endpoint de lectura no puede alcanzar (ni por error) generación,
// rearmado o envío de portadas, y no arma ciclos de módulos (§6 del CLAUDE.md).
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Portada.name, schema: PortadaSchema },
      { name: NotaPrensa.name, schema: NotaPrensaSchema },
      { name: Pagina.name, schema: PaginaSchema },
    ]),
  ],
  controllers: [DoriController],
  providers: [DoriPortadasService, DoriApiKeyGuard],
})
export class DoriModule {}
