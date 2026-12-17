import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'node:crypto';

// Auth propia de DORI (el copanelista de IA, otro proyecto): una clave
// compartida en la cabecera X-Api-Key, sin JWT ni roles. La comparación es en
// tiempo constante — con `===` el tiempo de respuesta filtra cuántos
// caracteres del principio coinciden. timingSafeEqual exige buffers del mismo
// largo, así que un largo distinto se rechaza antes (el largo de la clave no
// es secreto que valga la pena esconder).
//
// Sin DORI_API_KEY configurada el endpoint responde 503 y el resto de la app
// arranca igual: es una integración opcional, no una dependencia de arranque.
// Nunca loguear la clave, ni la configurada ni la recibida.
@Injectable()
export class DoriApiKeyGuard implements CanActivate {
  constructor(private readonly configService: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const configurada = this.configService.get<string>('DORI_API_KEY');
    if (!configurada) {
      throw new ServiceUnavailableException();
    }

    const request = context
      .switchToHttp()
      .getRequest<{ headers: Record<string, string | string[] | undefined> }>();
    const recibida = request.headers['x-api-key'];
    if (typeof recibida !== 'string') {
      throw new UnauthorizedException();
    }

    const esperada = Buffer.from(configurada, 'utf8');
    const candidata = Buffer.from(recibida, 'utf8');
    if (candidata.length !== esperada.length || !timingSafeEqual(candidata, esperada)) {
      throw new UnauthorizedException();
    }
    return true;
  }
}
