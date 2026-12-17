import {
  ExecutionContext,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DoriApiKeyGuard } from './dori-api-key.guard';

const CLAVE = 'clave-de-dori-0123456789abcdef';

function contextoCon(headers: Record<string, string | undefined>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ headers }) }),
  } as unknown as ExecutionContext;
}

function guardCon(clave: string | undefined): DoriApiKeyGuard {
  return new DoriApiKeyGuard({ get: () => clave } as unknown as ConfigService);
}

describe('DoriApiKeyGuard', () => {
  it('deja pasar con la clave correcta', () => {
    expect(guardCon(CLAVE).canActivate(contextoCon({ 'x-api-key': CLAVE }))).toBe(true);
  });

  it('sin cabecera es 401', () => {
    expect(() => guardCon(CLAVE).canActivate(contextoCon({}))).toThrow(UnauthorizedException);
  });

  it('clave distinta del mismo largo es 401', () => {
    const mala = CLAVE.slice(0, -1) + 'X';
    expect(mala).toHaveLength(CLAVE.length);
    expect(() => guardCon(CLAVE).canActivate(contextoCon({ 'x-api-key': mala }))).toThrow(
      UnauthorizedException,
    );
  });

  it('clave de largo distinto es 401 (timingSafeEqual no se llama con largos distintos)', () => {
    for (const mala of [CLAVE + 'x', CLAVE.slice(1), '']) {
      expect(() => guardCon(CLAVE).canActivate(contextoCon({ 'x-api-key': mala }))).toThrow(
        UnauthorizedException,
      );
    }
  });

  it('el 401 es genérico: no dice qué falló ni repite la clave', () => {
    for (const headers of [{}, { 'x-api-key': 'otra' }]) {
      try {
        guardCon(CLAVE).canActivate(contextoCon(headers));
        fail('debió rechazar');
      } catch (error) {
        const mensaje = JSON.stringify((error as UnauthorizedException).getResponse());
        expect(mensaje).not.toContain(CLAVE);
        expect(mensaje).not.toContain('otra');
        expect((error as UnauthorizedException).message).toBe('Unauthorized');
      }
    }
  });

  it('compara en tiempo constante: usa timingSafeEqual con el mismo largo, y no lo llama con largos distintos', () => {
    // require y no `import * as`: con esModuleInterop el import arma una copia
    // del módulo y el espía no vería la llamada del guard.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const espia = jest.spyOn(require('node:crypto') as typeof import('node:crypto'), 'timingSafeEqual');
    try {
      guardCon(CLAVE).canActivate(contextoCon({ 'x-api-key': CLAVE }));
      expect(espia).toHaveBeenCalledTimes(1);

      espia.mockClear();
      expect(() => guardCon(CLAVE).canActivate(contextoCon({ 'x-api-key': 'corta' }))).toThrow(
        UnauthorizedException,
      );
      expect(espia).not.toHaveBeenCalled();
    } finally {
      espia.mockRestore();
    }
  });

  it('sin DORI_API_KEY configurada es 503, aunque venga una cabecera', () => {
    for (const configurada of [undefined, '']) {
      expect(() =>
        guardCon(configurada).canActivate(contextoCon({ 'x-api-key': 'cualquiera' })),
      ).toThrow(ServiceUnavailableException);
    }
  });
});
