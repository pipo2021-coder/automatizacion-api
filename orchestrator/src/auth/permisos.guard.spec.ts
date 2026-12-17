import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PermisosGuard } from './permisos.guard';

describe('PermisosGuard', () => {
  const reflector = new Reflector();
  const guard = new PermisosGuard(reflector);

  function contexto(
    user: { rol: 'admin' | 'regular'; permisos?: string[] },
    requeridos: string[] | undefined,
  ): ExecutionContext {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(requeridos);
    return {
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({
        getRequest: () => ({ user }),
      }),
    } as unknown as ExecutionContext;
  }

  it('allows access when no permisos are required', () => {
    expect(
      guard.canActivate(contexto({ rol: 'regular', permisos: [] }, undefined)),
    ).toBe(true);
  });

  it('allows access when the metadata is an empty array', () => {
    expect(
      guard.canActivate(contexto({ rol: 'regular', permisos: [] }, [])),
    ).toBe(true);
  });

  it('always allows an admin regardless of permisos', () => {
    expect(
      guard.canActivate(contexto({ rol: 'admin', permisos: [] }, ['render'])),
    ).toBe(true);
  });

  it('allows a regular user holding the required permiso', () => {
    expect(
      guard.canActivate(
        contexto({ rol: 'regular', permisos: ['prensa'] }, ['prensa']),
      ),
    ).toBe(true);
  });

  it('allows a regular user holding ANY of the required permisos (OR)', () => {
    expect(
      guard.canActivate(
        contexto({ rol: 'regular', permisos: ['render'] }, [
          'prensa',
          'render',
        ]),
      ),
    ).toBe(true);
  });

  it('throws ForbiddenException when the user lacks every required permiso', () => {
    expect(() =>
      guard.canActivate(
        contexto({ rol: 'regular', permisos: ['prensa'] }, ['render']),
      ),
    ).toThrow(ForbiddenException);
  });

  it('treats a legacy token without the permisos field as an empty array', () => {
    expect(() =>
      guard.canActivate(contexto({ rol: 'regular' }, ['render'])),
    ).toThrow(ForbiddenException);
  });

  it('treats a non-array permisos value (malformed payload) as an empty array', () => {
    expect(() =>
      guard.canActivate(
        contexto(
          { rol: 'regular', permisos: 'render' as unknown as string[] },
          ['render'],
        ),
      ),
    ).toThrow(ForbiddenException);
  });
});
