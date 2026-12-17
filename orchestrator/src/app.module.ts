import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { ScheduleModule } from '@nestjs/schedule';
import { AuthModule } from './auth/auth.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { DoriModule } from './dori/dori.module';
import { DownloadWorkerModule } from './download-queue/download-worker.module';
import { HashtagsModule } from './hashtags/hashtags.module';
import { HealthModule } from './health/health.module';
import { NotasPrensaModule } from './notas-prensa/notas-prensa.module';
import { NoticiasModule } from './noticias/noticias.module';
import { OpinionModule } from './opinion/opinion.module';
import { OpinionPublishQueueModule } from './opinion-publish/opinion-publish-queue.module';
import { OpinionPublishWorkerModule } from './opinion-publish/opinion-publish-worker.module';
import { PaginasModule } from './paginas/paginas.module';
import { PortadasModule } from './portadas/portadas.module';
import { ProgramacionModule } from './programacion/programacion.module';
import { AnaliticaModule } from './analitica/analitica.module';
import { PublicacionesModule } from './publicaciones/publicaciones.module';
import { PublishQueueModule } from './publish-queue/publish-queue.module';
import { PublishWorkerModule } from './publish-queue/publish-worker.module';
import { RenderQueueModule } from './queue/render-queue.module';
import { RenderWorkerModule } from './queue/render-worker.module';
import { TextosWorkerModule } from './textos-queue/textos-worker.module';
import { TrabajosModule } from './trabajos/trabajos.module';
import { UsuariosModule } from './usuarios/usuarios.module';
import { WordpressPublishQueueModule } from './wordpress-publish/wordpress-publish-queue.module';
import { WordpressPublishWorkerModule } from './wordpress-publish/wordpress-publish-worker.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: async (configService: ConfigService) => ({
        uri: configService.get<string>('MONGO_URL'),
      }),
    }),
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        connection: { url: configService.get<string>('REDIS_URL') },
      }),
    }),
    ScheduleModule.forRoot(),
    UsuariosModule,
    AuthModule,
    DashboardModule,
    DoriModule,
    DownloadWorkerModule,
    HashtagsModule,
    HealthModule,
    NotasPrensaModule,
    NoticiasModule,
    OpinionModule,
    OpinionPublishQueueModule,
    OpinionPublishWorkerModule,
    PaginasModule,
    PortadasModule,
    ProgramacionModule,
    AnaliticaModule,
    PublicacionesModule,
    PublishQueueModule,
    PublishWorkerModule,
    RenderQueueModule,
    RenderWorkerModule,
    TextosWorkerModule,
    TrabajosModule,
    WordpressPublishQueueModule,
    WordpressPublishWorkerModule,
  ],
})
export class AppModule {}
