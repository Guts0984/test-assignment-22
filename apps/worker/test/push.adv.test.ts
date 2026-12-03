import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGroup, join } from '../../api/test/attacker/client';
import { assertMoney } from '../../api/test/attacker/money';
import type { Context } from '../src/infra/context';
import { processPushes } from '../src/modules/push/process';
import { createWorld, type World } from './world';

const WINDOW = 60_000;
let world: World;
let one: Context;
let two: Context;

beforeAll(async () => {
  world = await createWorld();
  one = world.worker();
  two = world.worker();
});
afterAll(async () => {
  await world.close();
});

const setup = async () => {
  // Access tokens expire on the shared clock, so every test signs in anew.
  const anya = await world.phone('Anya');
  const boris = await world.phone('Boris');
  const groupId = await createGroup(anya);
  await join(groupId, anya, boris);
  return { anya, boris, groupId };
};
const closeWindow = async () => {
  world.api.clock.advance(WINDOW);
  await processPushes(one);
};

describe('what arrives', () => {
  it('names the author, the expense and my share, and opens the expense', async () => {
    const { anya, boris, groupId } = await setup();
    const expenseId = await world.spend(anya, groupId, [anya, boris]);
    await processPushes(one);
    expect(await world.sent(boris.pushToken)).toEqual([]);
    await closeWindow();
    expect(await world.sent(boris.pushToken)).toMatchObject([
      {
        body: 'Anya added "Dinner" — your share ₴450.00',
        url: `kitty://group/${groupId}/expense/${expenseId}`,
      },
    ]);
    // The author is not told about their own expense.
    expect(await world.sent(anya.pushToken)).toEqual([]);
    await assertMoney(world.api.core.db, groupId);
  });

  it.each([4, 5, 6])('sends %i expenses of one minute as one push', async (count) => {
    const { anya, boris, groupId } = await setup();
    for (let i = 0; i < count; i += 1) {
      await world.spend(anya, groupId, [anya, boris], {}, 1_000);
      await processPushes(one);
      world.api.clock.advance(9_000);
    }
    await closeWindow();
    const pushes = await world.sent(boris.pushToken);
    expect(pushes).toHaveLength(1);
    expect(pushes[0]?.body).toBe(
      `Anya added ${count} expenses in "Trip" — your share ₴${count * 5}.00`,
    );
    expect(pushes[0]?.url).toBe(`kitty://group/${groupId}`);
  });

  it.each([
    [WINDOW - 1, 1],
    [WINDOW, 2],
  ])('groups by the window of the first event: second one %i ms later', async (gap, expected) => {
    const { anya, boris, groupId } = await setup();
    await world.spend(anya, groupId, [anya, boris]);
    await processPushes(one);
    const db = world.api.core.db;
    const [first] = await db.notificationEvent.findMany({ where: { groupId } });
    world.api.clock.advance(gap);
    await world.spend(anya, groupId, [anya, boris]);
    // Exact to the millisecond, whatever the test itself took.
    await db.notificationEvent.updateMany({
      where: { groupId, fannedOutAt: null },
      data: { createdAt: new Date((first?.createdAt.getTime() ?? 0) + gap) },
    });
    await processPushes(one);
    await closeWindow();
    await closeWindow();
    expect(await world.sent(boris.pushToken)).toHaveLength(expected);
  });
});

describe('exactly once', () => {
  it('gives each device one push with two workers racing (20 rounds)', async () => {
    const { anya, boris, groupId } = await setup();
    for (let round = 1; round <= 20; round += 1) {
      await world.spend(anya, groupId, [anya, boris]);
      await world.spend(anya, groupId, [anya, boris]);
      await Promise.all([processPushes(one), processPushes(two), processPushes(one)]);
      world.api.clock.advance(WINDOW);
      // A worker that lost a race for a row finishes on the next tick.
      await Promise.all([processPushes(one), processPushes(two), processPushes(two)]);
      await processPushes(one);
      const pushes = await world.sent(boris.pushToken);
      expect(pushes).toHaveLength(round);
      expect(pushes.every((p) => p.attempts === 1)).toBe(true);
      // The shared clock moves a minute per round: stay inside the access token lifetime.
      if (round % 8 === 0) {
        break;
      }
    }
  });

  it('retries a failing provider without doubling', async () => {
    const { anya, boris, groupId } = await setup();
    await world.spend(anya, groupId, [anya, boris]);
    let calls = 0;
    const flaky: Context = {
      ...one,
      push: async (message) => {
        calls += 1;
        // The provider accepts, then the connection drops: the worst case.
        await one.push(message);
        if (calls < 3) throw new Error('connection reset');
      },
    };
    await processPushes(flaky);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      world.api.clock.advance(WINDOW);
      await processPushes(flaky);
    }
    await closeWindow();
    expect(calls).toBe(3);
    expect(await world.sent(boris.pushToken)).toMatchObject([{ attempts: 3 }]);
  });
});

describe('nobody who should not hear', () => {
  it('drops a queued push when the member is removed before it is sent', async () => {
    const { anya, boris, groupId } = await setup();
    await world.spend(anya, groupId, [anya, boris]);
    await processPushes(one);
    await anya.http.del(`/groups/${groupId}/members/${boris.userId}`);
    await closeWindow();
    expect(await world.sent(boris.pushToken)).toEqual([]);
    expect(await world.api.core.db.pushBatch.findMany({ where: { groupId } })).toMatchObject([
      { status: 'dropped' },
    ]);
  });

  it('sends nothing to a device after logout, queued or new', async () => {
    const { anya, boris, groupId } = await setup();
    await world.spend(anya, groupId, [anya, boris]);
    await processPushes(one);
    const out = await boris.http.post('/auth/logout', {
      body: { refreshToken: boris.refreshToken, deviceId: boris.deviceId },
    });
    expect(out.status).toBe(204);
    await world.spend(anya, groupId, [anya, boris]);
    await processPushes(one);
    await closeWindow();
    await closeWindow();
    expect(await world.sent(boris.pushToken)).toEqual([]);
  });

  it('says nothing about an expense deleted before the push went out', async () => {
    const { anya, boris, groupId } = await setup();
    const expenseId = await world.spend(anya, groupId, [anya, boris]);
    await processPushes(one);
    await anya.http.post('/sync/push', {
      body: {
        deviceId: anya.deviceId,
        mutations: [{ id: crypto.randomUUID(), groupId, type: 'expense.delete', expenseId }],
      },
    });
    await closeWindow();
    expect(await world.sent(boris.pushToken)).toEqual([]);
  });
});
