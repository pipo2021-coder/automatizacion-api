import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Bolivianismo, BolivianismoSchema } from './bolivianismo.schema';
import { GlosarioBolivianoService } from './glosario-boliviano.service';
import { TextosIaService } from './textos-ia.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Bolivianismo.name, schema: BolivianismoSchema },
    ]),
  ],
  providers: [TextosIaService, GlosarioBolivianoService],
  exports: [TextosIaService],
})
export class TextosIaModule {}
