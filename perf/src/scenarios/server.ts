// Process 10: 200 devices sync at once through nginx and both api copies.
import { randomUUID } from 'node:crypto';
import { uuidv7 } from '@kitty/shared/ids';
import type { LoadGroup } from '../datagen.ts';
import type { Metric } from '../report.ts';
import { metric } from './context.ts';

type Device = {
  readonly id: string;
  readonly userId: string;
  readonly groupId: string;
  readonly people: readonly string[];
  token: string;
  cursors: Record<string, number>;
};
type Timed = {
  readonly ms: number;
  readonly status: number;
  readonly body: unknown;
  readonly queries: number;
};

const post = async (api: string, path: string, body: unknown, token?: string): Promise<Timed> => {
  const t0 = performance.now();
  const response = await fetch(`${api}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const parsed: unknown = await response.json();
  return {
    ms: performance.now() - t0,
    status: response.status,
    body: parsed,
    queries: Number(response.headers.get('x-query-count') ?? NaN),
  };
};

const expense = (groupId: string, payer: string, people: readonly string[]) => ({
  id: uuidv7(Date.now(), crypto.getRandomValues(new Uint8Array(16))),
  groupId,
  type: 'expense.create',
  expenseId: uuidv7(Date.now(), crypto.getRandomValues(new Uint8Array(16))),
  data: {
    title: 'Load',
    category: 'food',
    date: new Date().toISOString().slice(0, 10),
    money: { amountMinor: 4_000, currency: 'UAH' },
    payers: [{ userId: payer, amountMinor: 4_000 }],
    split: { mode: 'equal', participants: people.map((userId) => ({ userId })) },
    receiptId: null,
    note: '',
  },
});

const inBatches = async <T, R>(items: readonly T[], size: number, run: (item: T) => Promise<R>) => {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size)
    out.push(...(await Promise.all(items.slice(i, i + size).map(run))));
  return out;
};

type PullBody = { cursors?: Record<string, number> };

export const serverLoad = async (input: {
  api: string;
  groups: readonly LoadGroup[];
  emails: readonly string[];
  userIds: readonly string[];
  password: string;
  devices: number;
  rounds: number;
  log: (line: string) => void;
}): Promise<Metric[]> => {
  const { api } = input;
  const accounts = input.emails.length;
  // Device i is session i / 20 of account i % 20 and writes to that account's (i / 20)-th group.
  const groupOf = (userId: string, session: number): LoadGroup => {
    const mine = input.groups.filter((g) => g.memberIds.includes(userId));
    const group = mine[session % mine.length];
    if (!group) throw new Error('perf: an account has no load group');
    return group;
  };
  // Signing in is not part of a sync: it happens before the clock starts.
  const devices: Device[] = await inBatches(
    Array.from({ length: input.devices }, (_, i) => i),
    20,
    async (i) => {
      const index = i % accounts;
      const userId = input.userIds[index] ?? '';
      const group = groupOf(userId, Math.floor(i / accounts));
      const id = randomUUID();
      const reply = await post(api, '/auth/login', {
        email: input.emails[index],
        password: input.password,
        deviceId: id,
        platform: i % 2 ? 'ios' : 'android',
      });
      const tokens = (reply.body as { tokens?: { accessToken: string } }).tokens;
      if (!tokens) throw new Error(`perf: login failed (${reply.status})`);
      return {
        id,
        userId,
        groupId: group.id,
        people: group.memberIds,
        token: tokens.accessToken,
        cursors: {},
      };
    },
  );
  // Every device already holds all of its groups, as a phone that synced before would: one
  // full pull per account before the clock, and its cursors go to each of its devices.
  const synced = new Map<string, Record<string, number>>();
  for (const d of devices) {
    const cursors =
      synced.get(d.userId) ??
      ((await post(api, '/sync/pull', { cursors: {} }, d.token)).body as PullBody).cursors ??
      {};
    synced.set(d.userId, cursors);
    d.cursors = { ...cursors };
  }

  const latencies: number[] = [];
  const failures: string[] = [];
  for (let round = 0; round < input.rounds; round += 1) {
    await Promise.all(
      devices.map(async (d) => {
        const pushed = await post(
          api,
          '/sync/push',
          { deviceId: d.id, mutations: [expense(d.groupId, d.userId, d.people)] },
          d.token,
        );
        const pulled = await post(api, '/sync/pull', { cursors: d.cursors }, d.token);
        latencies.push(pushed.ms, pulled.ms);
        for (const [path, reply] of [
          ['push', pushed],
          ['pull', pulled],
        ] as const) {
          if (reply.status !== 200)
            failures.push(`${path} ${reply.status} ${JSON.stringify(reply.body)}`);
        }
        d.cursors = { ...d.cursors, ...(pulled.body as PullBody).cursors };
      }),
    );
  }
  if (failures.length > 0) {
    throw new Error(
      `perf: ${failures.length} requests failed under load: ${failures.slice(0, 3).join('; ')}`,
    );
  }

  // Statements per push for 1, 10, 100 and 500 changes: the count must not grow.
  const counts: number[] = [];
  const probe = devices[0];
  for (const n of [1, 10, 100, 500]) {
    const mutations = Array.from({ length: n }, () =>
      expense(probe?.groupId ?? '', probe?.userId ?? '', probe?.people ?? []),
    );
    counts.push(
      (await post(api, '/sync/push', { deviceId: probe?.id, mutations }, probe?.token)).queries,
    );
  }
  input.log(
    `p10: ${latencies.length} requests; SQL per push for 1/10/100/500 changes: ${counts.join('/')}`,
  );
  if (counts.some((c) => Number.isNaN(c))) throw new Error('perf: QUERY_COUNTER is off on the api');
  return [
    metric(
      10,
      `Sync server: ${input.devices} devices at once (push + pull)`,
      'ms',
      'max',
      100,
      latencies,
    ),
    metric(10, 'Sync server: extra SQL statements at 500 vs 1 change', 'statements', 'max', 0, [
      Math.max(...counts) - Math.min(...counts),
    ]),
  ];
};
