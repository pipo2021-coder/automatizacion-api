import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { ScheduleModule } from '@nestjs/schedule';
import { HealthModule } from './health/health.module';
import { FuentesModule } from './fuentes/fuentes.module';
import { IngestaModule } from './ingesta/ingesta.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: async (configService: ConfigService) => ({
        uri: configService.get<string>('MONGO_URL'),
      }),
    }),
    ScheduleModule.forRoot(),
    HealthModule,
    FuentesModule,
    IngestaModule,
  ],
})
export class AppModule {}
