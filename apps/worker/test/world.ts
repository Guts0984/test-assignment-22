// A real api, the real push stub and real worker contexts over one throwaway database.
import { randomBytes, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createTempDb } from '@kitty/db/testing/temp-db';
import { register, type Account } from '../../api/test/attacker/client';
import { createMutation, expenseData } from '../../api/test/attacker/device';
import { startApi } from '../../api/test/attacker/server';
import { createPushServer, type SentPush } from '../../../infra/stubs/push/src/server';
import { loadEnv } from '../src/config/env';
import { createContext, type Context } from '../src/infra/context';

const API_KEY = 'test-push-key-0123456789';

export const listen = async (server: Server): Promise<string> => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

export const createWorld = async (overrides: Record<string, string> = {}) => {
  const temp = await createTempDb();
  const suffix = randomBytes(6).toString('hex');
  const shared = {
    RL_KEY_PREFIX: `test-${suffix}`,
    QUEUE_PREFIX: `test-${suffix}`,
    S3_BUCKET: `test-${suffix}`,
    S3_ENDPOINT: `http://127.0.0.1:${process.env.MINIO_HOST_PORT ?? '9000'}`,
    PUBLIC_UPLOAD_ORIGINS: `http://127.0.0.1:${process.env.MINIO_HOST_PORT ?? '9000'}`,
    ...overrides,
  };
  const api = await startApi(shared, { databaseUrl: temp.url });
  await api.core.storage.ensureBucket();
  const stub = createPushServer({ apiKey: API_KEY, now: api.clock.now });
  const pushUrl = await listen(stub);

  const workerEnv = (extra: Record<string, string> = {}): Record<string, string> => ({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: temp.url,
    REDIS_URL: api.core.env.REDIS_URL,
    PUSH_URL: pushUrl,
    PUSH_STUB_API_KEY: API_KEY,
    RATES_URL: api.core.env.RATES_URL,
    MINIO_ROOT_USER: api.core.env.MINIO_ROOT_USER,
    MINIO_ROOT_PASSWORD: api.core.env.MINIO_ROOT_PASSWORD,
    ...shared,
    ...extra,
  });
  const contexts: Context[] = [];
  const worker = (extra: Record<string, string> = {}): Context => {
    const context = createContext(loadEnv(workerEnv(extra)), api.clock.now);
    contexts.push(context);
    return context;
  };

  /** A signed-in phone that has registered for pushes. */
  const phone = async (name: string): Promise<Account & { pushToken: string }> => {
    const account = await register(api.port, name);
    const pushToken = `token-${randomUUID()}`;
    const reply = await account.http.put('/devices/current', {
      body: { pushToken, platform: 'android' },
    });
    if (reply.status !== 204) throw new Error(`device: ${reply.status}`);
    return { ...account, pushToken };
  };

  const spend = async (
    author: Account,
    groupId: string,
    participants: readonly Account[],
    overrides: Parameters<typeof expenseData>[3] = {},
    amountMinor = 90_000,
  ): Promise<string> => {
    const ids = participants.map((p) => p.userId);
    const mutation = createMutation(
      groupId,
      expenseData(author.userId, ids, amountMinor, overrides),
    );
    const reply = await author.http.post('/sync/push', {
      body: { deviceId: author.deviceId, mutations: [mutation] },
    });
    if (reply.body.results?.[0]?.status !== 'applied') throw new Error(`spend: ${reply.text}`);
    return mutation.expenseId;
  };

  const sent = async (token?: string): Promise<SentPush[]> => {
    const all = (await (await fetch(`${pushUrl}/sent`)).json()) as SentPush[];
    return token ? all.filter((p) => p.token === token) : all;
  };

  return {
    api,
    pushUrl,
    worker,
    workerEnv,
    phone,
    spend,
    sent,
    close: async (): Promise<void> => {
      for (const context of contexts) await context.close();
      await api.stop();
      stub.close();
      stub.closeAllConnections();
      await temp.drop();
    },
  };
};

export type World = Awaited<ReturnType<typeof createWorld>>;
