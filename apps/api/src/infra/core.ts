// Everything with side effects, built once and injected. Tests replace the clock.
import { Global, Module, type DynamicModule } from '@nestjs/common';
import { createDb, type Db } from '@kitty/db/client';
import Redis from 'ioredis';
import type { Env } from '../config/env';
import { createLogger, type Logger } from '../common/logger';
import { createLimiter, type Limiter } from '../common/rate-limit/limiter';
import { createPolicies, type Policy, type PolicyName } from '../common/rate-limit/policies';
import { createAccessTokens, type AccessTokens } from '../modules/auth/domain/access-token';

export const CORE = Symbol('core');

export type Core = {
  readonly env: Env;
  readonly db: Db;
  readonly redis: Redis;
  readonly now: () => Date;
  readonly logger: Logger;
  readonly limiter: Limiter;
  readonly policies: Record<PolicyName, Policy>;
  readonly accessTokens: AccessTokens;
  readonly close: () => Promise<void>;
};

export type CoreOverrides = { readonly now?: () => Date; readonly logger?: Logger };

export const createCore = (env: Env, overrides: CoreOverrides = {}): Core => {
  const now = overrides.now ?? (() => new Date());
  const logger = overrides.logger ?? createLogger(env.LOG_LEVEL);
  const db = createDb(env.DATABASE_URL);
  // Fail fast while disconnected instead of queueing commands behind a dead Redis.
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
  redis.on('error', (error) => logger.warn({ reason: error.message }, 'redis error'));
  return {
    env,
    db,
    redis,
    now,
    logger,
    limiter: createLimiter({ redis, prefix: env.RL_KEY_PREFIX, now: () => now().getTime() }),
    policies: createPolicies(env),
    accessTokens: createAccessTokens({
      secret: env.JWT_ACCESS_SECRET,
      ttlSec: env.JWT_ACCESS_TTL_SEC,
      now,
    }),
    close: async () => {
      redis.disconnect();
      await db.$disconnect();
    },
  };
};

@Global()
@Module({})
export class CoreModule {
  static register(core: Core): DynamicModule {
    return { module: CoreModule, providers: [{ provide: CORE, useValue: core }], exports: [CORE] };
  }
}
