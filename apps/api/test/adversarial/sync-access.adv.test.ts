// Reaching into someone else's group through sync, and losing Redis.
import { randomUUID } from 'node:crypto';
import { loadRootEnv } from '@kitty/db/testing/temp-db';
import { addExpense } from '@kitty/shared/sync/local/commands';
import { pendingCount } from '@kitty/shared/sync/local/queries';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGroup, join, register, type Account } from '../attacker/client';
import { createDevice, createMutation, expenseData } from '../attacker/device';
import { assertMoney } from '../attacker/money';
import { startApi, type TestApi } from '../attacker/server';

let api: TestApi;
let owner: Account;
let attacker: Account;

beforeAll(async () => {
  // A Redis database of its own, so flushing it cannot disturb other test files.
  loadRootEnv();
  const url = new URL(process.env.REDIS_URL ?? '');
  url.pathname = '/9';
  api = await startApi({ REDIS_URL: url.toString() });
  owner = await register(api.port, 'Owner');
  attacker = await register(api.port, 'Attacker');
});
afterAll(async () => {
  await api.stop();
});

const push = (who: Account, mutations: unknown[]) =>
  who.http.post('/sync/push', { body: { deviceId: who.deviceId, mutations } });
const seeded = async () => {
  const groupId = await createGroup(owner);
  const mutation = createMutation(groupId, {
    ...expenseData(owner.userId, [owner.userId]),
    title: 'Secret dinner',
  });
  await push(owner, [mutation]);
  return { groupId, expenseId: mutation.expenseId };
};

describe('foreign groups through sync', () => {
  it('refuses every mutation type and leaks nothing', async () => {
    const victim = await seeded();
    const own = await createGroup(attacker);
    const into = (groupId: string) => ({ id: randomUUID(), groupId });
    const data = expenseData(attacker.userId, [attacker.userId]);
    const reply = await push(attacker, [
      createMutation(victim.groupId, data),
      { ...into(victim.groupId), type: 'expense.delete', expenseId: victim.expenseId },
      // The victim's expense id inside the attacker's own group.
      { ...into(own), type: 'expense.delete', expenseId: victim.expenseId },
      {
        ...into(own),
        type: 'expense.update',
        expenseId: victim.expenseId,
        changes: { title: 'x' },
        base: {},
      },
      { ...createMutation(own, data), expenseId: victim.expenseId },
      { ...into(victim.groupId), type: 'group.create', name: 'Mine', baseCurrency: 'UAH' },
    ]);
    expect(reply.body.results.map((r: { status: string }) => r.status)).toEqual(
      Array(6).fill('rejected'),
    );
    expect(reply.text).not.toContain('Secret dinner');
    const pulled = await attacker.http.post('/sync/pull', {
      body: { cursors: { [victim.groupId]: 0 } },
    });
    expect(pulled.text).not.toContain('Secret dinner');
    expect(pulled.body.revokedGroupIds).toContain(victim.groupId);
    const read = await attacker.http.get(`/groups/${own}/expenses/${victim.expenseId}`);
    expect(read.body.error.code).toBe('EXPENSE_NOT_FOUND');
    expect(
      await api.core.db.expense.count({ where: { groupId: victim.groupId, deletedAt: null } }),
    ).toBe(1);
    await assertMoney(api.core.db, victim.groupId);
  });

  it('rejects server-owned fields and non-member participants', async () => {
    const groupId = await createGroup(owner);
    const base = () => createMutation(groupId, expenseData(owner.userId, [owner.userId]));
    const forged = ['createdBy', 'version', 'rate', 'fx'].map((field) => ({
      ...base(),
      [field]: 1,
    }));
    const inData = { ...base(), data: { ...base().data, baseAmountMinor: 1 } };
    const outsider = createMutation(
      groupId,
      expenseData(owner.userId, [owner.userId, attacker.userId]),
    );
    const reply = await push(owner, [...forged, inData, outsider]);
    expect(reply.body.results.map((r: { code: string }) => r.code)).toEqual([
      ...Array(5).fill('VALIDATION_FAILED'),
      'NOT_A_MEMBER',
    ]);
    expect(await api.core.db.expense.count({ where: { groupId } })).toBe(0);
  });

  it('refuses a removed member and tells the phone to purge the group', async () => {
    const groupId = await createGroup(owner);
    const member = await register(api.port, 'Member');
    await join(groupId, owner, member);
    const phone = await createDevice({ account: member, port: api.port });
    await phone.sync();
    phone.offline();
    await addExpense(phone.deps(), groupId, expenseData(member.userId, [member.userId]));
    await owner.http.del(`/groups/${groupId}/members/${member.userId}`);
    phone.online();
    await phone.sync();
    expect(await api.core.db.expense.count({ where: { groupId } })).toBe(0);
    expect(await pendingCount(phone.db())).toBe(0);
    for (const table of ['groups', 'members', 'expenses', 'balances']) {
      const column = table === 'groups' ? 'id' : 'group_id';
      expect(await phone.rows(`SELECT * FROM ${table} WHERE ${column} = ?`, [groupId])).toEqual([]);
    }
    phone.destroy();
  });
});

describe('losing Redis', () => {
  it('loses no expense, history or pending notification', async () => {
    const groupId = await createGroup(owner);
    const friend = await register(api.port, 'Friend');
    await join(groupId, owner, friend);
    const mutation = createMutation(
      groupId,
      expenseData(owner.userId, [owner.userId, friend.userId]),
    );
    await push(owner, [mutation]);
    const count = async () => ({
      expenses: await api.core.db.expense.count({ where: { groupId } }),
      history: await api.core.db.history.count({ where: { groupId } }),
      events: await api.core.db.notificationEvent.count({ where: { groupId } }),
    });
    const before = await count();
    expect(before.events).toBe(1);
    await api.core.redis.flushdb();
    expect(await count()).toEqual(before);
    const again = await push(owner, [mutation]);
    expect(again.body.results[0]).toMatchObject({ status: 'applied', replayed: true });
    expect(await count()).toEqual(before);
    await assertMoney(api.core.db, groupId);
  });
});
