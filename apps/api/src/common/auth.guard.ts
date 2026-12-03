import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { createParamDecorator } from '@nestjs/common';
import type { Request } from 'express';
import { CORE, type Core } from '../infra/core';
import { apiError } from './errors';
import type { Identity } from './rate-limit/policies';

export type AuthedRequest = Request & { identity?: Identity };

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(CORE) private readonly core: Core) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    const identity =
      scheme === 'Bearer' && token ? await this.core.accessTokens.verify(token) : undefined;
    if (!identity) throw apiError('UNAUTHORIZED');
    req.identity = identity;
    return true;
  }
}

export const Who = createParamDecorator((_data: unknown, context: ExecutionContext): Identity => {
  const identity = context.switchToHttp().getRequest<AuthedRequest>().identity;
  if (!identity) throw apiError('UNAUTHORIZED');
  return identity;
});
