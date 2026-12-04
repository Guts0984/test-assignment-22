import { randomUUID } from 'node:crypto';
import { createTempDb } from '@kitty/db/testing/temp-db';
import { addExpense } from '@kitty/shared/sync/local/commands';
import { pendingCount } from '@kitty/shared/sync/local/queries';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { burst, client, createGroup, join, register, type Account } from '../attacker/client';
import { createDevice, createMutation, expenseData } from '../attacker/device';
import { assertMoney } from '../attacker/money';
import { createProxy } from '../attacker/net';
import { startApi, type TestApi } from '../attacker/server';

let temp: Awaited<ReturnType<typeof createTempDb>>;
let a: TestApi;
let b: TestApi;
let owner: Account;
let friend: Account;

beforeAll(async () => {
  temp = await createTempDb();
  a = await startApi({}, { databaseUrl: temp.url });
  b = await startApi({}, { databaseUrl: temp.url });
  owner = await register(a.port, 'Owner');
  friend = await register(a.port, 'Friend');
});
afterAll(async () => {
  await a.stop();
  await b.stop();
  await temp.drop();
});

const group = async () => {
  const id = await createGroup(owner);
  await join(id, owner, friend);
  return id;
};
const data = (amount = 10_000) => expenseData(owner.userId, [owner.userId, friend.userId], amount);
const count = (groupId: string) => a.core.db.expense.count({ where: { groupId } });
const push = (mutations: unknown[], who = owner) =>
  who.http.post('/sync/push', { body: { deviceId: who.deviceId, mutations } });

describe('lost responses and kills', () => {
  it('creates one expense when the server commits but the answer is lost three times', async () => {
    const groupId = await group();
    const phone = await createDevice({ account: owner, port: a.port });
    await phone.sync();
    const proxy = await createProxy(a.port, 18_081);
    try {
      await addExpense(phone.deps(), groupId, data());
      phone.state.port = proxy.port;
      await proxy.dropResponses();
      for (let attempt = 0; attempt < 3; attempt += 1) {
        expect((await phone.sync()).ok).toBe(false);
      }
      // The server already has it, the phone still queues it.
      expect(await count(groupId)).toBe(1);
      expect(await pendingCount(phone.db())).toBe(1);
      await proxy.heal();
      expect((await phone.sync()).ok).toBe(true);
      expect(await pendingCount(phone.db())).toBe(0);
      expect(await count(groupId)).toBe(1);
      expect(await a.core.db.history.count({ where: { groupId, entityType: 'expense' } })).toBe(1);
      await assertMoney(a.core.db, groupId);
    } finally {
      await proxy.remove();
      phone.destroy();
    }
  });

  it('loses and doubles nothing when the app is killed mid-send (20 rounds)', async () => {
    const groupId = await group();
    const phone = await createDevice({ account: owner, port: a.port });
    await phone.sync();
    const proxy = await createProxy(a.port, 18_082);
    try {
      phone.state.port = proxy.port;
      await proxy.latency(40);
      for (let round = 0; round < 20; round += 1) {
        await addExpense(phone.deps(), groupId, data(100 + round));
        const inFlight = phone.sync().catch(() => undefined);
        // Kill at a different point of the round trip each time.
        await new Promise((resolve) => setTimeout(resolve, (round * 7) % 60));
        await phone.kill();
        await inFlight;
      }
      await proxy.heal();
      await phone.sync();
      expect(await pendingCount(phone.db())).toBe(0);
      expect(await count(groupId)).toBe(20);
      const balances = await assertMoney(a.core.db, groupId);
      expect(await phone.balances(groupId)).toEqual(
        new Map([...balances].sort(([x], [y]) => (x < y ? -1 : 1))),
      );
    } finally {
      await proxy.remove();
      phone.destroy();
    }
  });
});

describe('duplicates', () => {
  it('applies one mutation sent 10 times in parallel to both copies (20 rounds)', async () => {
    const groupId = await group();
    for (let round = 0; round < 20; round += 1) {
      const mutation = createMutation(groupId, data());
      const body = { deviceId: owner.deviceId, mutations: [mutation] };
      const replies = await burst(10, (i) =>
        client({ port: i % 2 ? a.port : b.port, token: owner.accessToken }).post('/sync/push', {
          body,
        }),
      );
      expect(replies.map((r) => r.status)).toEqual(Array(10).fill(200));
      expect(replies.every((r) => r.body.results[0].status === 'applied')).toBe(true);
      expect(replies.filter((r) => !r.body.results[0].replayed)).toHaveLength(1);
    }
    expect(await count(groupId)).toBe(20);
    expect(await a.core.db.history.count({ where: { groupId, entityType: 'expense' } })).toBe(20);
    await assertMoney(a.core.db, groupId);
  });

  it('refuses the same key with another payload and writes nothing', async () => {
    const groupId = await group();
    const mutation = createMutation(groupId, data(500));
    await push([mutation]);
    const changed = { ...mutation, data: data(999_999), expenseId: randomUUID() };
    const reply = await push([changed]);
    expect(reply.body.results[0]).toMatchObject({
      status: 'rejected',
      code: 'IDEMPOTENCY_KEY_REUSED',
    });
    // Another user cannot read or reuse the key either.
    const stolen = await push([mutation], friend);
    expect(stolen.body.results[0].code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(await count(groupId)).toBe(1);
    await assertMoney(a.core.db, groupId);
  });

  it('lets one key win when copies race in two different groups (20 rounds)', async () => {
    // Different groups take different row locks, so only the key's own constraint can stop this.
    const groups = [await group(), await group()];
    for (let round = 0; round < 20; round += 1) {
      const id = randomUUID();
      const replies = await burst(2, (index) =>
        push([{ ...createMutation(groups[index] ?? '', data(300)), id }]),
      );
      const statuses = replies.map((r) => r.body.results?.[0]?.status ?? r.status);
      expect(statuses.sort()).toEqual(['applied', 'rejected']);
      expect(await a.core.db.processedMutation.count({ where: { mutationId: id } })).toBe(1);
    }
    expect((await count(groups[0] ?? '')) + (await count(groups[1] ?? ''))).toBe(20);
    for (const id of groups) await assertMoney(a.core.db, id);
  });

  it('applies 49 valid items once around 1 invalid one, also on retry', async () => {
    const groupId = await group();
    const batch: unknown[] = Array.from({ length: 49 }, (_, i) =>
      createMutation(groupId, data(100 + i)),
    );
    const bad = {
      ...createMutation(groupId, data()),
      data: { ...data(), money: { amountMinor: 1.5, currency: 'UAH' } },
    };
    batch.splice(20, 0, bad);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const reply = await push(batch);
      const results = reply.body.results as { id: string; status: string; code?: string }[];
      expect(results.filter((r) => r.status === 'applied')).toHaveLength(49);
      expect(results[20]).toMatchObject({ id: bad.id, code: 'VALIDATION_FAILED' });
    }
    expect(await count(groupId)).toBe(49);
    await assertMoney(a.core.db, groupId);
  });
});

describe('catching up', () => {
  it('sends 500 offline changes in at most 5 requests, each applied once', async () => {
    const groupId = await group();
    const phone = await createDevice({ account: owner, port: a.port });
    await phone.sync();
    phone.offline();
    for (let i = 0; i < 500; i += 1) await addExpense(phone.deps(), groupId, data(100 + i));
    expect((await phone.sync()).ok).toBe(false);
    phone.online();
    phone.state.requests = 0;
    expect((await phone.sync()).ok).toBe(true);
    expect(phone.state.requests).toBeLessThanOrEqual(5);
    expect(await count(groupId)).toBe(500);
    await assertMoney(a.core.db, groupId);
    phone.destroy();
  });

  it('runs the same number of SQL statements for 1, 10, 100 and 500 changes', async () => {
    const counts: number[] = [];
    for (const size of [1, 10, 100, 500]) {
      const groupId = await group();
      const reply = await push(
        Array.from({ length: size }, (_, i) => createMutation(groupId, data(100 + i))),
      );
      expect(reply.body.results).toHaveLength(size);
      counts.push(Number(reply.headers['x-query-count']));
      await assertMoney(a.core.db, groupId);
    }
    // BEGIN, the group locks, one read, one write, COMMIT.
    expect(counts[0]).toBe(5);
    expect(new Set(counts).size).toBe(1);
  });

  it('runs the same statements however many rate dates a batch needs', async () => {
    const counts: number[] = [];
    let day = 0;
    for (const size of [2, 40]) {
      const groupId = await group();
      const reply = await push(
        Array.from({ length: size }, () => {
          // Fresh dates each time, so nothing is cached yet.
          const date = new Date(Date.UTC(2026, 0, 1 + day++)).toISOString().slice(0, 10);
          return createMutation(groupId, {
            ...data(100),
            date,
            money: { amountMinor: 100, currency: 'USD' },
          });
        }),
      );
      expect(reply.body.results).toHaveLength(size);
      counts.push(Number(reply.headers['x-query-count']));
      expect(await a.core.db.expense.count({ where: { groupId, rateStatus: 'fixed' } })).toBe(size);
      await assertMoney(a.core.db, groupId);
    }
    expect(new Set(counts).size).toBe(1);
  });
});

describe('pull', () => {
  it('sends a new phone no tombstones, and a synced phone the deletion', async () => {
    const groupId = await group();
    const kept = createMutation(groupId, data(100));
    const gone = createMutation(groupId, data(200));
    expect((await push([kept, gone])).status).toBe(200);
    // The owner is in the other tests' groups too: only this group's records are compared.
    const pull = async (cursors: Record<string, number>) => {
      const body = (await owner.http.post('/sync/pull', { body: { cursors } })).body as {
        expenses: { id: string; groupId: string; deletedAt: string | null }[];
        cursors: Record<string, number>;
      };
      return { ...body, expenses: body.expenses.filter((e) => e.groupId === groupId) };
    };
    const before = await pull({});
    expect(
      (
        await push([
          { id: randomUUID(), groupId, type: 'expense.delete', expenseId: gone.expenseId },
        ])
      ).status,
    ).toBe(200);
    // A phone that never had the group gets only what exists.
    expect((await pull({})).expenses.map((e) => e.id)).toEqual([kept.expenseId]);
    // A phone that synced before gets the tombstone, and only what changed since.
    const since = await pull(before.cursors);
    expect(since.expenses.map((e) => [e.id, e.deletedAt !== null])).toEqual([
      [gone.expenseId, true],
    ]);
  });
});
