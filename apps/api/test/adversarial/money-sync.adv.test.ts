// Settlements, conflicts and exchange rates, driven by two simulated phones.
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { fixPendingRates } from '@kitty/db/fx';
import {
  addExpense,
  deleteExpense,
  editExpense,
  settleSuggested,
} from '@kitty/shared/sync/local/commands';
import { pendingCount, readTransfers } from '@kitty/shared/sync/local/queries';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRatesServer } from '../../../../infra/stubs/rates/src/server';
import { createGroup, join, register, type Account } from '../attacker/client';
import { createDevice, createMutation, expenseData, type Device } from '../attacker/device';
import { assertMoney } from '../attacker/money';
import { startApi, type TestApi } from '../attacker/server';

const DATE = '2026-03-10';
// A second date, so one test's cached rate cannot answer for another.
const OTHER_DATE = '2026-03-11';
let rates: Server;
let ratesUrl = '';
let api: TestApi;
let anya: Account;
let boris: Account;

const admin = (body: unknown) =>
  fetch(`${ratesUrl}/admin`, { method: 'POST', body: JSON.stringify(body) });

beforeAll(async () => {
  const table = {
    quote: 'UAH',
    scale: 1_000_000_000,
    days: {
      [DATE]: { USD: 40_000_000_000 },
      [OTHER_DATE]: { USD: 41_000_000_000 },
    },
  };
  rates = createRatesServer({ table, adminEnabled: true });
  await new Promise<void>((resolve) => rates.listen(0, '127.0.0.1', resolve));
  ratesUrl = `http://127.0.0.1:${(rates.address() as AddressInfo).port}`;
  api = await startApi({ RATES_URL: ratesUrl });
  anya = await register(api.port, 'Anya');
  boris = await register(api.port, 'Boris');
});
afterAll(async () => {
  await api.stop();
  rates.close();
});

const setup = async () => {
  const groupId = await createGroup(anya);
  await join(groupId, anya, boris);
  const a = await createDevice({ account: anya, port: api.port });
  const b = await createDevice({ account: boris, port: api.port });
  await a.sync();
  await b.sync();
  return { groupId, a, b, data: expenseData(anya.userId, [anya.userId, boris.userId]) };
};
const shared = async () => {
  const world = await setup();
  const expenseId = await addExpense(world.a.deps(), world.groupId, world.data);
  await world.a.sync();
  await world.b.sync();
  return { ...world, expenseId };
};
const local = async (device: Device, expenseId: string) => {
  const [row] = await device.rows('SELECT data_json, deleted FROM expenses WHERE id = ?', [
    expenseId,
  ]);
  return { deleted: row?.deleted === 1, data: JSON.parse(String(row?.data_json)) as unknown };
};
const conflicts = (device: Device) => device.rows('SELECT field FROM conflicts ORDER BY field');
const settle = async (device: Device, groupId: string) => {
  const [transfer] = await readTransfers(device.db(), groupId);
  if (!transfer) throw new Error('nothing to settle');
  return settleSuggested(device.deps(), device.userId, { groupId, ...transfer, priorCount: 0 });
};
const done = (...devices: Device[]) => devices.forEach((d) => d.destroy());

describe('settle-up', () => {
  it('makes one payment from a double tap and two phones at once (20 rounds)', async () => {
    for (let round = 0; round < 20; round += 1) {
      const { groupId, a, b } = await shared();
      // Every tap reads the same suggestion from the screen, before it has changed.
      const [transfer] = await readTransfers(b.db(), groupId);
      if (!transfer) throw new Error('nothing to settle');
      const tap = (d: Device) =>
        settleSuggested(d.deps(), d.userId, { groupId, ...transfer, priorCount: 0 });
      await tap(b);
      await tap(b);
      await tap(a);
      await Promise.all([a.sync(), b.sync()]);
      await a.sync();
      await b.sync();
      expect(await api.core.db.settlement.count({ where: { groupId, deletedAt: null } })).toBe(1);
      const balances = await assertMoney(api.core.db, groupId);
      expect([...balances.values()].every((v) => v === 0)).toBe(true);
      expect(await pendingCount(a.db())).toBe(0);
      expect(await pendingCount(b.db())).toBe(0);
      done(a, b);
    }
  });

  it('refuses a payment to oneself or to a stranger', async () => {
    const { groupId, a, b } = await shared();
    const stranger = await register(api.port, 'Stranger');
    const base = { type: 'settlement.create', groupId, amountMinor: 100 };
    const reply = await anya.http.post('/sync/push', {
      body: {
        deviceId: anya.deviceId,
        mutations: [anya.userId, stranger.userId].map((to) => ({
          ...base,
          id: crypto.randomUUID(),
          settlementId: crypto.randomUUID(),
          from: anya.userId,
          to,
        })),
      },
    });
    expect(reply.body.results.map((r: { code: string }) => r.code)).toEqual([
      'NOT_A_MEMBER',
      'NOT_A_MEMBER',
    ]);
    expect(await settle(a, groupId)).toBeTruthy();
    await assertMoney(api.core.db, groupId);
    done(a, b);
  });
});

describe('conflicts', () => {
  it.each(['anya first', 'boris first'])('merges different fields, %s', async (order) => {
    const { groupId, a, b, data, expenseId } = await shared();
    await editExpense(a.deps(), expenseId, { ...data, title: 'Supper' });
    await editExpense(b.deps(), expenseId, { ...data, note: 'by the river' });
    const [first, second] = order === 'anya first' ? [a, b] : [b, a];
    await first.sync();
    await second.sync();
    await first.sync();
    const merged = { title: 'Supper', note: 'by the river' };
    expect((await local(a, expenseId)).data).toMatchObject(merged);
    expect(await local(a, expenseId)).toEqual(await local(b, expenseId));
    expect([...(await conflicts(a)), ...(await conflicts(b))]).toEqual([]);
    expect(
      await api.core.db.history.count({ where: { entityId: expenseId, action: 'updated' } }),
    ).toBe(2);
    await assertMoney(api.core.db, groupId);
    done(a, b);
  });

  it.each(['anya first', 'boris first'])('shows a same-field conflict, %s', async (order) => {
    const { groupId, a, b, data, expenseId } = await shared();
    await editExpense(a.deps(), expenseId, { ...data, title: 'From Anya' });
    await editExpense(b.deps(), expenseId, { ...data, title: 'From Boris' });
    const [first, second] = order === 'anya first' ? [a, b] : [b, a];
    await first.sync();
    await second.sync();
    await first.sync();
    const winner = order === 'anya first' ? 'From Anya' : 'From Boris';
    expect((await local(first, expenseId)).data).toMatchObject({ title: winner });
    expect(await local(a, expenseId)).toEqual(await local(b, expenseId));
    expect(await conflicts(second)).toEqual([{ field: 'title' }]);
    expect(await conflicts(first)).toEqual([]);
    await assertMoney(api.core.db, groupId);
    done(a, b);
  });

  it.each(['deleter first', 'editor first'])('lets delete win over edit, %s', async (order) => {
    const { groupId, a, b, data, expenseId } = await shared();
    await deleteExpense(a.deps(), expenseId);
    const money = { amountMinor: 70_000, currency: 'UAH' as const };
    await editExpense(b.deps(), expenseId, {
      ...data,
      money,
      payers: [{ userId: anya.userId, amountMinor: 70_000 }],
    });
    const [first, second] = order === 'deleter first' ? [a, b] : [b, a];
    await first.sync();
    await second.sync();
    await first.sync();
    expect((await local(a, expenseId)).deleted).toBe(true);
    expect((await local(b, expenseId)).deleted).toBe(true);
    const balances = await assertMoney(api.core.db, groupId);
    expect([...balances.values()].every((v) => v === 0)).toBe(true);
    if (order === 'deleter first') {
      expect(await b.rows('SELECT * FROM notices')).not.toEqual([]);
    }
    done(a, b);
  });

  it('records who changed what, with old and new values', async () => {
    const { groupId, a, b, data, expenseId } = await shared();
    await editExpense(b.deps(), expenseId, { ...data, title: 'Supper' });
    await b.sync();
    await a.sync();
    const history = await a.rows('SELECT * FROM history WHERE entity_id = ? AND group_id = ?', [
      expenseId,
      groupId,
    ]);
    expect(history).toHaveLength(2);
    const server = await api.core.db.history.findMany({
      where: { entityId: expenseId },
      orderBy: { id: 'asc' },
    });
    expect(server[1]).toMatchObject({
      actorId: boris.userId,
      action: 'updated',
      changes: [{ field: 'title', old: 'Dinner', new: 'Supper' }],
    });
    done(a, b);
  });

  it('rejects a version the server never issued', async () => {
    const { groupId, a, b, expenseId } = await shared();
    const reply = await boris.http.post('/sync/push', {
      body: {
        deviceId: boris.deviceId,
        mutations: [
          {
            id: crypto.randomUUID(),
            groupId,
            type: 'expense.update',
            expenseId,
            changes: { title: 'Forged' },
            base: { title: 999_999 },
          },
        ],
      },
    });
    expect(reply.body.results[0]).toMatchObject({ status: 'rejected', code: 'VERSION_INVALID' });
    expect((await api.core.db.expense.findUnique({ where: { id: expenseId } }))?.title).toBe(
      'Dinner',
    );
    done(a, b);
  });
});

describe('exchange rates', () => {
  const usd = () => ({
    ...expenseData(anya.userId, [anya.userId, boris.userId], 1_000),
    date: DATE,
    money: { amountMinor: 1_000, currency: 'USD' as const },
  });
  const push = (groupId: string, data: ReturnType<typeof usd>, expenseId?: string) => {
    const base = createMutation(groupId, data);
    const mutation = { ...base, expenseId: expenseId ?? base.expenseId };
    return anya.http
      .post('/sync/push', { body: { deviceId: anya.deviceId, mutations: [mutation] } })
      .then(() => mutation.expenseId);
  };
  const row = (id: string) => api.core.db.expense.findUniqueOrThrow({ where: { id } });

  it('lets rows that can never be fixed starve nobody', async () => {
    const { groupId, a, b } = await setup();
    await admin({ down: true });
    // No table will ever cover these dates, and they sort ahead of the victim.
    const poison = [];
    for (const year of [2000, 2001, 2002]) {
      poison.push(await push(groupId, { ...usd(), date: `${year}-01-01` }));
    }
    // The victim's id sorts after every other, which is the worst place to be.
    const last = 'ffffffff-ffff-4fff-bfff-ffffffffffff';
    const victim = await push(groupId, { ...usd(), date: OTHER_DATE }, last);
    await admin({ down: false });
    // Smaller pages than there is poison: two passes must still reach the victim.
    const pass = () => fixPendingRates(api.core.db, api.core.rates, api.core.now, [groupId], 3);
    await pass();
    await pass();
    expect((await row(victim)).rateStatus).toBe('fixed');
    expect((await row(poison[0] ?? '')).rateStatus).toBe('pending');
    await assertMoney(api.core.db, groupId);
    done(a, b);
  });

  it('stays pending through an outage, then fixes the rate of the expense date once', async () => {
    const { groupId, a, b } = await setup();
    a.offline();
    const expenseId = await addExpense(a.deps(), groupId, usd());
    expect(await a.balances(groupId)).toEqual(new Map());
    await admin({ down: true });
    a.online();
    // The phone syncs a day later; the date of the expense still decides.
    api.clock.advance(60_000);
    await a.sync();
    expect((await row(expenseId)).rateStatus).toBe('pending');
    expect([...(await assertMoney(api.core.db, groupId)).values()].every((v) => v === 0)).toBe(
      true,
    );

    await admin({ down: false });
    const fix = () => fixPendingRates(api.core.db, api.core.rates, api.core.now, [groupId]);
    const [one, two] = await Promise.all([fix(), fix()]);
    expect(one.size + two.size).toBe(1);
    expect((await row(expenseId)).baseAmountMinor).toBe(40_000n);

    await admin({ override: { date: DATE, currency: 'USD', valueE9: 50_000_000_000 } });
    await fix();
    await a.sync();
    await editExpense(a.deps(), expenseId, { ...usd(), title: 'Renamed' });
    await a.sync();
    const later = await push(groupId, usd());
    expect((await row(expenseId)).baseAmountMinor).toBe(40_000n);
    // Same date, same answer for everyone: the first lookup is cached in Postgres.
    expect((await row(later)).baseAmountMinor).toBe(40_000n);
    await a.sync();
    await b.sync();
    const server = await assertMoney(api.core.db, groupId);
    expect(await a.balances(groupId)).toEqual(await b.balances(groupId));
    expect((await b.balances(groupId)).get(anya.userId)).toBe(server.get(anya.userId));
    done(a, b);
  });
});
