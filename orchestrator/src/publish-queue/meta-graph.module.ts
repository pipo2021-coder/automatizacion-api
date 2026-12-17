import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { MetaGraphClient } from './meta-graph-client';

@Module({
  imports: [HttpModule],
  providers: [MetaGraphClient],
  exports: [MetaGraphClient],
})
export class MetaGraphModule {}
