// Boots the real api (all middleware, guards and filters) on an ephemeral port, with a
// throwaway Postgres database and a private Redis key prefix.
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createTempDb, loadRootEnv } from '@kitty/db/testing/temp-db';
import { createLogger } from '../../src/common/logger';
import { createApp } from '../../src/bootstrap';
import { loadEnv } from '../../src/config/env';
import { createCore, type Core } from '../../src/infra/core';
import { createClock, type Clock } from './clock';

export type TestApi = {
  readonly port: number;
  readonly core: Core;
  readonly clock: Clock;
  readonly logs: () => string;
  readonly stop: () => Promise<void>;
};

const loose = {
  RL_LOGIN_IP_MAX: '100000',
  RL_LOGIN_EMAIL_MAX: '100000',
  RL_REGISTER_IP_MAX: '100000',
  RL_REFRESH_IP_MAX: '100000',
  RL_INVITE_IP_MAX: '100000',
  RL_SYNC_DEVICE_MAX: '100000',
};

export const testEnv = (databaseUrl: string, overrides: Record<string, string> = {}) => {
  loadRootEnv();
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) throw new Error('REDIS_URL is not set: copy .env.example to .env');
  return loadEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: databaseUrl,
    REDIS_URL: redisUrl,
    JWT_ACCESS_SECRET: 'test-access-secret-0123456789-0123456789',
    REFRESH_TOKEN_PEPPER: 'test-refresh-pepper-0123456789-0123456789',
    // Cheap hashing keeps the suite fast; production cost is set by env.
    ARGON2_MEMORY_KIB: '64',
    ARGON2_TIME_COST: '1',
    RL_KEY_PREFIX: `test-${randomBytes(6).toString('hex')}`,
    QUEUE_PREFIX: `test-${randomBytes(6).toString('hex')}`,
    RATES_URL: `http://127.0.0.1:${process.env.RATES_HOST_PORT ?? '4001'}`,
    QUERY_COUNTER: 'true',
    MINIO_ROOT_USER: process.env.MINIO_ROOT_USER ?? '',
    MINIO_ROOT_PASSWORD: process.env.MINIO_ROOT_PASSWORD ?? '',
    S3_ENDPOINT: `http://127.0.0.1:${process.env.MINIO_HOST_PORT ?? '9000'}`,
    PUBLIC_UPLOAD_ORIGINS: `http://127.0.0.1:${process.env.MINIO_HOST_PORT ?? '9000'}`,
    // No proxy in front: X-Forwarded-For from a client must be ignored.
    TRUSTED_PROXY_CIDRS: '10.255.255.1/32',
    ...loose,
    ...overrides,
  });
};

export const startApi = async (
  overrides: Record<string, string> = {},
  shared?: { databaseUrl: string },
): Promise<TestApi> => {
  const temp = shared ? undefined : await createTempDb();
  const databaseUrl = shared?.databaseUrl ?? temp?.url ?? '';
  const clock = createClock();
  const lines: string[] = [];
  const logger = createLogger('info', { write: (line: string) => void lines.push(line) });
  const core = createCore(testEnv(databaseUrl, overrides), { now: clock.now, logger });
  const app = await createApp(core);
  // All interfaces: Toxiproxy reaches the api from its container.
  await app.listen(0, '0.0.0.0');
  await waitForRedis(core);
  const port = (app.getHttpServer().address() as AddressInfo).port;
  return {
    port,
    core,
    clock,
    logs: () => lines.join(''),
    stop: async () => {
      await app.close();
      await core.close();
      await temp?.drop();
    },
  };
};

const waitForRedis = async (core: Core): Promise<void> => {
  if (core.redis.status === 'ready') return;
  await new Promise<void>((resolve) => core.redis.once('ready', () => resolve()));
};
