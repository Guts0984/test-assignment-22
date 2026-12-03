// The database itself must refuse broken money, whatever the application does.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lookup, type RateTable } from '../../../infra/stubs/rates/src/table';
import { createDb, type Db } from '../src/client';
import { SEED_GROUPS, SEED_USERS } from '../src/seed/data';
import { seed, type RateLookup } from '../src/seed/seed';
import { createTempDb } from '../testing/temp-db';

const table = JSON.parse(
  readFileSync(new URL('../../../infra/stubs/rates/data/rates.json', import.meta.url), 'utf8'),
) as RateTable;
const rate: RateLookup = async (from, to, date) => {
  const found = lookup(table, from, to, date);
  if (!found) throw new Error('no rate');
  return found;
};
const stored = new Map<string, Buffer>();
const deps = {
  now: () => new Date('2026-06-15T12:00:00Z'),
  rate,
  putReceipt: async (key: string, body: Buffer) => void stored.set(key, body),
};

let temp: Awaited<ReturnType<typeof createTempDb>>;
let db: Db;

beforeAll(async () => {
  temp = await createTempDb();
  db = createDb(temp.url);
});
afterAll(async () => {
  await db.$disconnect();
  await temp.drop();
});

describe('seed', () => {
  it('creates 5 users, 3 groups and 100 expenses in three currencies, once', async () => {
    const results = await Promise.all([seed(db, deps), seed(db, deps)]);
    expect([...results].sort()).toEqual(['seeded', 'skipped']);
    expect(await db.user.count()).toBe(SEED_USERS.length);
    expect(await db.group.count()).toBe(3);
    expect(await db.expense.count()).toBe(100);
    expect(await db.receipt.count({ where: { status: 'verified' } })).toBeGreaterThanOrEqual(10);
    expect(stored.size).toBe(await db.receipt.count());
    expect(await db.expense.count({ where: { receiptId: { not: null } } })).toBe(stored.size);
    const currencies = await db.expense.findMany({ distinct: ['currency'] });
    expect(currencies.map((e) => e.currency).sort()).toEqual(['EUR', 'UAH', 'USD']);
    expect(await db.expense.count({ where: { rateStatus: 'fixed' } })).toBeGreaterThan(10);
    expect(await db.expense.count({ where: { rateStatus: 'pending' } })).toBe(0);
  });

  it('leaves every group balanced and balances equal to the ledger', async () => {
    for (const group of SEED_GROUPS) {
      const rows = await db.$queryRaw<{ total: bigint; mismatched: bigint }[]>`
        SELECT
          (SELECT COALESCE(sum(net_minor), 0) FROM member_balances WHERE group_id = ${group.id}::uuid)::bigint AS total,
          (SELECT count(*) FROM (
             SELECT user_id, sum(net_minor) AS net FROM ledger_entries WHERE group_id = ${group.id}::uuid GROUP BY user_id
           ) l FULL JOIN (SELECT user_id, net_minor FROM member_balances WHERE group_id = ${group.id}::uuid) b
             USING (user_id)
           WHERE COALESCE(l.net, 0) <> COALESCE(b.net_minor, 0)) AS mismatched`;
      expect(rows[0]).toEqual({ total: 0n, mismatched: 0n });
    }
  });
});

describe('constraints', () => {
  const entry = (sourceId: string, groupId: string, net: bigint) => ({
    sourceId,
    groupId,
    userId: randomUUID(),
    netMinor: net,
  });

  it('refuses ledger entries that do not sum to zero, at commit', async () => {
    const sourceId = randomUUID();
    const groupId = randomUUID();
    await expect(
      db.ledgerEntry.createMany({
        data: [entry(sourceId, groupId, 100n), entry(sourceId, groupId, -99n)],
      }),
    ).rejects.toThrow(/sum to zero/);
    expect(await db.ledgerEntry.count({ where: { sourceId } })).toBe(0);
  });

  it('refuses unbalanced group balances', async () => {
    await expect(
      db.memberBalance.create({
        data: { groupId: randomUUID(), userId: randomUUID(), netMinor: 1n },
      }),
    ).rejects.toThrow(/sum to zero/);
  });

  it('refuses to rewrite or delete history', async () => {
    await expect(db.$executeRaw`UPDATE history SET action = 'deleted'`).rejects.toThrow(
      /append-only/,
    );
    await expect(db.$executeRaw`DELETE FROM history`).rejects.toThrow(/append-only/);
  });

  it('refuses a second row for the same idempotency key', async () => {
    const data = { mutationId: randomUUID(), userId: randomUUID(), payloadHash: 'a', result: {} };
    await db.processedMutation.create({ data });
    await expect(db.processedMutation.create({ data })).rejects.toThrow(/Unique constraint/);
  });

  it('refuses a second delivery of an event to a device and a second open batch', async () => {
    const delivery = { eventId: randomUUID(), deviceId: randomUUID(), batchId: randomUUID() };
    await db.pushDelivery.create({ data: delivery });
    await expect(
      db.pushDelivery.create({ data: { ...delivery, batchId: randomUUID() } }),
    ).rejects.toThrow(/Unique constraint/);
    const batch = {
      deviceId: delivery.deviceId,
      userId: randomUUID(),
      groupId: randomUUID(),
      dueAt: new Date(),
      status: 'open',
    };
    await db.pushBatch.create({ data: batch });
    await expect(db.pushBatch.create({ data: batch })).rejects.toThrow(/Unique constraint/);
  });

  it('refuses impossible amounts, self payments and a pending rate with a value', async () => {
    const [first] = await db.expense.findMany({ take: 1 });
    if (!first) throw new Error('seed missing');
    const id = first.id;
    await expect(
      db.$executeRaw`UPDATE expenses SET amount_minor = 0 WHERE id = ${id}::uuid`,
    ).rejects.toThrow(/expenses_amount/);
    await expect(
      db.$executeRaw`UPDATE expenses SET rate_status = 'pending', rate_e9 = 5 WHERE id = ${id}::uuid`,
    ).rejects.toThrow(/expenses_rate/);
    const user = randomUUID();
    await expect(
      db.settlement.create({
        data: {
          id: randomUUID(),
          groupId: randomUUID(),
          fromUser: user,
          toUser: user,
          amountMinor: 5n,
          createdBy: user,
          createdAt: new Date(),
          version: 1n,
        },
      }),
    ).rejects.toThrow(/settlements_parties/);
  });
});
