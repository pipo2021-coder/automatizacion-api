import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { EvolutionClient } from './evolution-client';

@Module({
  imports: [HttpModule],
  providers: [EvolutionClient],
  exports: [EvolutionClient],
})
export class WhatsappModule {}
