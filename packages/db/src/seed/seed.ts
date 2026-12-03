import { hash } from '@node-rs/argon2';
import { fullBalances } from '@kitty/shared/money/balances';
import { expenseEffect, type Effect } from '@kitty/shared/money/effect';
import { fixedFx, nextFx } from '@kitty/shared/sync/fx-state';
import { initialStamps } from '@kitty/shared/sync/merge';
import { uuidv5 } from '@kitty/shared/ids';
import type { Db, Tx } from '../client';
import { verifiedKey } from '../storage';
import {
  RECEIPT_NAMESPACE,
  SEED_GROUPS,
  SEED_JPEG,
  SEED_PASSWORD,
  SEED_USERS,
  seedExpense,
  type SeedGroup,
} from './data';

export type SeedDeps = {
  readonly now: () => Date;
  readonly rate: RateLookup;
  readonly putReceipt: (key: string, body: Buffer) => Promise<void>;
};

export type RateLookup = (
  from: string,
  to: string,
  date: string,
) => Promise<{ rateE9: string; date: string }>;

const seedGroup = async (tx: Tx, group: SeedGroup, deps: SeedDeps): Promise<void> => {
  const { rate } = deps;
  const now = deps.now();
  const owner = group.members[0];
  if (!owner) throw new Error('seed group without members');
  await tx.group.create({
    data: {
      id: group.id,
      name: group.name,
      baseCurrency: group.base,
      ownerId: owner.id,
      version: BigInt(group.expenses),
    },
  });
  await tx.groupMember.createMany({
    data: group.members.map((m) => ({
      groupId: group.id,
      userId: m.id,
      role: m.id === owner.id ? 'owner' : 'member',
    })),
  });

  const effects: Effect[] = [];
  for (let index = 0; index < group.expenses; index += 1) {
    const { id, authorId, data } = seedExpense(group, index, now);
    const version = index + 1;
    let fx = nextFx(group.base, data);
    if (fx.status === 'pending') {
      const found = await rate(data.money.currency, group.base, data.date);
      fx = fixedFx(group.base, data, found.rateE9, found.date);
    }
    const createdAt = new Date(now.getTime() - (group.expenses - index) * 60_000);
    // Every eighth expense carries a receipt photo.
    const receiptId = index % 8 === 0 ? uuidv5(RECEIPT_NAMESPACE, id) : null;
    if (receiptId) {
      const key = verifiedKey(group.id, receiptId);
      await deps.putReceipt(key, SEED_JPEG);
      await tx.receipt.create({
        data: {
          id: receiptId,
          groupId: group.id,
          uploaderId: authorId,
          objectKey: key,
          status: 'verified',
          sizeBytes: SEED_JPEG.length,
          createdAt,
          verifiedAt: createdAt,
        },
      });
    }
    await tx.expense.create({
      data: {
        id,
        groupId: group.id,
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
        fieldStamps: initialStamps(version, authorId),
        createdBy: authorId,
        createdAt,
        updatedAt: createdAt,
        version: BigInt(version),
      },
    });
    await tx.history.create({
      data: {
        groupId: group.id,
        entityId: id,
        entityType: 'expense',
        action: 'created',
        actorId: authorId,
        at: createdAt,
        version: BigInt(version),
        changes: [{ field: 'title', old: null, new: data.title }],
      },
    });
    const effect = expenseEffect(data, fx.baseAmountMinor ?? 0);
    effects.push(effect);
    await tx.ledgerEntry.createMany({
      data: [...effect].map(([userId, net]) => ({
        sourceId: id,
        userId,
        groupId: group.id,
        netMinor: BigInt(net),
      })),
    });
  }
  await tx.memberBalance.createMany({
    data: [...fullBalances(effects)].map(([userId, net]) => ({
      groupId: group.id,
      userId,
      netMinor: BigInt(net),
    })),
  });
};

/** Idempotent and safe when two api copies start at once (transaction-scoped advisory lock). */
export const seed = async (db: Db, deps: SeedDeps): Promise<'seeded' | 'skipped'> => {
  const passwordHash = await hash(SEED_PASSWORD);
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(727274)`;
      const first = SEED_USERS[0];
      if (first && (await tx.user.findUnique({ where: { id: first.id } }))) return 'skipped';
      await tx.user.createMany({ data: SEED_USERS.map((u) => ({ ...u, passwordHash })) });
      for (const group of SEED_GROUPS) await seedGroup(tx, group, deps);
      return 'seeded';
    },
    { timeout: 60_000 },
  );
};

export const httpRate =
  (baseUrl: string): RateLookup =>
  async (from, to, date) => {
    const url = new URL('/rate', baseUrl);
    url.search = new URLSearchParams({ from, to, date }).toString();
    const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
    if (!response.ok) throw new Error(`rate ${from}/${to} ${date}: HTTP ${response.status}`);
    return (await response.json()) as { rateE9: string; date: string };
  };
