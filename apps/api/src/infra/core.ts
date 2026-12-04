// Everything with side effects, built once and injected. Tests replace the clock.
import { Global, Module, type DynamicModule } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { openDatabase, type Db, type Sql } from '@kitty/db/client';
import { httpRate, type RateLookup } from '@kitty/db/seed/seed';
import { createStorage, type Storage } from '@kitty/db/storage';
import Redis from 'ioredis';
import type { Env } from '../config/env';
import { createLogger, type Logger } from '../common/logger';
import { createLimiter, type Limiter } from '../common/rate-limit/limiter';
import { createPolicies, type Policy, type PolicyName } from '../common/rate-limit/policies';
import { createRevocations, type Revocations } from '../common/revocations';
import { knownDevice } from '../modules/auth/repo/sessions';
import { createAccessTokens, type AccessTokens } from '../modules/auth/domain/access-token';
import { createRealtime, type Realtime } from '../modules/realtime/realtime';
import { createJobs, type Jobs } from './jobs';

export const CORE = Symbol('core');

export type Core = {
  readonly env: Env;
  readonly db: Db;
  /** Plain pg on the same pool, for the sync path. */
  readonly sql: Sql;
  readonly redis: Redis;
  readonly now: () => Date;
  readonly logger: Logger;
  readonly limiter: Limiter;
  readonly revocations: Revocations;
  readonly policies: Record<PolicyName, Policy>;
  readonly accessTokens: AccessTokens;
  readonly realtime: Realtime;
  readonly rates: RateLookup;
  readonly jobs: Jobs;
  readonly storage: Storage;
  /** SQL statements of the current request, for QUERY_COUNTER. */
  readonly queries: AsyncLocalStorage<{ count: number }>;
  readonly close: () => Promise<void>;
};

export type CoreOverrides = { readonly now?: () => Date; readonly logger?: Logger };

export const createCore = (env: Env, overrides: CoreOverrides = {}): Core => {
  const now = overrides.now ?? (() => new Date());
  const logger = overrides.logger ?? createLogger(env.LOG_LEVEL);
  const queries = new AsyncLocalStorage<{ count: number }>();
  const { db, sql } = openDatabase(env.DATABASE_URL, {
    onQuery: () => {
      const store = queries.getStore();
      if (store) store.count += 1;
    },
  });
  // Fail fast while disconnected instead of queueing commands behind a dead Redis.
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
  redis.on('error', (error) => logger.warn({ reason: error.message }, 'redis error'));
  const revocations = createRevocations({
    redis,
    prefix: env.RL_KEY_PREFIX,
    ttlSec: env.JWT_ACCESS_TTL_SEC,
    now,
  });
  const accessTokens = createAccessTokens({
    revokedAt: revocations.revokedAt,
    secret: env.JWT_ACCESS_SECRET,
    ttlSec: env.JWT_ACCESS_TTL_SEC,
    now,
  });
  const realtime = createRealtime({ db, redis, accessTokens, logger, prefix: env.RL_KEY_PREFIX });
  const jobs = createJobs({ redisUrl: env.REDIS_URL, prefix: env.QUEUE_PREFIX, logger });
  return {
    env,
    db,
    sql,
    redis,
    now,
    logger,
    limiter: createLimiter({ redis, prefix: env.RL_KEY_PREFIX, now: () => now().getTime() }),
    policies: createPolicies(env, knownDevice(db)),
    accessTokens,
    revocations,
    realtime,
    rates: httpRate(env.RATES_URL),
    jobs,
    storage: createStorage({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      bucket: env.S3_BUCKET,
      accessKey: env.MINIO_ROOT_USER,
      secretKey: env.MINIO_ROOT_PASSWORD,
    }),
    queries,
    close: async () => {
      await realtime.close();
      await jobs.close();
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
