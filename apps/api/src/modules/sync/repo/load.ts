// A fixed number of statements loads everything a batch of any size needs.
import { toNumber, type Tx } from '@kitty/db/client';
import { dataOf, fxOf, type ExpenseRow, type SettlementRow } from '@kitty/db/records';
import type { Currency } from '@kitty/shared/money/currency';
import { expenseMemberIds } from '@kitty/shared/schemas/expense';
import type { Mutation } from '@kitty/shared/sync/protocol';
import type { Batch } from '../domain/state';

export const insertNewGroups = async (
  tx: Tx,
  userId: string,
  creates: readonly Extract<Mutation, { type: 'group.create' }>[],
): Promise<Set<string>> => {
  if (creates.length === 0) return new Set();
  const rows = creates.map((c) => ({ id: c.groupId, name: c.name, base: c.baseCurrency }));
  const inserted = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO groups (id, name, base_currency, owner_id, version)
    SELECT id, name, base, ${userId}::uuid, 0
      FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(id uuid, name text, base text)
    ON CONFLICT (id) DO NOTHING RETURNING id`;
  return new Set(inserted.map((r) => r.id));
};

/** Locks the groups in id order: concurrent batches serialize without deadlocking. */
export const loadGroupsForUpdate = async (
  tx: Tx,
  groupIds: readonly string[],
): Promise<Batch['groups']> => {
  const groups = await tx.$queryRaw<
    { id: string; base_currency: string; owner_id: string; version: bigint }[]
  >`SELECT id, base_currency, owner_id, version FROM groups
     WHERE id = ANY(${[...groupIds]}::uuid[]) ORDER BY id FOR UPDATE`;
  const members = await tx.$queryRaw<{ group_id: string; user_id: string; removed: boolean }[]>`
    SELECT group_id, user_id, removed_at IS NOT NULL AS removed FROM group_members
     WHERE group_id = ANY(${[...groupIds]}::uuid[])`;
  return new Map(
    groups.map((g) => [
      g.id,
      {
        base: g.base_currency.trim() as Currency,
        ownerId: g.owner_id,
        version: toNumber(g.version),
        changed: false,
        members: new Map(
          members
            .filter((m) => m.group_id === g.id)
            .map((m) => [m.user_id, { removed: m.removed }]),
        ),
      },
    ]),
  );
};

export const loadEntities = async (
  tx: Tx,
  mutations: readonly Mutation[],
): Promise<Pick<Batch, 'expenses' | 'settlements' | 'receipts'>> => {
  const expenseIds = mutations.flatMap((m) => ('expenseId' in m ? [m.expenseId] : []));
  const settlementIds = mutations.flatMap((m) => ('settlementId' in m ? [m.settlementId] : []));
  const receiptIds = mutations.flatMap((m) => {
    if (m.type === 'expense.create') return m.data.receiptId ? [m.data.receiptId] : [];
    if (m.type === 'expense.update') return m.changes.receiptId ? [m.changes.receiptId] : [];
    return [];
  });
  const expenses = await tx.$queryRaw<ExpenseRow[]>`
    SELECT * FROM expenses WHERE id = ANY(${expenseIds}::uuid[])`;
  const settlements = await tx.$queryRaw<SettlementRow[]>`
    SELECT * FROM settlements WHERE id = ANY(${settlementIds}::uuid[])`;
  const receipts = await tx.$queryRaw<{ id: string; group_id: string }[]>`
    SELECT id, group_id FROM receipts
     WHERE id = ANY(${receiptIds}::uuid[]) AND status <> 'rejected'`;
  return {
    expenses: new Map(
      expenses.map((row) => [
        row.id,
        {
          id: row.id,
          groupId: row.group_id,
          data: dataOf(row),
          stamps: row.field_stamps,
          fx: fxOf(row),
          createdBy: row.created_by,
          createdAt: row.created_at,
          deletedAt: row.deleted_at,
          version: toNumber(row.version),
          dirty: false,
        },
      ]),
    ),
    settlements: new Map(
      settlements.map((row) => [
        row.id,
        {
          id: row.id,
          groupId: row.group_id,
          from: row.from_user,
          to: row.to_user,
          amountMinor: toNumber(row.amount_minor),
          createdBy: row.created_by,
          createdAt: row.created_at,
          deletedAt: row.deleted_at,
          version: toNumber(row.version),
          dirty: false,
        },
      ]),
    ),
    receipts: new Map(receipts.map((r) => [r.id, r.group_id])),
  };
};

export const referencedMembers = (mutations: readonly Mutation[]): string[] =>
  mutations.flatMap((m) => (m.type === 'expense.create' ? expenseMemberIds(m.data) : []));
