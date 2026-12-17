import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from './roles.guard';

describe('RolesGuard', () => {
  const reflector = new Reflector();
  const guard = new RolesGuard(reflector);

  function contextWithUserAndRoles(
    rol: 'admin' | 'regular',
    requiredRoles: string[] | undefined,
  ): ExecutionContext {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(requiredRoles);
    return {
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({
        getRequest: () => ({ user: { rol } }),
      }),
    } as unknown as ExecutionContext;
  }

  it('allows access when no roles are required', () => {
    expect(
      guard.canActivate(contextWithUserAndRoles('regular', undefined)),
    ).toBe(true);
  });

  it('allows access when the user has one of the required roles', () => {
    expect(guard.canActivate(contextWithUserAndRoles('admin', ['admin']))).toBe(
      true,
    );
  });

  it('throws ForbiddenException when the user lacks the required role', () => {
    expect(() =>
      guard.canActivate(contextWithUserAndRoles('regular', ['admin'])),
    ).toThrow(ForbiddenException);
  });
});
