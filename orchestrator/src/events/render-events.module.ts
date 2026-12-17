import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { Destino, DestinoSchema } from '../publicaciones/destino.schema';
import { RenderJob, RenderJobSchema } from '../trabajos/render-job.schema';
import { Trabajo, TrabajoSchema } from '../trabajos/trabajo.schema';
import { DestinosEnProgresoController } from './destinos-en-progreso.controller';
import { RenderEventsGateway } from './render-events.gateway';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Trabajo.name, schema: TrabajoSchema },
      { name: RenderJob.name, schema: RenderJobSchema },
      { name: Destino.name, schema: DestinoSchema },
    ]),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const expiresIn = configService.get<string>('JWT_EXPIRES_IN') ?? '8h';
        return {
          secret: configService.get<string>('JWT_SECRET'),
          signOptions: {
            expiresIn: expiresIn as any,
          },
        };
      },
    }),
  ],
  controllers: [DestinosEnProgresoController],
  providers: [RenderEventsGateway],
  exports: [RenderEventsGateway],
})
export class RenderEventsModule {}
