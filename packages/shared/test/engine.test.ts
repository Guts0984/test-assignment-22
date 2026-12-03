// The client engine on a real SQLite database, with a scripted transport.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fullBalances } from '../src/money/balances';
import { ok, err } from '../src/result';
import type { ExpenseData } from '../src/schemas/expense';
import { mutationSchema, type Mutation, type PushRequest } from '../src/sync/protocol';
import {
  addExpense,
  createGroup,
  deleteExpense,
  editExpense,
  priorSettlements,
  settleSuggested,
} from '../src/sync/local/commands';
import {
  createSyncRunner,
  pullChanges,
  pushOutbox,
  type EngineDeps,
  type Transport,
} from '../src/sync/local/engine';
import { migrate } from '../src/sync/local/migrations';
import { pendingCount, readBalances, readTransfers, setUser } from '../src/sync/local/queries';
import { createNodeSqlite, type NodeSqlite } from '../testing/node-sqlite';
import { uid } from './arbitraries';

const empty = { groups: [], expenses: [], settlements: [], history: [] };
const me = uid(1);
const friend = uid(2);

let dir = '';
let file = '';
let db: NodeSqlite;
let counter = 100;
let sent: Mutation[][] = [];

const ack = (request: PushRequest) => {
  const mutations = request.mutations.map((m) => mutationSchema.parse(m));
  sent.push(mutations);
  return ok({
    results: mutations.map((m) => ({ id: m.id, status: 'applied', replayed: false })),
    snapshot: empty,
  });
};

const online: Transport = {
  push: async (request) => ack(request),
  pull: async () => ok({ ...empty, revokedGroupIds: [], cursors: {} }),
};

const deps = (transport: Transport = online, batchSize = 200): EngineDeps => ({
  db,
  now: () => new Date('2026-03-10T10:00:00Z'),
  newId: () => uid((counter += 1)),
  transport,
  deviceId: uid(9),
  batchSize,
});

const dinner = (amountMinor = 10_000): ExpenseData => ({
  title: 'Dinner',
  category: 'food',
  date: '2026-03-10',
  money: { amountMinor, currency: 'UAH' },
  payers: [{ userId: me, amountMinor }],
  split: { mode: 'equal', participants: [{ userId: me }, { userId: friend }] },
  receiptId: null,
  note: '',
});

const open = async () => {
  db = createNodeSqlite(file);
  await migrate(db);
  await setUser(db, me);
};

const newGroup = () =>
  createGroup(deps(), { name: 'Trip', baseCurrency: 'UAH', userId: me, displayName: 'Anya' });

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'kitty-'));
  file = join(dir, 'device.db');
  sent = [];
  await open();
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const recomputed = async (groupId: string) => {
  const rows = await db.query(
    'SELECT source_id, user_id, net_minor FROM ledger WHERE group_id = ?',
    [groupId],
  );
  return fullBalances(rows.map((r) => new Map([[String(r.user_id), Number(r.net_minor)]])));
};

describe('offline writes', () => {
  it('updates balances and who-pays-whom with no network, and survives a restart', async () => {
    const groupId = await newGroup();
    const id = await addExpense(deps(), groupId, dinner());
    expect(await readTransfers(db, groupId)).toEqual([
      { from: friend, to: me, amountMinor: 5_000 },
    ]);
    await editExpense(deps(), id, dinner(30_000));
    db.close();
    await open();
    expect(await readBalances(db, groupId)).toEqual(
      new Map([
        [me, 15_000],
        [friend, -15_000],
      ]),
    );
    expect(await readBalances(db, groupId)).toEqual(await recomputed(groupId));
    await deleteExpense(deps(), id);
    expect([...(await readBalances(db, groupId)).values()]).toEqual([0, 0]);
    expect(await pendingCount(db)).toBe(4);
  });

  it('keeps a pending foreign expense out of the balances', async () => {
    const groupId = await newGroup();
    await addExpense(deps(), groupId, {
      ...dinner(),
      money: { amountMinor: 10_000, currency: 'USD' },
    });
    expect((await readBalances(db, groupId)).size).toBe(0);
    const [row] = await db.query('SELECT fx_json FROM expenses');
    expect(String(row?.fx_json)).toContain('"pending"');
  });

  it('writes the change and its outbox row together or not at all', async () => {
    const groupId = await newGroup();
    const duplicateId = uid(7_000);
    const fixed = { ...deps(), newId: () => duplicateId };
    await addExpense(fixed, groupId, dinner());
    await expect(addExpense(fixed, groupId, dinner())).rejects.toThrow();
    expect((await db.query('SELECT id FROM expenses')).length).toBe(1);
    expect(await pendingCount(db)).toBe(2);
  });

  it('records one payment for a double tap on the suggested transfer', async () => {
    const groupId = await newGroup();
    await addExpense(deps(), groupId, dinner());
    const transfer = { groupId, from: friend, to: me, amountMinor: 5_000 };
    const priorCount = await priorSettlements(db, groupId, friend, me);
    const [a, b] = await Promise.all([
      settleSuggested(deps(), friend, { ...transfer, priorCount }),
      settleSuggested(deps(), friend, { ...transfer, priorCount }),
    ]);
    expect(a).toBe(b);
    expect((await db.query('SELECT id FROM settlements')).length).toBe(1);
    expect([...(await readBalances(db, groupId)).values()]).toEqual([0, 0]);
  });
});

describe('push', () => {
  it('resends the same ids after a kill between send and acknowledgement', async () => {
    const groupId = await newGroup();
    await addExpense(deps(), groupId, dinner());
    const lost: Transport = {
      ...online,
      push: async (request) => {
        ack(request);
        return err({ kind: 'network' });
      },
    };
    expect((await pushOutbox(deps(lost))).ok).toBe(false);
    db.close();
    await open();
    expect(await pendingCount(db)).toBe(2);
    expect((await pushOutbox(deps())).ok).toBe(true);
    expect(sent[1]?.map((m) => m.id)).toEqual(sent[0]?.map((m) => m.id));
    expect(await pendingCount(db)).toBe(0);
  });

  it('sends 500 changes in three batches, in order', async () => {
    const groupId = await newGroup();
    for (let i = 0; i < 499; i += 1) await addExpense(deps(), groupId, dinner());
    const result = await pushOutbox(deps(online, 200));
    expect(result).toEqual({ ok: true, value: 500 });
    expect(sent.map((batch) => batch.length)).toEqual([200, 200, 100]);
  });

  it('stops instead of looping when the server answers nothing', async () => {
    await newGroup();
    const mute: Transport = {
      ...online,
      push: async () => ok({ results: [], snapshot: empty }),
    };
    expect(await pushOutbox(deps(mute))).toMatchObject({ ok: false });
    expect(await pendingCount(db)).toBe(1);
  });

  it('keeps the queue when the response does not match the contract', async () => {
    await newGroup();
    const junk: Transport = { ...online, push: async () => ok({ results: 'no' }) };
    expect((await pushOutbox(deps(junk))).ok).toBe(false);
    expect(await pendingCount(db)).toBe(1);
  });

  it('shows a rejected change as a notice and removes it from the balances', async () => {
    const groupId = await newGroup();
    await pushOutbox(deps());
    await addExpense(deps(), groupId, dinner());
    const reject: Transport = {
      ...online,
      push: async (request) =>
        ok({
          results: request.mutations.map((m) => ({
            id: (m as Mutation).id,
            status: 'rejected',
            replayed: false,
            code: 'NOT_A_MEMBER',
          })),
          snapshot: empty,
        }),
    };
    await pushOutbox(deps(reject));
    expect((await db.query('SELECT code FROM notices'))[0]?.code).toBe('NOT_A_MEMBER');
    expect((await db.query('SELECT id FROM expenses')).length).toBe(0);
    expect([...(await readBalances(db, groupId)).values()]).toEqual([0, 0]);
  });
});

describe('pull', () => {
  it('purges every trace of a revoked group, queued changes included', async () => {
    const gone = await newGroup();
    const kept = await newGroup();
    await addExpense(deps(), gone, dinner());
    await addExpense(deps(), kept, dinner());
    await db.run('UPDATE groups SET version = 3');
    const revoke: Transport = {
      ...online,
      pull: async () => ok({ ...empty, revokedGroupIds: [gone], cursors: { [kept]: 4 } }),
    };
    await pullChanges(deps(revoke));
    for (const table of ['members', 'expenses', 'ledger', 'balances', 'outbox']) {
      const rows = await db.query(`SELECT group_id FROM ${table}`);
      expect(rows.some((r) => r.group_id === gone)).toBe(false);
      expect(rows.some((r) => r.group_id === kept)).toBe(true);
    }
    expect(await db.query('SELECT id, version FROM groups')).toEqual([{ id: kept, version: 4 }]);
  });
});

describe('sync runner', () => {
  it('never overlaps runs and coalesces requests made during a run', async () => {
    let running = 0;
    let peak = 0;
    let runs = 0;
    const release: (() => void)[] = [];
    const run = createSyncRunner(async () => {
      runs += 1;
      running += 1;
      peak = Math.max(peak, running);
      await new Promise<void>((resolve) => release.push(resolve));
      running -= 1;
      return ok({ pushed: 0, revoked: [] });
    });
    const first = run();
    const rest = [run(), run(), run()];
    release.shift()?.();
    await first;
    await expect.poll(() => release.length).toBe(1);
    release.shift()?.();
    await Promise.all(rest);
    expect({ runs, peak }).toEqual({ runs: 2, peak: 1 });
  });
});
