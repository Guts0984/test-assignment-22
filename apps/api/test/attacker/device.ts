// A simulated phone: the real sync engine from packages/shared on a real SQLite file.
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuidv7 } from '@kitty/shared/ids';
import { err, ok } from '@kitty/shared/result';
import type { ExpenseData } from '@kitty/shared/schemas/expense';
import {
  syncOnce,
  type EngineDeps,
  type Transport,
  type TransportError,
} from '@kitty/shared/sync/local/engine';
import { migrate } from '@kitty/shared/sync/local/migrations';
import { readBalances, setUser } from '@kitty/shared/sync/local/queries';
import { createNodeSqlite, type NodeSqlite } from '@kitty/shared/testing/node-sqlite';
import { client, type Account } from './client';

export const createDevice = async (options: {
  account: Account;
  port: number;
  batchSize?: number;
}) => {
  const dir = mkdtempSync(join(tmpdir(), 'kitty-device-'));
  const file = join(dir, 'device.db');
  const state = { port: options.port, online: true, requests: 0, queries: [] as number[] };
  let db: NodeSqlite;

  const call = async (path: string, body: unknown) => {
    if (!state.online) return err<TransportError>({ kind: 'network' });
    state.requests += 1;
    try {
      const reply = await client({ port: state.port, token: options.account.accessToken }).post(
        path,
        { body },
      );
      if (reply.status !== 200) {
        const code = String(reply.body?.error?.code ?? reply.status);
        return err<TransportError>({ kind: reply.status === 401 ? 'auth' : 'server', code });
      }
      if (reply.body === undefined) return err<TransportError>({ kind: 'network' });
      state.queries.push(Number(reply.headers['x-query-count'] ?? 0));
      return ok(reply.body as unknown);
    } catch {
      return err<TransportError>({ kind: 'network' });
    }
  };
  const transport: Transport = {
    push: (request) => call('/sync/push', request),
    pull: (request) => call('/sync/pull', request),
  };

  const open = async () => {
    db = createNodeSqlite(file);
    await migrate(db);
    await setUser(db, options.account.userId);
  };
  await open();

  const deps = (): EngineDeps => ({
    db,
    now: () => new Date(),
    newId: () => uuidv7(Date.now(), randomBytes(10)),
    transport,
    deviceId: options.account.deviceId,
    batchSize: options.batchSize ?? 200,
  });

  return {
    state,
    userId: options.account.userId,
    deps,
    db: () => db,
    sync: () => syncOnce(deps()),
    offline: () => void (state.online = false),
    online: () => void (state.online = true),
    /** Drops all memory; only what SQLite persisted survives. */
    kill: async () => {
      db.close();
      await open();
    },
    balances: (groupId: string) => readBalances(db, groupId),
    rows: (sql: string, params: (string | number)[] = []) => db.query(sql, params),
    destroy: () => {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
};
export type Device = Awaited<ReturnType<typeof createDevice>>;

export const expenseData = (
  payer: string,
  participants: readonly string[],
  amountMinor = 10_000,
  overrides: Partial<ExpenseData> = {},
): ExpenseData => ({
  title: 'Dinner',
  category: 'food',
  date: '2026-03-10',
  money: { amountMinor, currency: 'UAH' },
  payers: [{ userId: payer, amountMinor }],
  split: { mode: 'equal', participants: participants.map((userId) => ({ userId })) },
  receiptId: null,
  note: '',
  ...overrides,
});

export const createMutation = (groupId: string, data: ExpenseData) => ({
  id: randomUUID(),
  groupId,
  type: 'expense.create' as const,
  expenseId: randomUUID(),
  data,
});
