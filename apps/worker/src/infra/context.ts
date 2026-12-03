// Everything with side effects, built once and injected. Tests replace the clock.
import { createDb, type Db } from '@kitty/db/client';
import { httpRate, type RateLookup } from '@kitty/db/seed/seed';
import { createStorage, type Storage } from '@kitty/db/storage';
import { Emitter } from '@socket.io/redis-emitter';
import Redis from 'ioredis';
import pino, { type Logger } from 'pino';
import type { Env } from '../config/env';
import { httpPush, type SendPush } from './push-provider';

export type Context = {
  readonly env: Env;
  readonly db: Db;
  readonly redis: Redis;
  readonly storage: Storage;
  readonly rates: RateLookup;
  readonly push: SendPush;
  /** Tells connected phones, through every api copy, that a group changed. */
  readonly groupChanged: (groupId: string, version: number) => void;
  readonly now: () => Date;
  readonly logger: Logger;
  readonly close: () => Promise<void>;
};

export const createContext = (env: Env, now: () => Date = () => new Date()): Context => {
  const logger = pino({ level: env.LOG_LEVEL });
  const db = createDb(env.DATABASE_URL);
  // BullMQ requires unlimited retries on its blocking connection.
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  redis.on('error', (error) => logger.warn({ reason: error.message }, 'redis error'));
  const emitter = new Emitter(redis, { key: `${env.RL_KEY_PREFIX}:socket.io` });
  return {
    env,
    db,
    redis,
    storage: createStorage({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      bucket: env.S3_BUCKET,
      accessKey: env.MINIO_ROOT_USER,
      secretKey: env.MINIO_ROOT_PASSWORD,
    }),
    rates: httpRate(env.RATES_URL),
    push: httpPush({ url: env.PUSH_URL, apiKey: env.PUSH_STUB_API_KEY }),
    groupChanged: (groupId, version) =>
      void emitter.to(`group:${groupId}`).emit('group.changed', { groupId, version }),
    now,
    logger,
    close: async () => {
      redis.disconnect();
      await db.$disconnect();
    },
  };
};
