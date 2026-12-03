// The data set the assignment fixes: one group of 20, 5 000 expenses in three currencies,
// 50 receipts. Written straight to Postgres and MinIO, which must take at most 10 s.
import { randomUUID } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import type { Db } from '@kitty/db/client';
import { verifiedKey } from '@kitty/db/storage';
import { SEED_JPEG } from '@kitty/db/seed/data';
import { uuidv7 } from '@kitty/shared/ids';
import { fullBalances } from '@kitty/shared/money/balances';
import { expenseEffect, type Effect } from '@kitty/shared/money/effect';
import type { Currency } from '@kitty/shared/money/currency';
import { expenseDataSchema, type ExpenseData } from '@kitty/shared/schemas/expense';
import { fixedFx, nextFx } from '@kitty/shared/sync/fx-state';
import type { Fx } from '@kitty/shared/sync/protocol';
import { initialStamps } from '@kitty/shared/sync/merge';

export const SIZE = { members: 20, expenses: 5_000, receipts: 50 } as const;
export const PERF_PASSWORD = 'Perf-demo-2026!';

const CURRENCIES: readonly Currency[] = ['UAH', 'USD', 'EUR'];
const RATES: Record<string, string> = { USD: '41500000000', EUR: '45200000000' };
const CATEGORIES = ['food', 'groceries', 'transport', 'lodging', 'entertainment'] as const;
const CHUNK = 1_000;

export type PerfWorld = {
  readonly groupId: string;
  readonly name: string;
  readonly email: string;
  readonly emails: readonly string[];
  readonly userIds: readonly string[];
  readonly loadGroups?: readonly LoadGroup[];
};

export type DatagenDeps = {
  readonly db: Db;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly putReceipt: (key: string, body: Buffer) => Promise<void>;
};

const expenseAt = (index: number, userIds: readonly string[], now: Date): ExpenseData => {
  const payer = userIds[index % userIds.length] ?? '';
  const amountMinor = 1_000 + ((index * 7_919) % 90_000);
  const participants = index % 5 === 0 ? userIds.slice(0, 4) : userIds;
  return expenseDataSchema.parse({
    title: `Expense ${index + 1}`,
    category: CATEGORIES[index % CATEGORIES.length],
    date: new Date(now.getTime() - (index % 365) * 86_400_000).toISOString().slice(0, 10),
    money: { amountMinor, currency: CURRENCIES[index % CURRENCIES.length] },
    payers: [{ userId: payer, amountMinor }],
    split: { mode: 'equal', participants: participants.map((userId) => ({ userId })) },
    receiptId: null,
    note: '',
  });
};

const chunks = <T>(items: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, i) =>
    items.slice(i * CHUNK, (i + 1) * CHUNK),
  );

type Row = {
  readonly id: string;
  readonly data: ExpenseData;
  readonly fx: Fx;
  readonly receiptId: string | null;
  readonly version: number;
};

const writeExpenses = (
  db: Db,
  input: { groupId: string; owner: string; now: Date; part: readonly Row[] },
): Promise<Effect[]> => {
  const { groupId, owner, now, part } = input;
  const effects = part.map(({ id, data, fx }) => ({
    id,
    effect: expenseEffect(data, fx.baseAmountMinor ?? 0),
  }));
  const ledger = effects.flatMap(({ id, effect }) =>
    [...effect].map(([userId, net]) => ({
      source_id: id,
      user_id: userId,
      net_minor: String(net),
    })),
  );
  return db.$transaction(
    async (tx) => {
      await tx.expense.createMany({
        data: part.map(({ id, data, fx, receiptId, version }) => ({
          id,
          groupId,
          title: data.title,
          category: data.category,
          expenseDate: data.date,
          amountMinor: BigInt(data.money.amountMinor),
          currency: data.money.currency,
          payers: data.payers,
          split: data.split,
          note: data.note,
          receiptId,
          rateStatus: fx.status,
          rateE9: fx.rateE9 === null ? null : BigInt(fx.rateE9),
          rateDate: fx.rateDate,
          baseAmountMinor: BigInt(fx.baseAmountMinor ?? 0),
          fieldStamps: initialStamps(version, owner),
          createdBy: owner,
          createdAt: now,
          updatedAt: now,
          version: BigInt(version),
        })),
      });
      await tx.history.createMany({
        data: part.map(({ id, data, version }) => ({
          groupId,
          entityId: id,
          entityType: 'expense',
          action: 'created',
          actorId: owner,
          at: now,
          version: BigInt(version),
          changes: [{ field: 'title', old: null, new: data.title }],
        })),
      });

      await tx.$executeRaw`
        INSERT INTO ledger_entries (source_id, user_id, group_id, net_minor)
        SELECT source_id, user_id, ${groupId}::uuid, net_minor
          FROM jsonb_to_recordset(${JSON.stringify(ledger)}::jsonb)
            AS r(source_id uuid, user_id uuid, net_minor bigint)`;
      return effects.map((e) => e.effect);
    },
    { timeout: 60_000, maxWait: 30_000 },
  );
};

export const generate = async (deps: DatagenDeps): Promise<PerfWorld> => {
  const { db } = deps;
  const run = randomUUID().slice(0, 8);
  const passwordHash = await hash(PERF_PASSWORD);
  const users = Array.from({ length: SIZE.members }, (_, i) => ({
    id: randomUUID(),
    email: `perf-${run}-${i}@kitty.dev`,
    displayName: `Perf ${i + 1}`,
    passwordHash,
  }));
  const userIds = users.map((u) => u.id);
  const owner = userIds[0] ?? '';
  const groupId = deps.newId();
  const now = deps.now();
  const every = Math.floor(SIZE.expenses / SIZE.receipts);

  const rows = Array.from({ length: SIZE.expenses }, (_, index) => {
    const data = expenseAt(index, userIds, now);
    let fx = nextFx('UAH', data);
    if (fx.status === 'pending') {
      fx = fixedFx('UAH', data, RATES[data.money.currency] ?? '1000000000', data.date);
    }
    const receiptId = index % every === 0 ? randomUUID() : null;
    return { id: deps.newId(), data, fx, receiptId, version: index + 1 };
  });
  const receipts = rows.flatMap((r) =>
    r.receiptId ? [{ id: r.receiptId, key: verifiedKey(groupId, r.receiptId) }] : [],
  );
  await Promise.all(receipts.map((r) => deps.putReceipt(r.key, SEED_JPEG)));

  await db.$transaction(
    async (tx) => {
      await tx.user.createMany({ data: users });
      await tx.group.create({
        data: {
          id: groupId,
          name: `Perf ${run}`,
          baseCurrency: 'UAH',
          ownerId: owner,
          version: BigInt(SIZE.expenses),
        },
      });
      await tx.groupMember.createMany({
        data: userIds.map((userId, i) => ({ groupId, userId, role: i === 0 ? 'owner' : 'member' })),
      });
      await tx.receipt.createMany({
        data: receipts.map((r) => ({
          id: r.id,
          groupId,
          uploaderId: owner,
          objectKey: r.key,
          status: 'verified',
          sizeBytes: SEED_JPEG.length,
          createdAt: now,
          verifiedAt: now,
        })),
      });
    },
    { timeout: 60_000 },
  );
  // One transaction per chunk, in parallel: each expense is balanced on its own, which the
  // per-row ledger trigger checks, so only the member totals have to wait until the end.
  const effects = await Promise.all(
    chunks(rows).map((part) => writeExpenses(db, { groupId, owner, now, part })),
  );
  await db.memberBalance.createMany({
    data: [...fullBalances(effects.flat())].map(([userId, net]) => ({
      groupId,
      userId,
      netMinor: BigInt(net),
    })),
  });
  return {
    groupId,
    name: `Perf ${run}`,
    email: users[0]?.email ?? '',
    emails: users.map((u) => u.email),
    userIds,
  };
};

export type LoadGroup = { readonly id: string; readonly memberIds: readonly string[] };

/**
 * Process 10's groups: 50 groups of 4 from the 20 accounts, so each account is in 10 groups,
 * one for each of its 10 device sessions. Empty, so their syncs start equal.
 */
export const generateLoadGroups = async (
  deps: Pick<DatagenDeps, 'db' | 'newId'>,
  userIds: readonly string[],
): Promise<LoadGroup[]> => {
  const quarter = userIds.length / 4;
  const groups = Array.from({ length: 50 }, (_, k) => ({
    id: deps.newId(),
    memberIds: [0, 1, 2, 3].map((q) => userIds[(k + q * quarter) % userIds.length] ?? ''),
  }));
  await deps.db.$transaction(async (tx) => {
    await tx.group.createMany({
      data: groups.map((g, k) => ({
        id: g.id,
        name: `Load ${k + 1}`,
        baseCurrency: 'UAH',
        ownerId: g.memberIds[0] ?? '',
        version: 0n,
      })),
    });
    const members = groups.flatMap((g) =>
      g.memberIds.map(
        (userId, i) => ({ groupId: g.id, userId, role: i === 0 ? 'owner' : 'member' }) as const,
      ),
    );
    await tx.groupMember.createMany({ data: members });
  });
  return groups;
};

export const newId = (): string => uuidv7(Date.now(), crypto.getRandomValues(new Uint8Array(16)));
