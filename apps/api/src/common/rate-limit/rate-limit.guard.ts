import {
  Inject,
  Injectable,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { CORE, type Core } from '../../infra/core';
import type { AuthedRequest } from '../auth.guard';
import { apiError } from '../errors';
import type { PolicyName } from './policies';

const KEY = 'rate-limit-policy';
export const RateLimit = (policy: PolicyName) => SetMetadata(KEY, policy);

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(CORE) private readonly core: Core,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const name = this.reflector.get<PolicyName | undefined>(KEY, context.getHandler());
    if (!name) return true;
    const http = context.switchToHttp();
    const req = http.getRequest<AuthedRequest>();
    const policy = this.core.policies[name];
    for (const bucket of await policy.buckets(req, req.identity)) {
      if (bucket.skip && (await bucket.skip())) continue;
      const result = await this.core.limiter(bucket.key, bucket.limit, policy.onOutage);
      if (!result.allowed) {
        http.getResponse<Response>().setHeader('retry-after', String(result.retryAfterSec));
        throw apiError('RATE_LIMITED');
      }
    }
    return true;
  }
}
