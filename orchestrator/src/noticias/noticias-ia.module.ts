import { Module } from '@nestjs/common';
import { NoticiasIaService } from './noticias-ia.service';

// Módulo chico a propósito: NoticiasModule y WordpressPublishWorkerModule lo
// importan por separado. Mismo criterio que MetaGraphModule — un provider
// compartido nunca vive dentro de un módulo que otros ya importan en cadena
// (ciclo real de NestJS que ni tsc ni nest build detectan).
@Module({
  providers: [NoticiasIaService],
  exports: [NoticiasIaService],
})
export class NoticiasIaModule {}
