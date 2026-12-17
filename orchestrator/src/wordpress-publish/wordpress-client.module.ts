import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { WordpressClient } from './wordpress-client';

@Module({
  imports: [HttpModule],
  providers: [WordpressClient],
  exports: [WordpressClient],
})
export class WordpressClientModule {}
